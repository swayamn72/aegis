use crate::payments::rules;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, QueryBuilder};

#[path = "offers.rs"]
mod offers;
pub(crate) use offers::start_expiry_worker;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;

const MINUTE: i64 = 60;
const HOUR: i64 = 3600;
const REVIEW_WINDOW: i64 = 14 * 86_400;
const HORIZON: i64 = 90 * 86_400;
const MAX_PRICE: i64 = 100_000;
// Ten a day across the horizon.
const MAX_SLOTS: usize = 900;
// Directory cards show the next opening. The detail action returns every time.
const CARD_SLOTS: usize = 12;
const LIST_LIMIT: i64 = 200;
const PAGE_SIZE: i64 = 20;
const MAX_PAGE: i64 = 50;
const UNAVAILABLE: Fail = (403, "This profile is unavailable.");
const STALE: Fail = (
    409,
    "Profile changed. Review the latest version before saving.",
);
/// The revision of an account with no profile yet.
const NEW: &str = "new";
/// SQL digest of the fields the profile editor publishes. Only shown to the owner.
const REVISION: &str = "encode(sha256(convert_to(jsonb_build_array(
    game,language,specialty,bio,achievement,slots)::text,'UTF8')),'hex')";
const NO_SHOW_WINDOW: i64 = 180 * 86_400;
/// Public no-shows for coach_profiles p. Append the earliest decision time.
/// Counts only a player's own booking, upheld by an independent staff member.
/// Several upheld reports on one booking count once.
const NO_SHOWS: &str =
    "SELECT count(DISTINCT n.request_id) FROM reports n JOIN coach_requests b ON b.id=n.request_id
    AND b.coach_id=n.target AND b.player_id=n.reporter
    WHERE n.target=p.account_id AND n.reason='no_show' AND n.outcome='upheld'
    AND n.independently_reviewed AND n.resolved_at >= ";

pub async fn handle(
    db: &PgPool,
    action: &str,
    actor: Option<(&str, &str)>,
    input: &Value,
    now: i64,
) -> Res {
    let auth = || actor.ok_or((401, "Sign in to continue."));
    match action {
        "browse" => browse(db, input, now, actor.map(|a| a.0)).await,
        "detail" => detail(db, input, actor.map(|a| a.0), now).await,
        "mine" => mine(db, auth()?, input, now).await,
        "apply" => apply(db, auth()?, input, now).await,
        "booking_settings" => settings(db, auth()?.0, input).await,
        "waitlist_join" | "waitlist_leave" => waitlist(db, auth()?.0, action, input, now).await,
        "notices" | "notices_seen" => notices(db, auth()?.0, action, now).await,
        "request" => offers::request(db, auth()?.0, input, now).await,
        "respond" | "unit" => offers::advance(db, auth()?.0, action, input, now).await,
        "pro_apply" => {
            let (me, name) = auth()?;
            // A different tab may have switched accounts since the proof was typed.
            // Older clients omit the name.
            if input.get("username").is_some_and(|v| v != name) {
                return Err(crate::accounts::SIGN_IN);
            }
            offers::manage(db, me, action, input, now).await
        }
        "offer" | "offer_pause" | "offer_delete" => {
            offers::manage(db, auth()?.0, action, input, now).await
        }
        "deliveries" => offers::deliveries(db, auth()?.0, input).await,
        "review" => leave_review(db, auth()?, input, now).await,
        _ => Err((404, "Unknown action.")),
    }
}

async fn settings(db: &PgPool, me: &str, v: &Value) -> Res {
    let mode = match v.get("booking_mode") {
        None => None,
        Some(m) if matches!(m.as_str(), Some("instant" | "approve_first")) => m.as_str(),
        _ => return Err((400, "Choose instant or approve first.")),
    };
    let limit = |key: &str, max: i64| -> Result<Option<i32>, Fail> {
        if v[key].is_null() {
            return Ok(None);
        }
        v[key]
            .as_i64()
            .filter(|&n| (1..=max).contains(&n))
            .map(|n| Some(n as i32))
            .ok_or((400, "Check the booking limits."))
    };
    let saved = sqlx::query(
        "UPDATE coach_profiles SET booking_mode=coalesce($2,booking_mode),
        max_per_day=CASE WHEN $6 THEN $3 ELSE max_per_day END,
        max_per_week=CASE WHEN $7 THEN $4 ELSE max_per_week END,
        max_active_orders=CASE WHEN $8 THEN $5 ELSE max_active_orders END
        WHERE account_id=$1 AND status='approved'",
    )
    .bind(me)
    .bind(mode)
    .bind(limit("max_per_day", 20)?)
    .bind(limit("max_per_week", 50)?)
    .bind(limit("max_active_orders", 50)?)
    .bind(v.get("max_per_day").is_some())
    .bind(v.get("max_per_week").is_some())
    .bind(v.get("max_active_orders").is_some())
    .execute(db)
    .await
    .map_err(fail)?;
    if saved.rows_affected() == 0 {
        return Err((403, "Save your seller profile first."));
    }
    Ok(json!({"saved":true}))
}

async fn waitlist(db: &PgPool, me: &str, op: &str, v: &Value, now: i64) -> Res {
    let coach = text(v, "coach", 36, "Choose a coach.")?;
    if op == "waitlist_leave" {
        sqlx::query("DELETE FROM waitlist WHERE coach=$1 AND player=$2")
            .bind(coach)
            .bind(me)
            .execute(db)
            .await
            .map_err(fail)?;
        return Ok(json!({"waitlisted":false}));
    }
    if coach == me {
        return Err((400, "You can't join your own waitlist."));
    }
    let mut tx = db.begin().await.map_err(fail)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('waitlist'),hashtext($1))")
        .bind(me)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    let missing = (404, "That coach isn't available.");
    // Lock both accounts in a stable order before the profile, as account
    // closure does. The insert's foreign keys would otherwise lock them last.
    let live = sqlx::query(
        "SELECT id FROM account_users WHERE id IN ($1,$2)
        AND suspended_at IS NULL ORDER BY id LIMIT 2 FOR SHARE",
    )
    .bind(coach)
    .bind(me)
    .fetch_all(&mut *tx)
    .await
    .map_err(fail)?;
    if live.len() != 2 {
        return Err(missing);
    }
    // A block may commit while we wait for this profile. Check the pair in
    // a fresh snapshot after taking the same lock as the block trigger.
    sqlx::query("SELECT account_id FROM coach_profiles WHERE account_id=$1 AND status='approved' FOR UPDATE")
        .bind(coach)
        .fetch_optional(&mut *tx)
        .await
        .map_err(fail)?
        .ok_or(missing)?;
    let blocked: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM blocks WHERE blocker=$1 AND blocked=$2)
        OR EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=$1)",
    )
    .bind(coach)
    .bind(me)
    .fetch_one(&mut *tx)
    .await
    .map_err(fail)?;
    if blocked {
        return Err(missing);
    }
    let a = rules::availability(&mut tx, &[coach], Some(me), now)
        .await?
        .remove(coach)
        .ok_or(missing)?;
    if !a.waitlisted {
        if !a.slots.is_empty() {
            return Err((409, "This coach has open times."));
        }
        if sqlx::query_scalar::<_, bool>(
            "SELECT count(*)=30 FROM (SELECT 1 FROM waitlist
            WHERE player=$1 AND expires>$2 LIMIT 30) active",
        )
        .bind(me)
        .bind(now)
        .fetch_one(&mut *tx)
        .await
        .map_err(fail)?
        {
            return Err((409, "You can join up to 30 waitlists."));
        }
        sqlx::query("DELETE FROM waitlist WHERE coach=$1 AND player=$2 AND expires<=$3")
            .bind(coach)
            .bind(me)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
        sqlx::query("INSERT INTO waitlist(coach,player,joined,expires) VALUES($1,$2,$3,$4)")
            .bind(coach)
            .bind(me)
            .bind(now)
            .bind(now + 14 * 86400)
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
    }
    tx.commit().await.map_err(fail)?;
    Ok(json!({"waitlisted":true}))
}

async fn notices(db: &PgPool, me: &str, op: &str, now: i64) -> Res {
    if op == "notices_seen" {
        sqlx::query(
            "UPDATE notices SET seen=true WHERE id IN (SELECT id FROM notices
            WHERE account=$1 AND NOT seen ORDER BY id LIMIT 1000)",
        )
        .bind(me)
        .execute(db)
        .await
        .map_err(fail)?;
    }
    sqlx::query_scalar(
        "SELECT jsonb_build_object(
        'unseen',(SELECT count(*) FROM notices WHERE account=$1 AND NOT seen AND created>=$2),
        'notices',ARRAY(SELECT jsonb_build_object('id',n.id,'kind',n.kind,'coach',n.coach,
           'tag',u.username,'created',n.created,'seen',n.seen)
           FROM notices n JOIN account_users u ON u.id=n.coach WHERE n.account=$1 AND n.created>=$2
           ORDER BY n.created DESC,n.id DESC LIMIT 20))",
    )
    .bind(me)
    .bind(now - 30 * 86400)
    .fetch_one(db)
    .await
    .map_err(fail)
}

fn fail(_: sqlx::Error) -> Fail {
    (500, "Something went wrong. Please try again.")
}

/// Exclusion (23P01) or unique (23505) violations mean someone already holds that time.
/// Racing inserts against an exclusion constraint can also end in a deadlock (40P01);
/// PostgreSQL has rolled the loser back, so it is the same answer.
fn booked(e: sqlx::Error) -> Fail {
    let code = e
        .as_database_error()
        .and_then(|d| d.code())
        .map(|c| c.into_owned());
    match code.as_deref() {
        Some("23P01" | "23505" | "40P01") => (409, "That time is already booked."),
        _ => fail(e),
    }
}

#[derive(sqlx::FromRow, serde::Serialize)]
struct Listing {
    id: String,
    tag: String,
    verified: bool,
    game: String,
    language: String,
    specialty: String,
    bio: String,
    achievement: String,
    price: i64,
    pro: bool,
    offer_game: String,
    units: i32,
    #[serde(rename = "reviewCount")]
    review_count: i64,
    #[serde(rename = "unitsCompleted")]
    units_completed: i64,
    #[serde(rename = "noShows")]
    no_shows: i64,
    #[serde(skip)]
    rating_sum: i64,
    #[serde(skip)]
    updated: i64,
}

// Fixed-width hex. Account IDs are canonical lowercase UUIDs (0001_accounts).
fn encode_cursor(updated: i64, id: &str) -> String {
    format!("{updated:016x}{}", id.replace('-', ""))
}

fn decode_cursor(value: &Value) -> Result<(i64, String), Fail> {
    let bad = (400, "Invalid directory cursor.");
    let raw = value.as_str().ok_or(bad)?;
    if raw.len() != 48 || !raw.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(bad);
    }
    let updated = u64::from_str_radix(&raw[..16], 16).map_err(|_| bad)? as i64;
    let id = uuid::Uuid::parse_str(&raw[16..]).map_err(|_| bad)?;
    Ok((updated, id.to_string()))
}

fn directory_query<'a>(
    input: &'a Value,
    now: i64,
    viewer: Option<&'a str>,
) -> Result<(QueryBuilder<'a, Postgres>, usize), Fail> {
    let limit = match input.get("limit") {
        None => PAGE_SIZE,
        Some(v) => v
            .as_i64()
            .filter(|n| (1..=MAX_PAGE).contains(n))
            .ok_or((400, "Choose a page size from 1 to 50."))?,
    };
    let sort = match input.get("sort").map(Value::as_str) {
        None | Some(Some("newest")) => "p.updated",
        Some(Some("rating")) => "coalesce(p.rating_sum*1000000/nullif(p.review_count,0),0)",
        Some(Some("price")) => "-o.price",
        _ => return Err((400, "Choose a sort order.")),
    };
    let mut q=QueryBuilder::new(format!(
        "SELECT p.account_id AS id,p.username AS tag,u.verified,p.game,p.language,
         p.specialty,p.bio,p.achievement,p.pro_status='approved' AS pro,o.price,o.game AS offer_game,o.units,
         p.review_count,p.rating_sum,p.units_completed,{sort} AS updated,
         ({NO_SHOWS}"));
    q.push_bind(now - NO_SHOW_WINDOW).push(
        ") AS no_shows
        FROM coach_profiles p JOIN account_users u ON u.id=p.account_id AND u.suspended_at IS NULL",
    );
    // For price order, seek directly in offer_by_price. Compare against the
    // cheapest matching offer before the cursor so a seller cannot repeat.
    let by_price = sort == "-o.price";
    if by_price {
        q.push(" JOIN offers o ON o.seller=p.account_id WHERE p.status='approved' AND o.active AND o.id=(SELECT f.id");
    } else {
        q.push(" CROSS JOIN LATERAL (SELECT f.price,f.game,f.units");
    }
    q.push(
        " FROM offers f JOIN games g ON g.slug=f.game AND g.active
        WHERE f.seller=p.account_id AND f.active",
    );
    if input["kind"] == "match_pack" {
        q.push(" AND f.kind='match_pack' AND p.pro_status='approved'");
    } else {
        q.push(" AND f.kind<>'match_pack'");
        if input.get("kind").is_some() {
            let kind = offers::kind(input)?;
            q.push(" AND f.kind=").push_bind(kind);
        }
    }
    if input.get("game").is_some() {
        q.push(" AND f.game=")
            .push_bind(text(input, "game", 40, "Choose a game.")?);
    }
    if input.get("format").is_some() {
        q.push(" AND f.format=").push_bind(offers::format(input)?);
    }
    if input.get("focus").is_some() {
        let tag = text(input, "focus", 20, "Choose a focus.")?;
        if !offers::FOCUS.contains(&tag) {
            return Err((400, "Choose a focus."));
        }
        q.push(" AND ").push_bind(tag).push("=ANY(f.focus)");
    }
    for (key, op) in [("budget", " AND f.price<="), ("min", " AND f.price>=")] {
        if input.get(key).is_some() {
            q.push(op).push_bind(price(input, key)?);
        }
    }
    q.push(" ORDER BY f.price,f.id LIMIT 1)");
    if !by_price {
        q.push(" o WHERE p.status='approved'");
    }
    if let Some(me) = viewer {
        q.push(" AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=")
            .push_bind(me)
            .push(" AND blocked=p.account_id) AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocked=")
            .push_bind(me)
            .push(" AND blocker=p.account_id)");
    }
    if input.get("language").is_some() {
        q.push(" AND p.language=")
            .push_bind(text(input, "language", 40, "Enter a language.")?);
    }
    let tie = if by_price { "o.seller" } else { "p.account_id" };
    if let Some(cursor) = input.get("cursor") {
        let (key, id) = decode_cursor(cursor)?;
        q.push(format!(" AND ({sort},{tie})<("))
            .push_bind(key)
            .push(",")
            .push_bind(id)
            .push(")");
    }
    q.push(format!(" ORDER BY {sort} DESC,{tie} DESC LIMIT "))
        .push_bind(limit + 1);
    Ok((q, limit as usize))
}

fn average(sum: i64, count: i64) -> Option<String> {
    if count == 0 {
        return None;
    }
    // Round halves up without floating point ties.
    let tenths = (i128::from(sum) * 10 + i128::from(count / 2)) / i128::from(count);
    Some(format!("{}.{}", tenths / 10, tenths % 10))
}

fn page(mut coaches: Vec<Listing>, limit: usize) -> Value {
    let next = if coaches.len() > limit {
        coaches.truncate(limit);
        coaches.last().map(|c| encode_cursor(c.updated, &c.id))
    } else {
        None
    };
    let mut result = json!({ "next": next });
    result["coaches"] = coaches
        .into_iter()
        .map(|c| {
            let mut listing = json!(c);
            listing["rating"] = json!(average(c.rating_sum, c.review_count));
            listing
        })
        .collect();
    result
}

async fn browse(db: &PgPool, input: &Value, now: i64, viewer: Option<&str>) -> Res {
    let (mut q, limit) = directory_query(input, now, viewer)?;
    reveal_due(db, now, 32).await.map_err(fail)?;
    let rows = q.build_query_as().fetch_all(db).await.map_err(fail)?;
    let mut data = page(rows, limit);
    if let Some(cards) = data["coaches"].as_array_mut() {
        let ids: Vec<_> = cards.iter().filter_map(|c| c["id"].as_str()).collect();
        let mut conn = db.acquire().await.map_err(fail)?;
        let mut calendar = rules::availability(&mut conn, &ids, viewer, now).await?;
        for card in cards {
            if let Some(mut a) = calendar.remove(card["id"].as_str().unwrap_or_default()) {
                card["fullyBooked"] = json!(a.fully_booked());
                a.slots.truncate(CARD_SLOTS);
                a.full_slots.truncate(CARD_SLOTS);
                card["slots"] = json!(a.slots);
                card["fullSlots"] = json!(a.full_slots);
            }
        }
    }
    data["fees"] = offers::fees();
    Ok(data)
}

async fn detail(db: &PgPool, input: &Value, viewer: Option<&str>, now: i64) -> Res {
    let coach = text(input, "coachId", 36, "Choose a coach.")?;
    if coach.contains('\0') {
        return Err((400, "Choose a coach."));
    }
    let (created, id) = input
        .get("reviewCursor")
        .map(decode_cursor)
        .transpose()?
        .unwrap_or((i64::MAX, String::new()));
    reveal_due(db, now, 32).await.map_err(fail)?;
    let (sum,count,units,no_shows,mut reviews,items):(i64,i64,i64,i64,Vec<Value>,Vec<Value>) = sqlx::query_as(&format!(
        "SELECT p.rating_sum, p.review_count,p.units_completed,
         ({NO_SHOWS}$5), ARRAY(
             SELECT jsonb_build_object('tag', u.username, 'rating', r.rating, 'text', r.text,
                 'created',r.created,'id',r.request_id)
             FROM reviews r JOIN account_users u ON u.id = r.player
             WHERE r.coach = p.account_id AND r.revealed_at IS NOT NULL
               AND (r.created,r.request_id)<($3,$4)
             ORDER BY r.created DESC, r.request_id DESC LIMIT 11
         ), ARRAY(SELECT to_jsonb(f)-'legacy_price' FROM offers f JOIN games g ON g.slug=f.game AND g.active
             WHERE f.seller=p.account_id AND f.active AND (f.kind<>'match_pack' OR p.pro_status='approved')
             ORDER BY f.price,f.id LIMIT 12) FROM coach_profiles p WHERE p.account_id = $1 AND p.status = 'approved'
         AND EXISTS (SELECT 1 FROM account_users WHERE id=p.account_id AND suspended_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = $2 AND blocked = p.account_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocked = $2 AND blocker = p.account_id) LIMIT 1",
    ))
    .bind(coach).bind(viewer).bind(created).bind(id).bind(now-NO_SHOW_WINDOW)
    .fetch_optional(db)
    .await
    .map_err(fail)?
    .ok_or((404, "That coach isn't available."))?;
    let next = (reviews.len() > 10).then(|| {
        encode_cursor(
            reviews[9]["created"].as_i64().unwrap(),
            reviews[9]["id"].as_str().unwrap(),
        )
    });
    reviews.truncate(10);
    for r in &mut reviews {
        let fields = r.as_object_mut().unwrap();
        fields.remove("created");
        fields.remove("id");
    }
    let mut conn = db.acquire().await.map_err(fail)?;
    let a = rules::availability(&mut conn, &[coach], viewer, now)
        .await?
        .remove(coach)
        .ok_or((404, "That coach isn't available."))?;
    // Notices can open a profile outside the current directory page.
    let profile:Value=sqlx::query_scalar("SELECT jsonb_build_object('id',p.account_id,'tag',p.username,
        'game',p.game,'specialty',p.specialty,'bio',p.bio,'language',p.language,'achievement',p.achievement,
        'pro',p.pro_status='approved','verified',u.verified) FROM coach_profiles p
        JOIN account_users u ON u.id=p.account_id WHERE p.account_id=$1 AND p.status='approved'")
        .bind(coach).fetch_one(&mut *conn).await.map_err(fail)?;
    Ok(
        json!({ "profile":profile,"slots":a.slots,"fullSlots":a.full_slots,"ordersFull":a.orders_full,
        "fullyBooked":a.fully_booked(),"waitlisted":a.waitlisted,"bookingMode":a.booking_mode,
        "rating": average(sum, count), "reviewCount": count, "reviews": reviews,
        "nextReview":next,"offers":items,"fees":offers::fees(),"unitsCompleted":units,"noShows":no_shows }),
    )
}

// Legacy sessions open after the full hour. The deadline itself is closed.
fn review_slots(now: i64) -> std::ops::Range<i64> {
    now - HOUR - REVIEW_WINDOW + 1..now - HOUR
}

fn review_input(input: &Value) -> Result<(&str, i16, &str), Fail> {
    let id = text(input, "id", 36, "Choose a session.")?;
    if id.contains('\0') {
        return Err((400, "Choose a session."));
    }
    let rating = input["rating"]
        .as_i64()
        .filter(|r| (1..=5).contains(r))
        .ok_or((400, "Choose a rating from 1 to 5 stars."))?;
    let comment = match &input["text"] {
        Value::Null => "",
        Value::String(s) if !s.contains('\0') && s.chars().count() <= 600 => s.trim(),
        _ => return Err((400, "Enter a review of up to 600 characters.")),
    };
    Ok((id, rating as i16, comment))
}

async fn leave_review(db: &PgPool, (me, _): (&str, &str), input: &Value, now: i64) -> Res {
    let (id, rating, comment) = review_input(input)?;
    let slots = review_slots(now);
    let mut tx = db.begin().await.map_err(fail)?;
    // Serialize opposite submissions. The next statement gets a fresh snapshot
    // even if we had to wait for the other writer to commit.
    let seller: bool = sqlx::query_scalar(
        "SELECT coach_id=$2 FROM coach_requests
         WHERE id=$1 AND $2 IN (coach_id,player_id)
           AND ((offer_kind IS NULL AND status='accepted' AND slot >= $3 AND slot < $4)
             OR (status='completed' AND completed_at <= $5 AND review_deadline > $5))
           AND EXISTS (SELECT 1 FROM coach_profiles WHERE account_id=coach_id)
           AND EXISTS (SELECT 1 FROM account_users WHERE id=player_id AND username_key IS NOT NULL)
         LIMIT 1 FOR UPDATE",
    )
    .bind(id)
    .bind(me)
    .bind(slots.start)
    .bind(slots.end)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(fail)?
    .ok_or((
        403,
        "Only participants can review a completed order within 14 days.",
    ))?;

    // Only fixed table/column names are interpolated. An existing (including
    // pre-migration) counterpart makes the new review public immediately.
    let (own, column, other, coach_source, player_source) = if seller {
        ("player_reviews", "seller", "reviews", "prior", "added")
    } else {
        ("reviews", "coach", "player_reviews", "added", "prior")
    };
    let sql=format!("WITH added AS (
        INSERT INTO {own}(request_id,{column},player,rating,text,created,revealed_at)
        SELECT id,coach_id,player_id,$2,$3,$4,
            CASE WHEN EXISTS(SELECT 1 FROM {other} WHERE request_id=$1) THEN $4::bigint END
        FROM coach_requests WHERE id=$1
        ON CONFLICT (request_id) DO NOTHING RETURNING *
    ), marked AS (
        UPDATE coach_requests SET review_pending=(added.revealed_at IS NULL)
        FROM added WHERE id=added.request_id
    ), prior AS (
        UPDATE {other} r SET revealed_at=$4 FROM added
        WHERE r.request_id=added.request_id AND r.revealed_at IS NULL AND added.revealed_at IS NOT NULL
        RETURNING r.*
    ), coach_count AS (
        UPDATE coach_profiles SET review_count=review_count+1,rating_sum=rating_sum+c.rating
        FROM {coach_source} c WHERE account_id=c.coach AND c.revealed_at IS NOT NULL
    ), player_count AS (
        UPDATE account_users SET player_review_count=player_review_count+1,
            player_rating_sum=player_rating_sum+p.rating
        FROM {player_source} p WHERE id=p.player AND p.revealed_at IS NOT NULL
    ) SELECT EXISTS(SELECT 1 FROM added)");
    let saved: bool = sqlx::query_scalar(&sql)
        .bind(id)
        .bind(rating)
        .bind(comment)
        .bind(now)
        .fetch_one(&mut *tx)
        .await
        .map_err(fail)?;
    if !saved {
        return Err((409, "You already reviewed this session."));
    }
    tx.commit().await.map_err(fail)?;
    Ok(json!({ "reviewed": true }))
}

// The order lock also protects against concurrent submission and account closure.
// Count only rows actually transitioned, grouping repeated recipients per batch.
pub(crate) async fn reveal_due(db: &PgPool, now: i64, limit: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "WITH due AS MATERIALIZED (
        SELECT id FROM coach_requests WHERE review_pending AND review_deadline <= $1
        ORDER BY review_deadline,id LIMIT $2 FOR UPDATE SKIP LOCKED
    ), cleared AS (
        UPDATE coach_requests r SET review_pending=false FROM due WHERE r.id=due.id RETURNING r.id
    ), coaches AS (
        UPDATE reviews r SET revealed_at=$1 FROM cleared c
        WHERE r.request_id=c.id AND r.revealed_at IS NULL RETURNING coach,rating
    ), players AS (
        UPDATE player_reviews r SET revealed_at=$1 FROM cleared c
        WHERE r.request_id=c.id AND r.revealed_at IS NULL RETURNING player,rating
    ), coach_count AS (
        UPDATE coach_profiles SET review_count=review_count+t.n,rating_sum=rating_sum+t.stars
        FROM (SELECT coach,count(*) n,sum(rating) stars FROM coaches GROUP BY coach) t
        WHERE account_id=t.coach
    ), player_count AS (
        UPDATE account_users SET player_review_count=player_review_count+t.n,
            player_rating_sum=player_rating_sum+t.stars
        FROM (SELECT player,count(*) n,sum(rating) stars FROM players GROUP BY player) t
        WHERE id=t.player
    ) SELECT count(*) FROM cleared",
    )
    .bind(now)
    .bind(limit)
    .fetch_one(db)
    .await
}

async fn mine(db: &PgPool, (me, name): (&str, &str), input: &Value, now: i64) -> Res {
    offers::expire(db, me, now).await?;
    reveal_due(db, now, 32).await.map_err(fail)?;
    // Read the independent account badge even when no coaching profile exists.
    let (verified, application, revision): (bool, Option<Value>, String) = sqlx::query_as(&format!(
        "SELECT u.verified, CASE WHEN p.account_id IS NOT NULL THEN
            (to_jsonb(p)-'account_id') || jsonb_build_object('id',p.account_id,'tag',p.username) END,
            CASE WHEN p.account_id IS NULL THEN $2 ELSE {REVISION} END
         FROM account_users u LEFT JOIN coach_profiles p ON p.account_id=u.id WHERE u.id=$1"
    ))
    .bind(me)
    .bind(NEW)
    .fetch_one(db)
    .await
    .map_err(fail)?;
    let (created, id) = if let Some(cursor) = input.get("cursor") {
        decode_cursor(cursor)?
    } else {
        (i64::MAX, String::new())
    };
    let mut requests:Vec<Value>=sqlx::query_scalar(
        "SELECT (to_jsonb(r)-'coach_id'-'player_id'-'deliveries'-'review_pending'-'review_deadline') || jsonb_build_object(
        'coach',cu.username,'player',pu.username,'coachVerified',cu.verified,'playerVerified',pu.verified,
        'incoming',r.coach_id=$1,'reviewDeadline',r.review_deadline,
        'canReview',coalesce(r.review_deadline > $2 AND
          ((r.status='completed' AND r.completed_at <= $2) OR (r.status='accepted' AND r.slot < $3))
          AND (CASE WHEN r.coach_id=$1 THEN pr.request_id ELSE cr.request_id END) IS NULL
          AND pu.username_key IS NOT NULL
          AND EXISTS (SELECT 1 FROM coach_profiles WHERE account_id=r.coach_id),false),
        'myReview',CASE WHEN r.coach_id=$1 THEN v.player ELSE v.coach END,
        'theirReview',CASE WHEN r.coach_id=$1 AND cr.revealed_at IS NOT NULL THEN v.coach
                           WHEN r.player_id=$1 AND pr.revealed_at IS NOT NULL THEN v.player END,
        'canReport',coalesce((r.status='accepted' AND r.expires IS NULL) OR r.problem_deadline >= $2,false)
                    AND sent.id IS NULL,
        'reported',sent.id IS NOT NULL AND sent.problem,
        'problem',CASE WHEN received.id IS NOT NULL THEN jsonb_build_object(
            'id',received.id,'reason',received.reason,'note',received.note,
            'response',received.response,'respondedAt',received.responded_at) END)
        || CASE WHEN r.coach_id=$1 THEN jsonb_build_object(
            'playerReviewCount',pu.player_review_count,
            'playerRating',to_char(pu.player_rating_sum::numeric/nullif(pu.player_review_count,0),'FM9.0'))
           ELSE '{}'::jsonb END
        FROM (
          (SELECT * FROM coach_requests WHERE coach_id=$1 AND (created,id)<($4,$5)
           ORDER BY created DESC,id DESC LIMIT $6)
          UNION ALL
          (SELECT * FROM coach_requests WHERE player_id=$1 AND (created,id)<($4,$5)
           ORDER BY created DESC,id DESC LIMIT $6)
        ) r JOIN account_users pu ON pu.id=r.player_id JOIN account_users cu ON cu.id=r.coach_id
        LEFT JOIN reviews cr ON cr.request_id=r.id
        LEFT JOIN player_reviews pr ON pr.request_id=r.id
        CROSS JOIN LATERAL (SELECT
          CASE WHEN cr.request_id IS NOT NULL THEN jsonb_build_object(
             'rating',cr.rating,'text',cr.text,'revealedAt',cr.revealed_at) END AS coach,
          CASE WHEN pr.request_id IS NOT NULL THEN jsonb_build_object(
             'rating',pr.rating,'text',pr.text,'revealedAt',pr.revealed_at) END AS player) v
        LEFT JOIN reports sent ON sent.request_id=r.id AND sent.reporter=$1 AND sent.status='open'
        LEFT JOIN reports received ON received.request_id=r.id AND received.target=$1
          AND received.problem AND received.status='open'
          AND received.reporter=CASE WHEN r.coach_id=$1 THEN r.player_id ELSE r.coach_id END
        ORDER BY r.created DESC,r.id DESC LIMIT $6")
        .bind(me).bind(now).bind(now-HOUR).bind(created).bind(id).bind(LIST_LIMIT+1)
        .fetch_all(db).await.map_err(fail)?;
    let next = if requests.len() > LIST_LIMIT as usize {
        requests.pop();
        requests
            .last()
            .map(|r| encode_cursor(r["created"].as_i64().unwrap(), r["id"].as_str().unwrap()))
    } else {
        None
    };
    let mut data = offers::list(db, me, input).await?;
    // A page of requests cannot show every hold or a full day or week.
    // Use the same bookable starts as the directory, only for the overview.
    if input["dashboard"] == true && application.is_some() {
        let mut conn = db.acquire().await.map_err(fail)?;
        let available = rules::availability(&mut conn, &[me], None, now).await?;
        data["nextOpen"] = json!(available.get(me).and_then(|a| a.slots.first()));
    }
    data["application"] = json!(application);
    data["accountVerified"] = json!(verified);
    data["profileOwner"] = json!(name);
    data["profileRevision"] = json!(revision);
    data["requests"] = json!(requests);
    data["next"] = json!(next);
    data["fees"] = offers::fees();
    Ok(data)
}

fn text<'a>(input: &'a Value, key: &str, max: usize, err: &'static str) -> Result<&'a str, Fail> {
    let value = input[key].as_str().map(str::trim).unwrap_or("");
    if value.contains('\0') || value.is_empty() || value.chars().count() > max {
        return Err((400, err));
    }
    Ok(value)
}

/// 0 means the session type isn't offered.
fn price(input: &Value, key: &str) -> Result<i64, Fail> {
    match input[key].as_i64() {
        Some(p) if (0..=MAX_PRICE).contains(&p) => Ok(p),
        _ => Err((
            400,
            "Prices must be 0 (not offered) or whole INR amounts from 1 to 100000.",
        )),
    }
}

/// Future minute-aligned starts within the horizon, at least an hour apart so
/// a coach's own listings never overlap.
fn slots(input: &Value, now: i64) -> Result<Vec<i64>, Fail> {
    let bad = (
        400,
        "Pick up to 900 future start times on the minute, at least an hour apart, within 90 days.",
    );
    let raw = input["slots"].as_array().ok_or(bad)?;
    let mut slots = raw
        .iter()
        .map(Value::as_i64)
        .collect::<Option<Vec<_>>>()
        .ok_or(bad)?;
    slots.sort_unstable();
    if slots.len() > MAX_SLOTS
        || slots
            .iter()
            .any(|&s| s % MINUTE != 0 || s <= now || s > now + HORIZON)
        || slots.windows(2).any(|w| w[1] - w[0] < HOUR)
    {
        return Err(bad);
    }
    Ok(slots)
}

/// Optional for older clients: "new" or a digest returned by `mine`.
fn revision(input: &Value) -> Result<Option<&str>, Fail> {
    match input.get("profileRevision") {
        None => Ok(None),
        Some(Value::String(r))
            if r == NEW
                || (r.len() == 64 && r.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))) =>
        {
            Ok(Some(r))
        }
        _ => Err((400, "Refresh your profile and try again.")),
    }
}

/// Holds the account and any profile until commit, so the revision can't change
/// before the write. The account lock also blocks a concurrent first save.
async fn lock_revision(tx: &mut sqlx::Transaction<'_, Postgres>, me: &str) -> Result<String, Fail> {
    sqlx::query(
        "SELECT 1 FROM account_users WHERE id=$1 AND suspended_at IS NULL FOR NO KEY UPDATE",
    )
    .bind(me)
    .fetch_optional(&mut **tx)
    .await
    .map_err(fail)?
    .ok_or(UNAVAILABLE)?;
    let profile: Option<(bool, String)> = sqlx::query_as(&format!(
        "SELECT status='approved',{REVISION} FROM coach_profiles WHERE account_id=$1 FOR UPDATE"
    ))
    .bind(me)
    .fetch_optional(&mut **tx)
    .await
    .map_err(fail)?;
    match profile {
        None => Ok(NEW.into()),
        Some((true, current)) => Ok(current),
        Some((false, _)) => Err(UNAVAILABLE),
    }
}

async fn apply(db: &PgPool, (me, name): (&str, &str), input: &Value, now: i64) -> Res {
    // A different tab may have replaced the session since the form opened.
    if input.get("username").is_some_and(|v| v != name) {
        return Err(crate::accounts::SIGN_IN);
    }
    let game = text(input, "game", 40, "Enter a game (up to 40 characters).")?;
    let language = text(
        input,
        "language",
        40,
        "Enter a language (up to 40 characters).",
    )?;
    let specialty = text(
        input,
        "specialty",
        60,
        "Enter a specialty (up to 60 characters).",
    )?;
    let bio = text(input, "bio", 400, "Enter a bio (up to 400 characters).")?;
    let achievement = text(
        input,
        "achievement",
        160,
        "Enter an achievement (up to 160 characters).",
    )?;
    let evidence = if input.get("evidence").is_some() {
        text(input, "evidence", 300, "Enter proof.")?
    } else {
        "-"
    };
    let slots = slots(input, now)?;
    let expected = revision(input)?;
    let mut tx = db.begin().await.map_err(fail)?;
    if let Some(expected) = expected {
        let current = lock_revision(&mut tx, me).await?;
        if current != expected {
            // A retry after a lost response already matches what is saved.
            let draft: String = sqlx::query_scalar(&format!(
                "SELECT {REVISION} FROM (SELECT $1::text AS game,$2::text AS language,
                $3::text AS specialty,$4::text AS bio,$5::text AS achievement,$6::bigint[] AS slots) d"
            ))
            .bind(game)
            .bind(language)
            .bind(specialty)
            .bind(bio)
            .bind(achievement)
            .bind(&slots)
            .fetch_one(&mut *tx)
            .await
            .map_err(fail)?;
            if current != draft {
                return Err(STALE);
            }
        }
    }
    let saved: Option<String> = sqlx::query_scalar("INSERT INTO coach_profiles
        (account_id,username,game,language,specialty,bio,achievement,evidence,solo,team,slots,status,updated)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,0,0,$9,
          -- Retention removes a hidden profile. Saving a new one must not undo the staff decision.
          CASE WHEN (SELECT action FROM staff_actions WHERE target_id=$1 AND action IN ('approve','reject')
              ORDER BY at DESC,id DESC LIMIT 1)='reject' THEN 'rejected' ELSE 'approved' END,$10
        WHERE EXISTS (SELECT 1 FROM account_users WHERE id=$1 AND suspended_at IS NULL FOR SHARE)
        ON CONFLICT (account_id) DO UPDATE SET game=excluded.game,language=excluded.language,
        specialty=excluded.specialty,bio=excluded.bio,achievement=excluded.achievement,
        slots=excluded.slots,updated=excluded.updated WHERE coach_profiles.status='approved' RETURNING status")
        .bind(me).bind(name).bind(game).bind(language).bind(specialty).bind(bio).bind(achievement).bind(evidence)
        .bind(slots).bind(now).fetch_optional(&mut *tx).await.map_err(fail)?;
    let Some(status) = saved else {
        return Err(UNAVAILABLE);
    };
    // Older clients create a first pair of single sessions with their profile.
    if input.get("solo").is_some() || input.get("team").is_some() {
        for (format, title) in [("solo", "Solo session"), ("team", "Team session")] {
            let amount = price(input, format)?;
            if amount == 0 {
                continue;
            }
            if !(50..=50000).contains(&amount) {
                return Err((400, "Choose a price from ₹50 to ₹50,000."));
            }
            sqlx::query("INSERT INTO offers(seller,kind,title,game,format,units,price,valid_days,updated)
              SELECT $1,'session',$2,coalesce((SELECT slug FROM games WHERE slug=$3 AND active),'other'),$4,1,$5,30,$6
              WHERE NOT EXISTS (SELECT 1 FROM offers WHERE seller=$1 AND format=$4 AND kind='session' AND NOT deleted)
              AND (SELECT count(*) FROM offers WHERE seller=$1 AND active)<12")
              .bind(me).bind(title).bind(game).bind(format).bind(amount).bind(now).execute(&mut *tx).await.map_err(fail)?;
        }
    }
    tx.commit().await.map_err(fail)?;
    Ok(json!({"status":status}))
}

/// Replaces an approved seller's start times and nothing else. Bookings live in
/// reserved_slots, and the listing_opened trigger (0021) alerts the waitlist.
pub(crate) async fn save_availability(
    db: &PgPool,
    me: &str,
    username: &str,
    input: &Value,
    now: i64,
) -> Res {
    // A different tab may have replaced the session since the form opened.
    if input["username"] != username {
        return Err(crate::accounts::SIGN_IN);
    }
    let expected = revision(input)?;
    let slots = slots(input, now)?;
    let mut tx = db.begin().await.map_err(fail)?;
    if let Some(expected) = expected
        && lock_revision(&mut tx, me).await? != expected
    {
        return Err(STALE);
    }
    let (saved, current): (Vec<i64>, String) = sqlx::query_as(&format!(
        "UPDATE coach_profiles SET slots=$2 WHERE account_id=$1 AND status='approved'
        AND EXISTS (SELECT 1 FROM account_users WHERE id=$1 AND suspended_at IS NULL FOR SHARE)
        RETURNING slots,{REVISION}"
    ))
    .bind(me)
    .bind(slots)
    .fetch_optional(&mut *tx)
    .await
    .map_err(fail)?
    .ok_or(UNAVAILABLE)?;
    tx.commit().await.map_err(fail)?;
    let mut data = json!({"ok":true,"slots":saved});
    if expected.is_some() {
        data["profileRevision"] = json!(current);
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000;
    const H: i64 = (NOW / HOUR + 1) * HOUR;

    #[test]
    fn cursor_round_trip_and_bounds() {
        let id = "12345678-90ab-cdef-0123-456789abcdef";
        for updated in [i64::MIN, 0, NOW, i64::MAX] {
            let cursor = json!(encode_cursor(updated, id));
            assert_eq!(decode_cursor(&cursor).unwrap(), (updated, id.to_owned()));
        }
        for bad in [
            json!(null),
            json!(42),
            json!(""),
            json!("0".repeat(47)),
            json!("0".repeat(49)),
            json!("z".repeat(48)),
            json!("é".repeat(24)),
            json!(format!("{NOW:016x}{}!", "0".repeat(31))),
        ] {
            assert_eq!(decode_cursor(&bad).unwrap_err().0, 400);
        }
    }

    #[test]
    fn page_resumes_after_last_returned_coach_even_on_ties() {
        let listing = |n| Listing {
            id: uuid::Uuid::from_u128(n).to_string(),
            tag: "coach".into(),
            verified: true,
            game: "A".into(),
            language: "B".into(),
            specialty: "C".into(),
            bio: "D".into(),
            achievement: "E".into(),
            price: 100,
            pro: false,
            offer_game: "other".into(),
            units: 1,
            review_count: 12,
            units_completed: 5,
            no_shows: 0,
            rating_sum: 55,
            updated: NOW,
        };
        let first = page(vec![listing(3), listing(2), listing(1)], 2);
        assert_eq!(first["coaches"].as_array().unwrap().len(), 2);
        assert_eq!(decode_cursor(&first["next"]).unwrap(), (NOW, listing(2).id));
        assert!(first["coaches"][0].get("updated").is_none());
        assert!(first["coaches"][0].get("evidence").is_none());
        assert!(first["coaches"][0].get("rating_sum").is_none());
        assert_eq!(first["coaches"][0]["reviewCount"], 12);
        assert_eq!(first["coaches"][0]["rating"], "4.6");
        assert!(page(vec![listing(1)], 1)["next"].is_null());
        assert_eq!(page(vec![], 24), json!({"coaches": [], "next": null}));
    }

    #[test]
    fn rating_rounds_to_one_decimal() {
        assert_eq!(average(0, 0), None);
        assert_eq!(average(5, 1).as_deref(), Some("5.0"));
        assert_eq!(average(17, 4).as_deref(), Some("4.3"));
        assert_eq!(average(13, 3).as_deref(), Some("4.3"));
        assert_eq!(average(99, 20).as_deref(), Some("5.0"));
    }

    #[test]
    fn review_window_starts_after_the_full_hour() {
        let slots = review_slots(NOW);
        assert!(!slots.contains(&NOW));
        assert!(!slots.contains(&(NOW - HOUR)));
        assert!(slots.contains(&(NOW - HOUR - 1)));
        assert_eq!(REVIEW_WINDOW, 14 * 86400);
        assert!(slots.contains(&(NOW - HOUR - REVIEW_WINDOW + 1)));
        assert!(!slots.contains(&(NOW - HOUR - REVIEW_WINDOW)));
        assert!(!slots.contains(&(NOW - HOUR - REVIEW_WINDOW - 1)));
    }

    #[test]
    fn review_requires_session_and_whole_stars_with_optional_text() {
        let input = json!({"id":"s", "rating":1});
        assert_eq!(review_input(&input), Ok(("s", 1, "")));
        let input = json!({"id":"s", "rating":5, "text":"  Great!  "});
        assert_eq!(review_input(&input), Ok(("s", 5, "Great!")));
        assert!(review_input(&json!({"id":"s","rating":3,"text":"🎮".repeat(600)})).is_ok());
        for bad in [
            json!({"rating":3}),
            json!({"id":" ", "rating":3}),
            json!({"id":"s\0", "rating":3}),
            json!({"id":"s"}),
            json!({"id":"s","rating":0}),
            json!({"id":"s","rating":6}),
            json!({"id":"s","rating":2.5}),
            json!({"id":"s","rating":"5"}),
            json!({"id":"s","rating":5,"text":false}),
            json!({"id":"s","rating":5,"text":"a\0b"}),
            json!({"id":"s","rating":5,"text":"界".repeat(601)}),
        ] {
            assert_eq!(review_input(&bad).unwrap_err().0, 400);
        }
    }

    #[test]
    fn directory_bounds() {
        let size = |input: Value| directory_query(&input, NOW, None).map(|(_, limit)| limit);
        assert_eq!(size(json!({})), Ok(20));
        assert_eq!(
            size(json!({"limit": 1, "format": "team", "budget": 0})),
            Ok(1)
        );
        assert_eq!(
            size(json!({
                "limit": 50, "game": "界".repeat(40), "language": " English ",
                "format": "solo", "budget": MAX_PRICE, "cursor": "a".repeat(48)
            })),
            Ok(50)
        );
        for bad in [
            json!({"limit": 0}),
            json!({"limit": -1}),
            json!({"limit": 51}),
            json!({"limit": 1.5}),
            json!({"limit": "24"}),
            json!({"limit": null}),
            json!({"cursor": "invalid"}),
            json!({"game": " "}),
            json!({"language": 1}),
            json!({"game": "x".repeat(41)}),
            json!({"language": "界".repeat(41)}),
            json!({"game": "a\0b"}),
            json!({"kind": "duo"}),
            json!({"kind": false}),
            json!({"budget": -1}),
            json!({"budget": 100001}),
            json!({"budget": 9.5}),
        ] {
            assert_eq!(size(bad).unwrap_err().0, 400);
        }
    }

    fn with(slots: Value) -> Value {
        json!({ "slots": slots })
    }

    #[test]
    fn accepts_minute_aligned_slots() {
        // 17:30-style half-hour starts are fine; output is sorted.
        let ok = slots(&with(json!([H + 2 * HOUR + 1800, H + 1800])), NOW).unwrap();
        assert_eq!(ok, vec![H + 1800, H + 2 * HOUR + 1800]);
        assert!(slots(&with(json!([H + HOUR, H])), NOW).is_ok());
        assert_eq!(slots(&with(json!([])), NOW), Ok(vec![]));
        assert!(slots(&with(json!([NOW + HORIZON])), NOW).is_ok());
    }

    #[test]
    fn accepts_ten_slots_a_day_across_the_horizon() {
        let mut times: Vec<i64> = (0..90)
            .flat_map(|day| (0..10).map(move |i| H + day * 86_400 + i * HOUR))
            .collect();
        assert_eq!(times.len(), MAX_SLOTS);
        let reversed: Vec<i64> = times.iter().rev().copied().collect();
        assert_eq!(slots(&with(json!(reversed)), NOW).unwrap(), times);
        // One more valid time is over the total, even though its day has room.
        times.push(H + 10 * HOUR);
        assert_eq!(slots(&with(json!(times)), NOW).unwrap_err().0, 400);
    }

    #[tokio::test]
    async fn stale_or_invalid_availability_fails_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for username in [json!(null), json!("nova"), json!("@Nova"), json!(1)] {
            let input = json!({"username":username,"slots":[H]});
            assert_eq!(
                save_availability(&db, "id", "Nova", &input, NOW).await,
                Err(crate::accounts::SIGN_IN)
            );
        }
        for times in [json!(null), json!([NOW]), json!([H, H + 1800])] {
            let input = json!({"username":"Nova","slots":times});
            let error = save_availability(&db, "id", "Nova", &input, NOW)
                .await
                .unwrap_err();
            assert_eq!(error.0, 400);
        }
    }

    #[tokio::test]
    async fn stale_profile_owner_or_malformed_revision_fails_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let mut input = json!({"game":"A","language":"B","specialty":"C","bio":"D",
            "achievement":"E","slots":[H]});
        for username in [json!(null), json!("nova"), json!("Other"), json!(1)] {
            input["username"] = username;
            assert_eq!(
                apply(&db, ("id", "Nova"), &input, NOW).await,
                Err(crate::accounts::SIGN_IN)
            );
        }
        input["username"] = json!("Nova");
        for bad in [json!(null), json!(1), json!(""), json!("A".repeat(64))] {
            input["profileRevision"] = bad;
            let error = apply(&db, ("id", "Nova"), &input, NOW).await.unwrap_err();
            assert_eq!(error.0, 400);
            let error = save_availability(&db, "id", "Nova", &input, NOW)
                .await
                .unwrap_err();
            assert_eq!(error.0, 400);
        }
        for good in ["new".to_owned(), "0a".repeat(32)] {
            assert_eq!(
                revision(&json!({"profileRevision":good})),
                Ok(Some(good.as_str()))
            );
        }
        assert_eq!(revision(&json!({})), Ok(None));
    }

    #[tokio::test]
    async fn stale_pro_applicant_fails_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let me = Some(("id", "Nova"));
        for username in [json!(null), json!("nova"), json!("Other"), json!(1)] {
            let input = json!({"username":username,"proof":"Top 500"});
            assert_eq!(
                handle(&db, "pro_apply", me, &input, NOW).await,
                Err(crate::accounts::SIGN_IN)
            );
        }
        // The exact name, or none from an older client, reaches the proof check.
        for input in [json!({"username":"Nova","proof":" "}), json!({"proof":" "})] {
            let error = handle(&db, "pro_apply", me, &input, NOW).await.unwrap_err();
            assert_eq!(error.0, 400);
        }
    }

    #[test]
    fn rejects_bad_slots() {
        for bad in [
            json!([H + 30]),
            json!([NOW - MINUTE]),
            json!([NOW + HORIZON + HOUR]),
            json!([H, H]),
            json!([H, H + 1800]),
            json!([H, H + HOUR - MINUTE]),
            json!([H as f64 + 0.5]),
            json!(["soon"]),
            json!(H),
        ] {
            assert_eq!(slots(&with(bad), NOW).unwrap_err().0, 400);
        }
    }

    #[test]
    fn price_bounds() {
        for (p, ok) in [
            (json!(0), true),
            (json!(1), true),
            (json!(100_000), true),
            (json!(100_001), false),
            (json!(-1), false),
            (json!(9.5), false),
            (json!("5"), false),
        ] {
            assert_eq!(price(&json!({ "solo": p }), "solo").is_ok(), ok);
        }
    }

    #[test]
    fn text_trims_and_bounds() {
        let input = json!({ "bio": "  hi  ", "blank": "   ", "long": "x".repeat(41) });
        assert_eq!(text(&input, "bio", 40, "e").unwrap(), "hi");
        assert!(text(&input, "blank", 40, "e").is_err());
        assert!(text(&input, "long", 40, "e").is_err());
        assert!(text(&input, "missing", 40, "e").is_err());
    }

    #[tokio::test]
    async fn auth_required_before_db() {
        // A lazy pool never connects, so this needs no database.
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for action in [
            "mine",
            "apply",
            "request",
            "respond",
            "review",
            "offer",
            "offer_pause",
            "offer_delete",
            "pro_apply",
            "unit",
            "deliveries",
            "booking_settings",
            "waitlist_join",
            "waitlist_leave",
            "notices",
            "notices_seen",
        ] {
            assert_eq!(
                handle(&db, action, None, &json!({}), NOW)
                    .await
                    .unwrap_err()
                    .0,
                401
            );
        }
        let me = Some(("p1", "player_one"));
        assert_eq!(
            handle(&db, "nope", me, &json!({}), NOW)
                .await
                .unwrap_err()
                .0,
            404
        );
        for invalid in [
            json!({"id":"s","rating":0}),
            json!({"id":"s","rating":5,"text":"x".repeat(601)}),
        ] {
            assert_eq!(
                handle(&db, "review", me, &invalid, NOW)
                    .await
                    .unwrap_err()
                    .0,
                400
            );
        }
        let own = json!({ "coachId": "p1", "kind": "solo", "slot": H });
        assert_eq!(
            handle(&db, "request", me, &own, NOW).await.unwrap_err().0,
            400
        );
    }
}
