use super::rules;
use super::{
    Backend, Mode, PROVIDER, fake, money, payments_mode, provider::*, provider_name, razorpay,
};
use hyper::{Body, Method, Request, Response, StatusCode, body::HttpBody};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

type Fail = (u16, &'static str);
type Result<T> = std::result::Result<T, Fail>;
const NOT_FOUND: Fail = (404, "Checkout not found.");
const UNAVAILABLE: Fail = (409, "This offer isn't available.");
const TAKEN: Fail = (409, "That time is already booked.");
const SIGNATURE: Fail = (401, "Invalid payment signature.");
pub(super) const DB: Fail = (503, "Service temporarily unavailable.");
const DAY: i64 = 86400;
const CHECKOUT_TERMS: &str = "2026-12-23";

pub(super) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub(crate) fn mode() -> &'static str {
    match payments_mode() {
        Mode::Fake => "fake",
        Mode::Test => "test",
        Mode::Off => "off",
    }
}
pub(super) fn db_error(_: sqlx::Error) -> Fail {
    DB
}
pub(super) fn config() -> Result<&'static super::Config> {
    PROVIDER.get().and_then(Option::as_ref).ok_or(NOT_FOUND)
}
pub(super) fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| razorpay::valid_id(s))
        .ok_or((400, "Invalid identifier."))
}

// Only expose the mode and availability, never a coach's linked account.
pub async fn decorate(
    db: &PgPool,
    op: &str,
    me: Option<&str>,
    input: &Value,
    mut data: Value,
) -> Result<Value> {
    if payments_mode() == Mode::Off {
        return Ok(data);
    }
    match op {
        "browse" => data["payments"] = mode().into(),
        "detail" => {
            data["payments"] = mode().into();
            data["payable"] =
                json!(payable(db, input["coachId"].as_str().unwrap_or_default()).await?);
        }
        "mine" => {
            data["payments"] = mode().into();
            data["kyc"] = json!(
                sqlx::query_scalar::<_, String>(
                    "SELECT kyc FROM payout_accounts WHERE account_id=$1 AND checkout_env=$2"
                )
                .bind(me)
                .bind(mode())
                .fetch_optional(db)
                .await
                .map_err(db_error)?
            );
            data["strikeWarning"] = json!(
                sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM coach_review WHERE coach=$1 AND third_at>=$2)"
                )
                .bind(me)
                .bind(now() - 90 * DAY)
                .fetch_one(db)
                .await
                .map_err(db_error)?
            );
            if let Some(rows) = data["requests"].as_array_mut() {
                let ids: Vec<_> = rows.iter().filter_map(|r| r["id"].as_str()).collect();
                let receipts:std::collections::HashMap<String,Value>=sqlx::query_as(
                    "SELECT p.request_id,CASE
                     WHEN p.status IN ('captured','refunded','partly_refunded','disputed') THEN
                       jsonb_build_object('paid',p.total,'invoice',i.number,'paymentId',CASE WHEN p.checkout_env=$2 THEN p.id END,
                        'timedAtCheckout',p.slot IS NOT NULL,
                        'paymentReview',p.capture_review OR p.needs_recovery,'disputed',p.status='disputed',
                        'refundStatus',CASE WHEN f.denied THEN 'denied' ELSE f.status END,
                        'refundAmount',CASE WHEN f.denied OR f.status='failed' THEN f.amount ELSE p.refunded END,
                        'payoutStatus',t.status,'payoutAmount',t.amount-greatest(t.reversed,p.reverse_due),
                        'releaseAfter',CASE WHEN (p.slot IS NOT NULL AND p.units_total>1)
                            OR (r.offer_kind='gameplay_review' AND r.status='cancelled' AND r.seller_done)
                            THEN coalesce(r.problem_deadline,t.release_after) ELSE t.release_after END,
                        'settled',p.decision IS NOT NULL AND p.decision<>'dismissed')
                     WHEN p.capture_review THEN jsonb_build_object('paymentReview',true)
                     WHEN p.status='authorised' THEN jsonb_build_object('reserved',p.total)
                     WHEN p.status='voided' THEN jsonb_build_object('returned',p.total,
                       'returnBy',p.authorised_at+p.capture_minutes*60+864000)
                     ELSE '{}'::jsonb END
                     FROM payments p LEFT JOIN fee_invoices i ON i.payment_id=p.id
                     LEFT JOIN coach_requests r ON r.id=p.request_id
                     LEFT JOIN transfers t ON t.payment_id=p.id
                     LEFT JOIN LATERAL (SELECT status,denied,amount FROM refunds WHERE payment_id=p.id
                        ORDER BY created DESC,id DESC LIMIT 1) f ON true
                     WHERE p.request_id=ANY($1) AND p.checkout_env=$2 LIMIT 200")
                    .bind(&ids).bind(mode()).fetch_all(db).await.map_err(db_error)?.into_iter().collect();
                for r in rows {
                    if let Some(receipt) = receipts.get(r["id"].as_str().unwrap_or_default()) {
                        r.as_object_mut()
                            .unwrap()
                            .extend(receipt.as_object().unwrap().clone());
                        if r["paid"].is_number()
                            && r["settled"] != true
                            && r["disputed"] != true
                            && r["paymentReview"] != true
                        {
                            r["cancelQuote"] = json!(super::refunds::quote(r, now()));
                        }
                    }
                }
            }
        }
        _ => {}
    }
    Ok(data)
}

pub async fn payable(db: &PgPool, coach: &str) -> Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM payout_accounts WHERE account_id=$1 AND checkout_env=$2 AND kyc='active' AND provider=$3)")
        .bind(coach).bind(mode()).bind(provider_name()).fetch_one(db).await.map_err(db_error)
}

#[derive(sqlx::FromRow)]
struct Quote {
    seller: String,
    booking_mode: String,
    kind: String,
    format: String,
    title: String,
    game: String,
    units: i32,
    price: i64,
    valid_days: i32,
    turnaround_days: Option<i32>,
    revision: i32,
    slots: Vec<i64>,
    destination: String,
}

async fn quote(
    conn: &mut PgConnection,
    player: &str,
    offer: &str,
    slot: Option<i64>,
    at: i64,
) -> Result<Quote> {
    let coach: String = sqlx::query_scalar("SELECT seller FROM offers WHERE id=$1 AND active")
        .bind(offer)
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_error)?
        .ok_or(UNAVAILABLE)?;
    if coach == player {
        return Err((400, "You can't book your own offer."));
    }
    // Consistent order with suspension and profile changes. Serialize claims
    // by player, including packs with no reserved_slots row.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('booking'),hashtext($1))")
        .bind(player)
        .execute(&mut *conn)
        .await
        .map_err(db_error)?;
    if sqlx::query(
        "SELECT id FROM account_users WHERE id IN ($1,$2) AND suspended_at IS NULL
        AND adult_confirmed_at IS NOT NULL ORDER BY id LIMIT 2 FOR SHARE",
    )
    .bind(player)
    .bind(&coach)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_error)?
    .len()
        != 2
    {
        return Err(UNAVAILABLE);
    }
    let destination: String = sqlx::query_scalar(
        "SELECT provider_account FROM payout_accounts
        WHERE account_id=$1 AND provider=$3 AND kyc='active' AND checkout_env=$2 FOR SHARE",
    )
    .bind(&coach)
    .bind(mode())
    .bind(provider_name())
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_error)?
    .ok_or(super::NO_PAYOUT)?;
    let q:Quote=sqlx::query_as("SELECT f.*,p.slots,p.booking_mode,$3::text AS destination FROM offers f
        JOIN coach_profiles p ON p.account_id=f.seller JOIN games g ON g.slug=f.game AND g.active
        WHERE f.id=$1 AND f.active AND p.status='approved' AND (f.kind<>'match_pack' OR p.pro_status='approved')
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=f.seller AND blocked=$2)
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=f.seller) FOR UPDATE OF p FOR SHARE OF f")
        .bind(offer).bind(player).bind(destination).fetch_optional(&mut *conn).await.map_err(db_error)?.ok_or(UNAVAILABLE)?;
    if q.kind == "session" || (q.kind == "match_pack" && q.units == 1) {
        let slot = slot
            .filter(|s| *s > at && *s < at + i64::from(q.valid_days) * DAY && q.slots.contains(s))
            .ok_or((409, "Choose an open time within the offer validity."))?;
        if sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM reserved_slots
            WHERE account_id IN ($1,$2) AND during && int8range($3,$3+3600::bigint))",
        )
        .bind(&coach)
        .bind(player)
        .bind(slot)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_error)?
        {
            return Err(TAKEN);
        }
    } else if slot.is_some() {
        return Err((400, "Schedule units after purchase."));
    }
    if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM coach_requests WHERE player_id=$1 AND coach_id=$2
        AND status IN ('pending','accepted') AND (status='pending' OR expires>$3 OR (expires IS NULL AND slot+3600>$3)))")
        .bind(player).bind(&coach).bind(at).fetch_one(&mut *conn).await.map_err(db_error)?{
        return Err((409,"You already have an active booking with this coach."));
    }
    Ok(q)
}

async fn others(db: &PgPool, coach: &str, slot: Option<i64>, player: &str, at: i64) -> Result<i64> {
    let sql = if slot.is_some() {
        "slot=$5"
    } else {
        "slot IS NULL"
    };
    let query=format!("SELECT count(*) FROM (SELECT 1 FROM payments
        WHERE checkout_env=$1 AND coach=$2 AND {sql} AND status='created' AND created>$3 AND player<>$4
        ORDER BY created DESC LIMIT 1000) recent");
    let mut q = sqlx::query_scalar(&query)
        .bind(mode())
        .bind(coach)
        .bind(at - 300)
        .bind(player);
    if let Some(s) = slot {
        q = q.bind(s);
    }
    q.fetch_one(db).await.map_err(db_error)
}

async fn start(db: &PgPool, player: &str, v: &Value, at: i64) -> Result<Value> {
    let offer = field(v, "offerId")?;
    let slot = if v["slot"].is_null() {
        None
    } else {
        Some(v["slot"].as_i64().ok_or(TAKEN)?)
    };
    let cfg = config()?;
    let phone = if matches!(cfg.backend, Backend::Cashfree(_)) {
        if v["phone"].is_null() {
            return Err((
                409,
                "Paid bookings are only in the latest Aegis app for now. Nothing was charged.",
            ));
        }
        Some(
            super::cashfree::phone(&v["phone"])
                .ok_or((400, "Enter your 10-digit mobile number."))?,
        )
    } else {
        None
    };
    let mut tx = db.begin().await.map_err(db_error)?;
    let q = quote(&mut tx, player, offer, slot, at).await?;
    if v["checkoutTerms"] != CHECKOUT_TERMS {
        return Err((
            409,
            "Review and accept the current payment and refund terms.",
        ));
    }
    if q.booking_mode == "approve_first" && config()?.expiry <= 24 * 60 {
        return Err((
            409,
            "The payment window is too short for a 24-hour approval request.",
        ));
    }
    if v.get("revision").is_some_and(|rev| rev != q.revision) {
        return Err((409, "This has changed. Refresh and try again."));
    }
    tx.commit().await.map_err(db_error)?;
    let split = money::split(q.price);
    let id = Uuid::new_v4().to_string();
    let req = CreateOrder {
        receipt: id.clone(),
        amount: split.total,
        manual_capture: true,
    };
    let mut session = None;
    let order = match (&cfg.backend, phone) {
        (Backend::Cashfree(p), Some(phone)) => {
            p.open_order(req, player, phone).await.map(|(order, id)| {
                session = Some(id);
                order
            })
        }
        _ => with_provider!(&cfg.backend, p => p.create_order(req).await),
    }
    .map_err(|_| (502, "Could not create a payment. Please try again."))?;
    // Recheck both identities after network I/O so a concurrent closure
    // cannot leave a new, unanonymised ledger entry.
    let mut tx = db.begin().await.map_err(db_error)?;
    if sqlx::query("SELECT id FROM account_users WHERE id IN ($1,$2) AND suspended_at IS NULL ORDER BY id FOR SHARE")
        .bind(&q.seller).bind(player).fetch_all(&mut *tx).await.map_err(db_error)?.len()!=2{return Err(UNAVAILABLE);}
    sqlx::query("INSERT INTO payments(id,player,coach,title,game,slot,units_total,provider,provider_order,mode,
        total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,status,created,updated,
        checkout_env,offer_id,offer_revision,destination,capture_minutes,checkout_terms,invoice_issuer)
        VALUES($1,$2,$3,$4,$5,$6,$7,$25,$8,$22,$9,$10,$11,$12,$13,$14,$15,'created',$16,$16,$17,$18,$19,$20,$21,$23,$24)")
        .bind(&id).bind(player).bind(&q.seller).bind(q.title).bind(q.game).bind(slot).bind(q.units).bind(&order.order_id)
        .bind(split.total).bind(split.price).bind(split.player_fee).bind(split.seller_fee).bind(split.coach_share)
        .bind(split.aegis_fee).bind(split.gst_in_fee).bind(at).bind(mode()).bind(offer).bind(q.revision)
        .bind(q.destination).bind(cfg.expiry as i32).bind(&q.booking_mode)
        .bind(CHECKOUT_TERMS).bind(super::records::issuer()).bind(provider_name()).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let mut result = json!({"paymentId":id,"orderId":order.order_id,"amount":split.total,"mode":q.booking_mode,"request":q.booking_mode=="approve_first",
        "breakdown":{"price":split.price,"playerFee":split.player_fee,"total":split.total},
        "others":others(db,&q.seller,slot,player,at).await?});
    if let Backend::Test(p) = &cfg.backend {
        result["keyId"] = json!(p.key_id);
    }
    if let Some(session) = session {
        result["session"] = json!(session);
    }
    Ok(result)
}

#[derive(sqlx::FromRow)]
struct Charge {
    id: String,
    player: String,
    coach: String,
    slot: Option<i64>,
    offer_id: String,
    offer_revision: i32,
    status: String,
    request_id: Option<String>,
    provider_payment: Option<String>,
    total: i64,
    coach_share: i64,
    destination: String,
    authorised_at: Option<i64>,
    capture_minutes: i32,
    mode: String,
    retry_at: Option<i64>,
    capacity_loss: Option<String>,
    slot_lost: bool,
    capture_review: bool,
}

fn return_by(at: i64, minutes: i32) -> i64 {
    at + i64::from(minutes) * 60 + 10 * DAY
}

async fn outcome(db: &PgPool, id: &str, player: &str) -> Result<Value> {
    let c: Charge =
        sqlx::query_as("SELECT * FROM payments WHERE id=$1 AND player=$2 AND checkout_env=$3")
            .bind(id)
            .bind(player)
            .bind(mode())
            .fetch_optional(db)
            .await
            .map_err(db_error)?
            .ok_or(NOT_FOUND)?;
    let mut result = match c.status.as_str() {
        _ if c.capture_review => json!({"state":"failed","review":true}),
        "authorised" if c.mode == "approve_first" && c.retry_at.is_none() => {
            json!({"state":"pending","requestId":c.request_id,"reserved":c.total})
        }
        "created" | "authorised" => json!({"state":"open","processing":c.status=="authorised"}),
        "voided" if c.slot_lost => {
            json!({"state":"slot_taken","returnBy":return_by(c.authorised_at.ok_or(DB)?,c.capture_minutes)})
        }
        "voided" if c.mode == "approve_first" => json!({"state":"voided","amount":c.total,
            "returnBy":return_by(c.authorised_at.ok_or(DB)?,c.capture_minutes)}),
        "voided" => json!({"state":"voided"}),
        "captured" | "disputed" | "partly_refunded" | "refunded" => {
            let invoice: String =
                sqlx::query_scalar("SELECT number FROM fee_invoices WHERE payment_id=$1")
                    .bind(id)
                    .fetch_one(db)
                    .await
                    .map_err(db_error)?;
            json!({"state":"booked","requestId":c.request_id,"invoice":invoice})
        }
        _ => json!({"state":"failed"}),
    };
    if let Some(reason) = c.capacity_loss {
        let tag: Option<String> =
            sqlx::query_scalar("SELECT username FROM account_users WHERE id=$1")
                .bind(&c.coach)
                .fetch_optional(db)
                .await
                .map_err(db_error)?;
        if let Some(tag) = tag {
            result["message"] = json!(rules::message(&tag, &reason));
        }
    }
    result["others"] = json!(others(db, &c.coach, c.slot, player, now()).await?);
    if c.status == "created"
        && let Some(slot) = c.slot
    {
        result["taken"]=json!(sqlx::query_scalar::<_,bool>("SELECT EXISTS(
            SELECT 1 FROM reserved_slots s JOIN coach_requests r ON r.id=s.request_id
            WHERE s.account_id=$1 AND s.during && int8range($2,$2+3600::bigint) AND r.player_id<>$3)")
            .bind(c.coach).bind(slot).bind(player).fetch_one(db).await.map_err(db_error)?);
    }
    Ok(result)
}

async fn book(tx: &mut Transaction<'_, Postgres>, c: &Charge, at: i64) -> Result<()> {
    let q = quote(tx, &c.player, &c.offer_id, c.slot, at).await?;
    if q.revision != c.offer_revision
        || q.seller != c.coach
        || q.destination != c.destination
        || money::split(q.price).total != c.total
    {
        return Err(UNAVAILABLE);
    }
    let pending = c.mode == "approve_first";
    rules::check(tx, &c.coach, c.slot, at).await?;
    let id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created,
        offer_id,offer_kind,title,units_total,valid_days,turnaround_days,player_fee,seller_fee,game,expires,paid_request)
        SELECT $1,coach,player,slot,$2,price/100,$9,$3,offer_id,$4,title,units_total,$5,$6,
               player_fee/100,seller_fee/100,game,$7,$10 FROM payments WHERE id=$8")
        .bind(&id).bind(q.format).bind(at).bind(q.kind).bind(q.valid_days).bind(q.turnaround_days)
        .bind((!pending).then_some(at+DAY*i64::from(q.valid_days))).bind(&c.id)
        .bind(if pending {"pending"} else {"accepted"}).bind(pending).execute(&mut **tx).await.map_err(db_error)?;
    // The first authorised payment holds the hour for both people, approved or not.
    if let Some(slot) = c.slot {
        sqlx::query(
            "INSERT INTO reserved_slots(account_id,request_id,slot) VALUES ($1,$3,$4),($2,$3,$4)",
        )
        .bind(&c.coach)
        .bind(&c.player)
        .bind(&id)
        .bind(slot)
        .execute(&mut **tx)
        .await
        .map_err(
            |e| match e.as_database_error().and_then(|d| d.code()).as_deref() {
                Some("23P01" | "23505" | "40P01") => TAKEN,
                _ => DB,
            },
        )?;
    }
    sqlx::query("UPDATE payments SET request_id=$2,retry_at=$3 WHERE id=$1")
        .bind(&c.id)
        .bind(id)
        .bind((!pending).then_some(at))
        .execute(&mut **tx)
        .await
        .map_err(db_error)?;
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Decision {
    Claim,
    Complete,
    Cancel,
    Ignore,
}
fn decide(state: &str, event: &str, same_payment: bool) -> Decision {
    match (state, event) {
        ("created", "payment.authorized" | "payment.captured") => Decision::Claim,
        ("authorised", "payment.captured") if same_payment => Decision::Complete,
        ("created", "payment.failed") => Decision::Cancel,
        ("authorised", "payment.failed") if same_payment => Decision::Cancel,
        _ => Decision::Ignore,
    }
}

fn awaits_approval(mode: &str, decision: Decision, retry_at: Option<i64>) -> bool {
    mode == "approve_first" && (decision == Decision::Claim || retry_at.is_none())
}

pub(crate) async fn expire_requests(db: &PgPool, participant: Option<&str>, at: i64) -> Result<()> {
    let filter = if participant.is_some() {
        "AND (coach_id=$3 OR player_id=$3)"
    } else {
        ""
    };
    let sql = format!(
        "UPDATE coach_requests SET status='expired',revision=revision+1 WHERE id IN (
        SELECT r.id FROM payments p JOIN coach_requests r ON r.id=p.request_id
        WHERE r.paid_request AND r.status='pending' AND p.checkout_env=$2
        AND r.created<=$1 {filter} ORDER BY r.created,r.id LIMIT 100 FOR UPDATE OF p,r SKIP LOCKED)"
    );
    let mut q = sqlx::query(&sql).bind(at - DAY).bind(mode());
    if let Some(id) = participant {
        q = q.bind(id);
    }
    if q.execute(db).await.map_err(db_error)?.rows_affected() > 0 && participant.is_some() {
        drain_voids(db).await?;
    }
    Ok(())
}

// Claim a bounded batch after commit. A crash leaves the lease retryable.
// Razorpay currently relies on provider expiry for early release.
pub(crate) async fn drain_voids(db: &PgPool) -> Result<()> {
    if payments_mode() == Mode::Off {
        return Ok(());
    }
    let at = now();
    let rows:Vec<(String,String)>=sqlx::query_as("UPDATE payments SET retry_at=$2+60::bigint WHERE id IN (
        SELECT id FROM payments WHERE provider_payment IS NOT NULL AND checkout_env=$1
        AND (slot_lost OR (status='voided' AND mode='approve_first'))
        AND retry_at<=$2 AND NOT capture_review ORDER BY retry_at,id LIMIT 100 FOR UPDATE SKIP LOCKED)
        RETURNING id,provider_payment")
        .bind(mode()).bind(at).fetch_all(db).await.map_err(db_error)?;
    let mut done = Vec::new();
    for (id, payment_id) in rows {
        let req = Void { payment_id };
        let result = with_provider!(&config()?.backend, p => p.void(req).await);
        if result.is_ok() {
            done.push(id);
        }
    }
    if !done.is_empty() {
        sqlx::query(
            "UPDATE payments SET retry_at=NULL WHERE id=ANY($1) AND status IN ('voided','failed')",
        )
        .bind(done)
        .execute(db)
        .await
        .map_err(db_error)?;
    }
    Ok(())
}

async fn cancel(conn: &mut PgConnection, c: &Charge, state: &str) -> Result<()> {
    sqlx::query("UPDATE payments SET status=$2,updated=$3 WHERE id=$1")
        .bind(&c.id)
        .bind(state)
        .bind(now())
        .execute(&mut *conn)
        .await
        .map_err(db_error)?;
    if let Some(id) = &c.request_id {
        sqlx::query("UPDATE coach_requests SET status='cancelled',revision=revision+1 WHERE id=$1 AND status IN ('pending','accepted')")
            .bind(id).execute(&mut *conn).await.map_err(db_error)?;
        sqlx::query("DELETE FROM reserved_slots WHERE request_id=$1")
            .bind(id)
            .execute(&mut *conn)
            .await
            .map_err(db_error)?;
    }
    Ok(())
}

struct Event<'a> {
    order: &'a str,
    payment: &'a str,
    kind: &'a str,
    // Only provider webhooks carry an event ID and a signed amount.
    webhook: Option<(&'a str, i64)>,
}

// Browser and signed webhook paths converge here. Inserting the event and
// recording its effect commit together, so a failed transaction is retryable.
async fn process(db: &PgPool, event: Event<'_>) -> Result<()> {
    let at = now();
    let mut tx = db.begin().await.map_err(db_error)?;
    if let Some((key, _)) = event.webhook
        && sqlx::query(
            "INSERT INTO payment_events(provider,event_id,kind,received_at,processed_at)
           VALUES('razorpay',$1,$2,$3,$3) ON CONFLICT DO NOTHING",
        )
        .bind(key)
        .bind(event.kind)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?
        .rows_affected()
            == 0
    {
        return Ok(());
    }
    let c: Option<Charge> = sqlx::query_as(
        "SELECT * FROM payments WHERE provider_order=$1 AND checkout_env=$2 FOR UPDATE",
    )
    .bind(event.order)
    .bind(mode())
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    let Some(c) = c else {
        return tx.commit().await.map_err(db_error);
    };
    if event.webhook.is_some_and(|(_, amount)| amount != c.total) {
        return Err((400, "Payment amount mismatch."));
    }
    let same = c.provider_payment.as_deref() == Some(event.payment);
    let mut lost = false;
    let mut decision = decide(&c.status, event.kind, same);
    if decision == Decision::Cancel && c.status == "created" && event.webhook.is_some() {
        // One declined attempt doesn't end a Razorpay order: the player can try another card
        // or app on it. Unpaid orders are closed by the sweep.
        decision = Decision::Ignore;
    }
    let waiting = awaits_approval(&c.mode, decision, c.retry_at);
    match decision {
        Decision::Claim => {
            sqlx::query("UPDATE payments SET provider_payment=$2,status='authorised',authorised_at=$3,updated=$3,retry_at=$3 WHERE id=$1")
                .bind(&c.id).bind(event.payment).bind(at).execute(&mut *tx).await.map_err(db_error)?;
            use sqlx::Acquire;
            let mut save = tx.begin().await.map_err(db_error)?;
            match book(&mut save, &c, at).await {
                Ok(()) => save.commit().await.map_err(db_error)?,
                Err((400 | 409, msg)) => {
                    save.rollback().await.map_err(db_error)?;
                    sqlx::query("UPDATE payments SET status='voided',slot_lost=true,capacity_loss=$2,retry_at=$3 WHERE id=$1")
                        .bind(&c.id).bind(rules::loss(msg)).bind(at)
                        .execute(&mut *tx)
                        .await
                        .map_err(db_error)?;
                    lost = true;
                }
                Err(e) => return Err(e),
            }
        }
        Decision::Complete => {}
        Decision::Cancel => {
            cancel(&mut tx, &c, "failed").await?;
            return tx.commit().await.map_err(db_error);
        }
        Decision::Ignore
            if event.kind == "payment.captured"
                && matches!(c.status.as_str(), "voided" | "failed") =>
        {
            lost = true;
        }
        Decision::Ignore
            if c.status == "failed"
                && event.kind == "payment.authorized"
                && c.provider_payment.is_none()
                && provider_name() == "cashfree" =>
        {
            // Paid after we gave up on the order. Cashfree has already collected, so give it back.
            sqlx::query("UPDATE payments SET provider_payment=$2,authorised_at=$3,updated=$3,slot_lost=true,retry_at=$3 WHERE id=$1")
                .bind(&c.id).bind(event.payment).bind(at).execute(&mut *tx).await.map_err(db_error)?;
            lost = true;
        }
        Decision::Ignore => return tx.commit().await.map_err(db_error),
    }
    if waiting && event.kind == "payment.captured" && !lost {
        // The provider captured without approval. Never create a transfer
        // or leave an actionable approval for an unverified booking.
        sqlx::query(
            "UPDATE coach_requests SET status='cancelled',revision=revision+1
            WHERE id=(SELECT request_id FROM payments WHERE id=$1) AND status='pending'",
        )
        .bind(&c.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        lost = true;
    }
    if lost && event.kind == "payment.captured" {
        // A capture without a claim is a provider exception. Don't promise a
        // void or transfer funds. Keep the order identifiable for reconciliation.
        sqlx::query("UPDATE payments SET capture_review=true,retry_at=NULL,updated=$2 WHERE id=$1")
            .bind(&c.id)
            .bind(at)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
        tx.commit().await.map_err(db_error)?;
        eprintln!("Unmatched capture needs reconciliation");
        return Ok(());
    }
    if lost {
        tx.commit().await.map_err(db_error)?;
        // The debt is recorded first, so a crash or a refusal here is retried by the sweep.
        return drain_voids(db).await;
    }
    if waiting {
        return tx.commit().await.map_err(db_error);
    }
    if event.kind == "payment.captured" {
        return complete(db, tx, &c, event.payment).await;
    }
    tx.commit().await.map_err(db_error)?;
    capture(db, &c.id).await?;
    drain_voids(db).await
}

// Lease one capture at a time across callbacks, workers and server instances.
// No database connection is held during provider I/O.
pub(crate) async fn capture(db: &PgPool, id: &str) -> Result<()> {
    let (db, id) = (db.clone(), id.to_owned());
    detached(async move { capture_now(&db, &id).await }).await
}

async fn capture_now(db: &PgPool, id: &str) -> Result<()> {
    let at = now();
    let Some(c)=sqlx::query_as::<_,Charge>("UPDATE payments SET retry_at=$2+60::bigint
        WHERE id=$1 AND checkout_env=$3 AND status='authorised' AND request_id IS NOT NULL AND retry_at<=$2 AND NOT capture_review
        AND EXISTS (SELECT 1 FROM coach_requests r WHERE r.id=payments.request_id AND r.status='accepted') RETURNING *")
        .bind(id).bind(at).bind(mode()).fetch_optional(db).await.map_err(db_error)? else{return Ok(());};
    let payment = c.provider_payment.as_deref().ok_or(DB)?;
    let req = Capture {
        payment_id: payment.into(),
        amount: c.total,
    };
    let response = with_provider!(&config()?.backend, p => p.capture(req).await);
    let mut tx = db.begin().await.map_err(db_error)?;
    if sqlx::query("SELECT id FROM payments WHERE id=$1 AND status='authorised' FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?
        .is_none()
    {
        return Ok(());
    }
    match response {
        Ok(_) => complete(db, tx, &c, payment).await,
        Err(ProviderError::Expired | ProviderError::NotFound) => {
            cancel(&mut tx, &c, "voided").await?;
            tx.commit().await.map_err(db_error)
        }
        // A timeout or an ambiguous rejection can mean capture already
        // succeeded. Never cancel without a definitive failure.
        Err(_) => Ok(()),
    }
}

async fn complete(
    db: &PgPool,
    mut tx: Transaction<'_, Postgres>,
    c: &Charge,
    payment: &str,
) -> Result<()> {
    let at = now();
    sqlx::query("UPDATE payments SET status='captured',updated=$2 WHERE id=$1")
        .bind(&c.id)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    let (id,release_after):(String,i64)=sqlx::query_as("INSERT INTO transfers(payment_id,coach,amount,status,release_after,created,updated)
        SELECT p.id,p.coach,p.coach_share,'pending',
           CASE WHEN p.units_total=1 AND p.slot IS NOT NULL THEN p.slot+3600 ELSE r.expires END+259200,$2,$2
        FROM payments p JOIN coach_requests r ON r.id=p.request_id WHERE p.id=$1 RETURNING id,release_after")
        .bind(&c.id).bind(at).fetch_one(&mut *tx).await.map_err(db_error)?;
    sqlx::query(
        // An account closed during capture is settled at once.
        "UPDATE payments SET settle_at=CASE WHEN closure IS NULL THEN $2 ELSE $4 END,lease_until=$3 WHERE id=$1",
    )
        .bind(&c.id)
        .bind(release_after)
        .bind(at + 90)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query("SELECT issue_fee_invoice($1,$2)")
        .bind(&c.id)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    // Leave a durable pending record on an uncertain transfer response.
    // Blind retries could pay twice. Reconcile against Route before retrying.
    let req = CreateHeldTransfer {
        account: c.destination.clone(),
        amount: c.coach_share,
        payment_id: payment.into(),
        release_after,
    };
    let transfer = with_provider!(&config()?.backend, p => p.create_held_transfer(req).await);
    let mut tx = db.begin().await.map_err(db_error)?;
    sqlx::query("UPDATE payments SET lease_until=NULL WHERE id=$1 AND lease_until=$2")
        .bind(&c.id)
        .bind(at + 90)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    if let Ok(t) = transfer {
        sqlx::query("UPDATE transfers SET status='held',provider_transfer=$2,updated=$3 WHERE id=$1 AND status='pending'")
            .bind(id).bind(t.transfer_id).bind(now()).execute(&mut *tx).await.map_err(db_error)?;
    } else {
        sqlx::query(
            "UPDATE payments SET needs_recovery=true WHERE id=$1 AND EXISTS
            (SELECT 1 FROM transfers WHERE payment_id=$1 AND status='pending')",
        )
        .bind(&c.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        eprintln!("Held transfer pending reconciliation");
    }
    tx.commit().await.map_err(db_error)
}

pub async fn handle(db: &PgPool, op: &str, me: &str, v: &Value, at: i64) -> Result<Value> {
    let cfg = config()?;
    if op == "checkout_start" {
        return start(db, me, v, at).await;
    }
    if op == "payout_request" {
        sqlx::query("INSERT INTO payout_accounts(account_id,provider,kyc,updated,checkout_env)
            SELECT account_id,$4,'created',$2,$3 FROM coach_profiles WHERE account_id=$1 AND status='approved'
            ON CONFLICT DO NOTHING").bind(me).bind(at).bind(mode()).bind(provider_name()).execute(db).await.map_err(db_error)?;
        let kyc: String = sqlx::query_scalar(
            "SELECT kyc FROM payout_accounts WHERE account_id=$1 AND checkout_env=$2",
        )
        .bind(me)
        .bind(mode())
        .fetch_optional(db)
        .await
        .map_err(db_error)?
        .ok_or((403, "Save your seller profile first."))?;
        return Ok(json!({"kyc":kyc}));
    }
    let id = field(v, "paymentId")?;
    if op == "checkout_status" {
        return outcome(db, id, me).await;
    }
    let order: String = sqlx::query_scalar(
        "SELECT provider_order FROM payments WHERE id=$1 AND player=$2 AND checkout_env=$3",
    )
    .bind(id)
    .bind(me)
    .bind(mode())
    .fetch_optional(db)
    .await
    .map_err(db_error)?
    .ok_or(NOT_FOUND)?;
    if op == "checkout_fake" && matches!(cfg.backend, Backend::Fake(_)) {
        let payment = format!("pay_fake_{id}");
        if v["fail"] == true {
            process(
                db,
                Event {
                    order: &order,
                    payment: &payment,
                    kind: "payment.failed",
                    webhook: None,
                },
            )
            .await?;
            return outcome(db, id, me).await;
        }
        return Ok(
            json!({"paymentId":id,"providerPayment":payment,"signature":fake::sign(&order,&payment)}),
        );
    }
    if op != "checkout_confirm" {
        return Err(NOT_FOUND);
    }
    if let Backend::Cashfree(p) = &cfg.backend {
        settle(db, p, &order).await?;
        return outcome(db, id, me).await;
    }
    let payment = field(v, "providerPayment")?;
    let sig = v["signature"].as_str().ok_or(SIGNATURE)?;
    with_provider!(&cfg.backend, p => p.verify_checkout_signature(&order, payment, sig))
        .map_err(|_| SIGNATURE)?;
    let (pool, payment) = (db.clone(), payment.to_owned());
    detached(async move {
        let event = Event {
            order: &order,
            payment: &payment,
            kind: "payment.authorized",
            webhook: None,
        };
        process(&pool, event).await
    })
    .await?;
    outcome(db, id, me).await
}

/// Ask Cashfree whether an order was paid, and book it if so. Safe to repeat.
async fn settle(db: &PgPool, p: &super::cashfree::CashfreeProvider, order: &str) -> Result<()> {
    let paid = p.paid(order).await.map_err(|_| {
        (
            502,
            "Could not check your payment. Please try again in a moment.",
        )
    })?;
    let Some(payment) = paid else {
        return Ok(());
    };
    let (db, order) = (db.clone(), order.to_owned());
    detached(async move {
        let event = Event {
            order: &order,
            payment: &payment,
            kind: "payment.authorized",
            webhook: None,
        };
        process(&db, event).await
    })
    .await
}

async fn raw_event(mut req: Request<Body>) -> Result<(hyper::HeaderMap, Vec<u8>)> {
    if req.method() != Method::POST {
        return Err((405, "Method not allowed."));
    }
    let bad = (400, "Invalid event.");
    let mut bytes = Vec::new();
    while let Some(chunk) = req.body_mut().data().await {
        let chunk = chunk.map_err(|_| bad)?;
        if bytes.len() + chunk.len() > 65536 {
            return Err((413, "Event too large."));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((std::mem::take(req.headers_mut()), bytes))
}

async fn verified_event(
    req: Request<Body>,
    provider: &impl PaymentProvider,
) -> Result<(String, Value)> {
    let bad = (400, "Invalid event.");
    let (headers, bytes) = raw_event(req).await?;
    let header = |key: &str| headers.get(key).and_then(|s| s.to_str().ok());
    provider
        .verify_webhook_signature(&bytes, header("x-razorpay-signature").ok_or(SIGNATURE)?)
        .map_err(|_| SIGNATURE)?;
    let event_id = header("x-razorpay-event-id")
        .filter(|s| razorpay::valid_id(s))
        .ok_or(bad)?;
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| bad)?;
    Ok((event_id.to_owned(), data))
}

async fn receive(req: Request<Body>) -> Result<()> {
    let bad = (400, "Invalid event.");
    let provider = match req.uri().path() {
        "/webhooks/cashfree" => "cashfree",
        _ => "razorpay",
    };
    if provider != provider_name() {
        return Err((404, "Not found."));
    }
    if let Backend::Cashfree(p) = &config()?.backend {
        let (headers, bytes) = raw_event(req).await?;
        let header = |key: &str| {
            headers
                .get(key)
                .and_then(|s| s.to_str().ok())
                .ok_or(SIGNATURE)
        };
        p.verify_webhook(
            &bytes,
            header("x-webhook-timestamp")?,
            header("x-webhook-signature")?,
        )
        .map_err(|_| SIGNATURE)?;
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| bad)?;
        // The event only says where to look. What was paid always comes from Cashfree itself.
        if data["type"] == "PAYMENT_SUCCESS_WEBHOOK" {
            let db = crate::market::pool().ok_or(DB)?;
            settle(db, p, field(&data["data"]["order"], "order_id")?).await?;
        }
        return Ok(());
    }
    let (event_id, data) = match &config()?.backend {
        Backend::Test(p) => verified_event(req, p.as_ref()).await?,
        Backend::Fake(p) => verified_event(req, p).await?,
        Backend::Cashfree(_) => return Err(bad),
    };
    // Simulator IDs must never consume a test provider event.
    let event_id = if mode() == "fake" {
        format!("fake:{event_id}")
    } else {
        event_id
    };
    let kind = data["event"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 128 && !s.contains('\0'))
        .ok_or(bad)?;
    let db = crate::market::pool().ok_or(DB)?;
    let e = &data["payload"]["payment"]["entity"];
    if !matches!(
        kind,
        "payment.authorized" | "payment.captured" | "payment.failed"
    ) || e["order_id"].is_null()
    {
        return super::events::receive(db, &event_id, kind, &data["payload"]).await;
    }
    if e["currency"] != "INR" {
        return Err(bad);
    }
    process(
        db,
        Event {
            order: field(e, "order_id")?,
            payment: field(e, "id")?,
            kind,
            webhook: Some((&event_id, e["amount"].as_i64().ok_or(bad)?)),
        },
    )
    .await
}

// The server drops a request's work when the caller disconnects. Money steps must not stop
// between the provider's answer and our record of it, so they run in their own task.
pub(super) async fn detached<T: Send + 'static>(
    work: impl Future<Output = Result<T>> + Send + 'static,
) -> Result<T> {
    tokio::spawn(work).await.unwrap_or(Err(DB))
}

pub async fn webhook(req: Request<Body>) -> Response<Body> {
    let (status, msg) = detached(receive(req)).await.err().unwrap_or((200, "OK"));
    crate::response(StatusCode::from_u16(status).unwrap(), crate::PLAIN, msg)
}

async fn sweep(db: &PgPool) -> Result<()> {
    let at = now();
    expire_requests(db, None, at).await?;
    drain_voids(db).await?;
    // A crash between capture and recording a Route response must surface
    // promptly, without ever repeating an ambiguous transfer.
    sqlx::query(
        "UPDATE payments SET needs_recovery=true,lease_until=NULL,updated=$2 WHERE id IN
         (SELECT p.id FROM payments p JOIN transfers t ON t.payment_id=p.id
          WHERE p.checkout_env=$1 AND t.status='pending' AND NOT p.needs_recovery
            AND p.lease_until<=$2 ORDER BY p.lease_until,p.id LIMIT 100 FOR UPDATE OF p SKIP LOCKED)"
    ).bind(mode()).bind(at).execute(db).await.map_err(db_error)?;
    if let Backend::Cashfree(p) = &config()?.backend {
        // The app may have closed before telling us. Ask before giving up on an order.
        let orders: Vec<String> = sqlx::query_scalar(
            "SELECT provider_order FROM payments WHERE checkout_env=$1 AND status='created'
            AND provider='cashfree' AND created<$2 ORDER BY created,id LIMIT 20",
        )
        .bind(mode())
        .bind(at - 1080)
        .fetch_all(db)
        .await
        .map_err(db_error)?;
        for order in orders {
            if settle(db, p, &order).await.is_err() {
                eprintln!("Cashfree order check failed");
            }
        }
    }
    sqlx::query(
        "UPDATE payments SET status='failed',updated=$2 WHERE id IN
        (SELECT id FROM payments WHERE checkout_env=$1 AND status='created' AND created<$3
        ORDER BY created,id LIMIT 100 FOR UPDATE SKIP LOCKED)",
    )
    .bind(mode())
    .bind(at)
    .bind(at - 1800)
    .execute(db)
    .await
    .map_err(db_error)?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM payments WHERE checkout_env=$1 AND status='authorised'
        AND request_id IS NOT NULL AND retry_at<=$2 ORDER BY retry_at,id LIMIT 10",
    )
    .bind(mode())
    .bind(at)
    .fetch_all(db)
    .await
    .map_err(db_error)?;
    use futures_util::{StreamExt, stream};
    stream::iter(ids)
        .for_each_concurrent(4, |id| async move {
            if capture(db, &id).await.is_err() {
                eprintln!("Payment retry failed");
            }
        })
        .await;
    super::refunds::sweep(db, at).await
}

pub fn start_worker() {
    if payments_mode() != Mode::Off
        && let Some(db) = crate::market::pool()
    {
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(60));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                interval.tick().await;
                let (work, recon) = tokio::join!(sweep(db), super::recon::daily(db, now()));
                if recon.is_err() {
                    eprintln!("Daily reconciliation failed");
                }
                if work.is_err() {
                    eprintln!("Payment sweep failed");
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn approval_blocks_capture_until_accepted() {
        assert!(awaits_approval("approve_first", Decision::Claim, None));
        assert!(awaits_approval("approve_first", Decision::Complete, None));
        assert!(!awaits_approval(
            "approve_first",
            Decision::Complete,
            Some(123)
        ));
        assert!(!awaits_approval("instant", Decision::Claim, None));
    }

    #[test]
    fn only_first_authorization_claims() {
        use Decision::*;
        assert_eq!(decide("created", "payment.authorized", false), Claim);
        assert_eq!(decide("created", "payment.captured", false), Claim);
        assert_eq!(decide("authorised", "payment.captured", true), Complete);
        assert_eq!(decide("authorised", "payment.failed", true), Cancel);
        assert_eq!(decide("authorised", "payment.failed", false), Ignore);
        for status in ["authorised", "captured", "voided", "failed"] {
            assert_eq!(decide(status, "payment.authorized", true), Ignore);
        }
        assert_eq!(decide("captured", "payment.failed", true), Ignore);
    }
    #[tokio::test]
    async fn webhook_verifies_raw_bytes_before_parsing_and_limits_size() {
        use ring::hmac;
        let p = razorpay::RazorpayProvider::new("fixture".into(), b"checkout", b"hook");
        let body = b"{ \"event\": \"unknown\" }\n";
        let key = hmac::Key::new(hmac::HMAC_SHA256, b"hook");
        let signature = hex::encode(hmac::sign(&key, body));
        let request = |data: Vec<u8>| {
            Request::post("/webhooks/razorpay")
                .header("x-razorpay-event-id", "evt_1")
                .header("x-razorpay-signature", &signature)
                .body(Body::from(data))
                .unwrap()
        };
        assert_eq!(
            verified_event(request(body.to_vec()), &p).await.unwrap(),
            ("evt_1".to_string(), json!({"event":"unknown"}))
        );
        assert_eq!(
            verified_event(request(body[..body.len() - 1].to_vec()), &p)
                .await
                .unwrap_err(),
            SIGNATURE
        );
        assert_eq!(
            verified_event(request(vec![0; 65537]), &p)
                .await
                .unwrap_err()
                .0,
            413
        );
    }

    #[test]
    fn return_window_includes_expiry() {
        assert_eq!(return_by(123, 4320), 123 + 13 * DAY);
        assert_eq!(return_by(123, 90), 123 + 5400 + 10 * DAY);
    }
}
