use super::{Fail, HORIZON, HOUR, MINUTE, Res, booked, fail, text};
use crate::payments::money::{PLAYER, SELLER, fee};
use crate::payments::{self, rules};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

const DAY: i64 = 86400;
pub(super) const FOCUS: [&str; 6] = [
    "aim",
    "positioning",
    "game_sense",
    "communication",
    "mindset",
    "vod_review",
];
const STALE: Fail = (409, "This has changed. Refresh and try again.");
const PRO: Fail = (403, "Only approved pros can list match packs.");
const TIME: Fail = (409, "Choose an open time within the offer validity.");

pub(super) fn fees() -> Value {
    json!({"player":PLAYER,"seller":SELLER})
}

pub(super) fn kind(v: &Value) -> Result<&str, Fail> {
    v["kind"]
        .as_str()
        .filter(|k| {
            matches!(
                *k,
                "session" | "weekly_plan" | "monthly_plan" | "gameplay_review" | "match_pack"
            )
        })
        .ok_or((400, "Choose an offer kind."))
}
pub(super) fn format(v: &Value) -> Result<&str, Fail> {
    v["format"]
        .as_str()
        .filter(|k| matches!(*k, "solo" | "duo" | "squad" | "team"))
        .ok_or((400, "Choose a format."))
}
fn id(v: &Value) -> Result<&str, Fail> {
    text(v, "id", 36, "Choose an item.")
}
fn active(v: &Value, default: bool) -> Result<bool, Fail> {
    v.get("active").map_or(Ok(default), |a| {
        a.as_bool().ok_or((400, "Choose active or paused."))
    })
}
fn number(v: &Value, key: &str, min: i64, max: i64, error: &'static str) -> Result<i32, Fail> {
    v[key]
        .as_i64()
        .filter(|n| (min..=max).contains(n))
        .map(|n| n as i32)
        .ok_or((400, error))
}
pub(super) async fn list(db: &PgPool, me: &str, input: &Value) -> Res {
    let after = if input.get("afterOffer").is_some() {
        text(input, "afterOffer", 36, "Invalid offer cursor.")?
    } else {
        ""
    };
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(f)-'legacy_price' FROM offers f
        WHERE seller=$1 AND NOT deleted AND id>$2 ORDER BY id LIMIT 25",
    )
    .bind(me)
    .bind(after)
    .fetch_all(db)
    .await
    .map_err(fail)?;
    let next = if rows.len() > 24 {
        rows.pop();
        rows[23]["id"].clone()
    } else {
        Value::Null
    };
    Ok(json!({"offers":rows,"afterOffer":next}))
}

pub(super) async fn manage(db: &PgPool, me: &str, action: &str, v: &Value, now: i64) -> Res {
    if action == "pro_apply" {
        let proof = text(
            v,
            "proof",
            1000,
            "Add rank, achievements or proof links (up to 1000 characters).",
        )?;
        let saved = sqlx::query(
            "UPDATE coach_profiles SET proof=$2
           WHERE account_id=$1 AND status='approved' AND pro_status IN ('none','rejected')",
        )
        .bind(me)
        .bind(proof)
        .execute(db)
        .await
        .map_err(fail)?;
        if saved.rows_affected() == 0 {
            return Err((409, "Save a profile first or check your pro status."));
        }
        return Ok(json!({"status":"pending"}));
    }
    // Serialize all edits for this seller before taking the active count.
    let mut tx = db.begin().await.map_err(fail)?;
    let pro: bool = sqlx::query_scalar(
        "SELECT pro_status='approved' FROM coach_profiles
        WHERE account_id=$1 AND status='approved'
        AND EXISTS (SELECT 1 FROM account_users WHERE id=$1 AND suspended_at IS NULL FOR SHARE) FOR UPDATE",
    )
    .bind(me)
    .fetch_optional(&mut *tx)
    .await
    .map_err(fail)?
    .ok_or((403, "Save your seller profile first."))?;
    let new = action == "offer" && v.get("id").is_none();
    let key = if new {
        uuid::Uuid::new_v4().to_string()
    } else {
        id(v)?.to_owned()
    };
    let enabled = action != "offer_delete" && active(v, action == "offer")?;
    if enabled
        && sqlx::query_scalar::<_, bool>(
            "SELECT count(*)=12 FROM (SELECT 1 FROM offers WHERE seller=$1
        AND active AND id<>$2 LIMIT 12) active_offers",
        )
        .bind(me)
        .bind(&key)
        .fetch_one(&mut *tx)
        .await
        .map_err(fail)?
    {
        return Err((409, "Pause an offer first. You can have 12 active offers."));
    }
    let result = if action != "offer" {
        sqlx::query("UPDATE offers SET active=$3,deleted=$4,updated=$5,revision=revision+1
            WHERE id=$1 AND seller=$2 AND NOT deleted AND
            (NOT $3 OR ((kind<>'match_pack' OR $6) AND EXISTS(SELECT 1 FROM games WHERE slug=game AND active)))")
            .bind(&key).bind(me).bind(enabled).bind(action=="offer_delete").bind(now).bind(pro).execute(&mut *tx).await
    } else {
        let k = kind(v)?;
        if k == "match_pack" && !pro {
            return Err(PRO);
        }
        let title = text(v, "title", 60, "Enter a title of 3 to 60 characters.")?;
        if title.chars().count() < 3 {
            return Err((400, "Use at least 3 characters."));
        }
        let game = text(v, "game", 40, "Choose a game.")?;
        let format = format(v)?;
        let units = number(v, "units", 1, 20, "Choose 1 to 20 units.")?;
        let price = number(
            v,
            "price",
            50,
            50000,
            "Set a whole price from ₹50 to ₹50,000.",
        )?;
        let days = if v.get("valid_days").is_some() {
            number(v, "valid_days", 7, 90, "Set validity from 7 to 90 days.")?
        } else if k == "monthly_plan" {
            42
        } else {
            30
        };
        let turnaround = if k == "gameplay_review" {
            Some(number(
                v,
                "turnaround_days",
                1,
                14,
                "Allow 1 to 14 days for feedback.",
            )?)
        } else if !v["turnaround_days"].is_null() {
            return Err((400, "Turnaround applies only to gameplay reviews."));
        } else {
            None
        };
        let description = match v.get("description") {
            None => "",
            Some(Value::String(s)) if !s.contains('\0') && s.chars().count() <= 400 => s.trim(),
            _ => return Err((400, "Use up to 400 characters.")),
        };
        let mut focus = vec![];
        if let Some(tags) = v.get("focus") {
            let bad = (400, "Choose distinct focus tags.");
            for tag in tags.as_array().ok_or(bad)? {
                let t = tag
                    .as_str()
                    .filter(|t| FOCUS.contains(t) && !focus.contains(t))
                    .ok_or(bad)?;
                focus.push(t);
            }
        }
        sqlx::query(
            "INSERT INTO offers(id,seller,kind,title,game,format,units,price,valid_days,
            turnaround_days,description,focus,active,updated)
            SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
            WHERE EXISTS(SELECT 1 FROM games WHERE slug=$5 AND active)
              AND ($15 OR EXISTS(SELECT 1 FROM offers WHERE id=$1 AND seller=$2 AND NOT deleted))
            ON CONFLICT(id) DO UPDATE SET kind=$3,title=$4,game=$5,format=$6,units=$7,price=$8,
            valid_days=$9,turnaround_days=$10,description=$11,focus=$12,active=$13,updated=$14,
            revision=offers.revision+1 WHERE offers.seller=$2 AND NOT offers.deleted",
        )
        .bind(&key)
        .bind(me)
        .bind(k)
        .bind(title)
        .bind(game)
        .bind(format)
        .bind(units)
        .bind(i64::from(price))
        .bind(days)
        .bind(turnaround)
        .bind(description)
        .bind(focus)
        .bind(enabled)
        .bind(now)
        .bind(new)
        .execute(&mut *tx)
        .await
    };
    if result.map_err(fail)?.rows_affected() == 0 {
        return Err((400, "Check the offer, game and pro status."));
    }
    sqlx::query("UPDATE coach_profiles SET updated=$2 WHERE account_id=$1")
        .bind(me)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    tx.commit().await.map_err(fail)?;
    Ok(json!({"id":key,"active":enabled}))
}

async fn reserve(
    db: &mut PgConnection,
    coach: &str,
    player: &str,
    id: &str,
    slot: i64,
) -> Result<(), Fail> {
    sqlx::query(
        "INSERT INTO reserved_slots(account_id,request_id,slot) VALUES ($1,$3,$4),($2,$3,$4)",
    )
    .bind(coach)
    .bind(player)
    .bind(id)
    .bind(slot)
    .execute(db)
    .await
    .map_err(booked)?;
    Ok(())
}

#[derive(sqlx::FromRow)]
struct Quote {
    id: String,
    kind: String,
    format: String,
    game: String,
    title: String,
    price: i64,
    units: i32,
    valid_days: i32,
    turnaround_days: Option<i32>,
    slots: Vec<i64>,
    revision: i32,
}
pub(super) async fn request(db: &PgPool, me: &str, v: &Value, now: i64) -> Res {
    let coach = text(v, "coachId", 36, "Choose a seller.")?;
    if coach == me {
        return Err((400, "You can't book your own offer."));
    }
    if crate::payments::payments_mode() != crate::payments::Mode::Off {
        if !crate::payments::payable(db, coach).await? {
            return Err(crate::payments::NO_PAYOUT);
        }
        return Err((409, "Use checkout to book this offer."));
    }
    let offer = if v.get("offerId").is_some() {
        Some(text(v, "offerId", 36, "Choose an offer.")?)
    } else {
        None
    };
    let legacy = v["kind"].as_str().filter(|k| matches!(*k, "solo" | "team"));
    if offer.is_none() && legacy.is_none() {
        return Err((400, "Choose an offer."));
    }
    // Reclaim stale holds before checking either the buyer cap or this seller's times.
    expire_free(db, Some(me), Some(coach), now).await?;
    let mut tx = db.begin().await.map_err(fail)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('booking'),hashtext($1))")
        .bind(me)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    if sqlx::query_scalar::<_, bool>(
        "SELECT count(*)=5 FROM (SELECT 1 FROM coach_requests
        WHERE player_id=$1 AND (status='pending' OR (status='accepted' AND created>$2)) LIMIT 5) open",
    )
    .bind(me)
    .bind(now - DAY)
    .fetch_one(&mut *tx)
    .await
    .map_err(fail)?
    {
        return Err((409, "You can make 5 bookings a day. Try again tomorrow."));
    }
    // Lock in a stable order before the offer. Suspension must either see
    // and cancel this booking or finish before we check eligibility.
    if sqlx::query(
        "SELECT id FROM account_users WHERE id IN ($1,$2)
        AND suspended_at IS NULL ORDER BY id LIMIT 2 FOR SHARE",
    )
    .bind(coach)
    .bind(me)
    .fetch_all(&mut *tx)
    .await
    .map_err(booked)?
    .len()
        != 2
    {
        return Err((404, "This offer isn't available."));
    }
    let f: Quote = sqlx::query_as(
        "SELECT f.*,p.slots FROM coach_profiles p JOIN offers f ON f.seller=p.account_id
        JOIN games g ON g.slug=f.game AND g.active WHERE p.account_id=$1 AND p.status='approved'
        AND f.active AND (f.kind<>'match_pack' OR p.pro_status='approved')
        AND (f.id=$2 OR ($2 IS NULL AND f.kind='session' AND f.units=1 AND f.format=$3))
        ORDER BY f.price,f.id LIMIT 1 FOR UPDATE OF p FOR SHARE OF f",
    )
    .bind(coach)
    .bind(offer)
    .bind(legacy)
    .fetch_optional(&mut *tx)
    .await
    .map_err(booked)?
    .ok_or((404, "This offer isn't available."))?;
    if v.get("revision").is_some_and(|n| n != f.revision) {
        return Err(STALE);
    }
    let slot = if f.kind == "gameplay_review" {
        None
    } else {
        Some(
            v["slot"]
                .as_i64()
                .filter(|s| {
                    *s > now && *s < now + i64::from(f.valid_days) * DAY && f.slots.contains(s)
                })
                .ok_or(TIME)?,
        )
    };
    let key = uuid::Uuid::new_v4().to_string();
    let saved = sqlx::query(
        "INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created,
        offer_id,offer_kind,title,units_total,valid_days,turnaround_days,player_fee,seller_fee,game,expires)
        SELECT $1,$2,$3,$4,$5,$6,'accepted',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
        WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=$3)
          AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$3 AND blocked=$2)",
    )
    .bind(&key)
    .bind(coach)
    .bind(me)
    .bind(slot)
    .bind(f.format)
    .bind(f.price)
    .bind(now)
    .bind(f.id)
    .bind(f.kind)
    .bind(f.title)
    .bind(f.units)
    .bind(f.valid_days)
    .bind(f.turnaround_days)
    .bind(fee(f.price, PLAYER))
    .bind(fee(f.price, SELLER))
    .bind(f.game)
    .bind(now + DAY * i64::from(f.valid_days))
    .execute(&mut *tx)
    .await
    .map_err(booked)?;
    if saved.rows_affected() == 0 {
        return Err((409, "This session isn't available."));
    }
    rules::check(&mut tx, coach, slot, now).await?;
    if let Some(s) = slot {
        reserve(&mut tx, coach, me, &key, s).await?;
    }
    tx.commit().await.map_err(booked)?;
    Ok(json!({"id":key,"status":"accepted"}))
}

// Never follow a link. Rebuild from the provider and a single safe identifier.
fn recording(url: &str) -> Option<String> {
    if !url.is_ascii()
        || url.len() > 512
        || url.contains(['\\', '#'])
        || url.bytes().any(|b| b <= 32)
    {
        return None;
    }
    let (scheme, rest) = url.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let (host, path) = rest.split_once('/')?;
    let host = host.to_ascii_lowercase();
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    let parts: Vec<_> = path.strip_suffix('/').unwrap_or(path).split('/').collect();
    let safe = |s: &str| {
        (1..=128).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    };
    let (prefix, key) = match (host.as_str(), parts.as_slice()) {
        ("youtube.com" | "www.youtube.com" | "m.youtube.com", ["watch"]) => {
            let mut ids = query.split('&').filter_map(|v| v.strip_prefix("v="));
            let key = ids.next()?;
            if ids.next().is_some() {
                return None;
            }
            ("www.youtube.com/watch?v=", key)
        }
        ("youtu.be", [key])
        | ("youtube.com" | "www.youtube.com" | "m.youtube.com", ["shorts", key]) => {
            ("www.youtube.com/watch?v=", *key)
        }
        ("twitch.tv" | "www.twitch.tv", ["videos", key])
            if key.bytes().all(|b| b.is_ascii_digit()) =>
        {
            ("www.twitch.tv/videos/", *key)
        }
        ("clips.twitch.tv", [key]) => ("clips.twitch.tv/", *key),
        ("twitch.tv" | "www.twitch.tv", [name, "clip", key]) if safe(name) => {
            ("clips.twitch.tv/", *key)
        }
        ("drive.google.com", ["file", "d", key] | ["file", "d", key, "view" | "preview"]) => {
            ("drive.google.com/file/d/", *key)
        }
        _ => return None,
    };
    safe(key).then(|| {
        format!(
            "https://{prefix}{key}{}",
            if host == "drive.google.com" {
                "/view"
            } else {
                ""
            }
        )
    })
}

// Free requests end at the start time or after a day, whichever comes first.
// Lock before releasing both holds so a concurrent acceptance cannot lose its slot.
// Release before changing status so booking_changed sees the opening on the waitlist.
async fn expire_free(
    db: &PgPool,
    player: Option<&str>,
    coach: Option<&str>,
    now: i64,
) -> Result<(), Fail> {
    let mut tx = db.begin().await.map_err(fail)?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM coach_requests WHERE status='pending' AND NOT paid_request
         AND (created<=$1 OR slot<=$2)
         AND ($3::text IS NULL OR player_id=$3 OR coach_id=$4)
         ORDER BY created,id LIMIT 200 FOR UPDATE SKIP LOCKED",
    )
    .bind(now - DAY)
    .bind(now)
    .bind(player)
    .bind(coach)
    .fetch_all(&mut *tx)
    .await
    .map_err(fail)?;
    if !ids.is_empty() {
        sqlx::query("DELETE FROM reserved_slots WHERE request_id=ANY($1)")
            .bind(&ids)
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
        sqlx::query(
            "UPDATE coach_requests SET status='expired',revision=revision+1 WHERE id=ANY($1)",
        )
        .bind(&ids)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    }
    tx.commit().await.map_err(fail)
}

pub(crate) fn start_expiry_worker() {
    let Some(db) = crate::market::pool() else {
        return;
    };
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            let Ok(time) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            else {
                continue;
            };
            if expire_free(db, None, None, time.as_secs() as i64)
                .await
                .is_err()
            {
                eprintln!("Free booking expiry failed");
            }
        }
    });
}

pub(super) async fn expire(db: &PgPool, me: &str, now: i64) -> Result<(), Fail> {
    expire_free(db, Some(me), Some(me), now).await?;
    payments::expire_requests(db, Some(me), now).await?;
    sqlx::query("UPDATE coach_requests SET status='expired' WHERE id IN
        (SELECT id FROM coach_requests WHERE (coach_id=$1 OR player_id=$1)
         AND status='accepted' AND expires<=$2 ORDER BY expires,id LIMIT 200 FOR UPDATE SKIP LOCKED)")
        .bind(me).bind(now).execute(db).await.map_err(fail)?;
    Ok(())
}

pub(super) async fn deliveries(db: &PgPool, me: &str, v: &Value) -> Res {
    sqlx::query_scalar(
        "SELECT deliveries FROM coach_requests WHERE id=$1 AND (player_id=$2 OR coach_id=$2)",
    )
    .bind(id(v)?)
    .bind(me)
    .fetch_optional(db)
    .await
    .map_err(fail)?
    .ok_or((404, "Order not found."))
}

#[derive(sqlx::FromRow, Default)]
struct Order {
    coach_id: String,
    player_id: String,
    created: i64,
    paid_request: bool,
    #[sqlx(skip)]
    paid: bool,
    status: String,
    offer_kind: Option<String>,
    slot: Option<i64>,
    valid_days: i32,
    expires: Option<i64>,
    units_total: i32,
    units_done: i32,
    revision: i32,
    proposal: Option<i64>,
    proposed_by_seller: Option<bool>,
    player_done: bool,
    seller_done: bool,
    turnaround_days: Option<i32>,
    recording: Option<String>,
    due: Option<i64>,
    feedback: Option<String>,
}

impl Order {
    fn review(
        &mut self,
        op: &str,
        seller: bool,
        v: &Value,
        now: i64,
    ) -> Result<Option<Value>, Fail> {
        match op {
            "submit" if !seller && self.recording.is_none() => {
                self.recording = Some(
                    v["recording"]
                        .as_str()
                        .and_then(|s| recording(s.trim()))
                        .ok_or((
                            400,
                            "Use an HTTPS YouTube, Twitch or Google Drive file link.",
                        ))?,
                );
                self.due = Some(now + DAY * i64::from(self.turnaround_days.ok_or(STALE)?));
            }
            "deliver"
                if seller && self.feedback.is_none() && self.due.is_some_and(|d| now <= d) =>
            {
                self.feedback = Some(
                    text(
                        v,
                        "feedback",
                        4000,
                        "Write 1 to 4000 characters of feedback.",
                    )?
                    .to_owned(),
                );
                // Settlement still counts this delivery if an account closure erases the text.
                self.seller_done = true;
            }
            "confirm" if !seller && self.feedback.is_some() => {
                self.units_done += 1;
                self.seller_done = false;
                return Ok(Some(
                    json!({"recording":self.recording.take(),"feedback":self.feedback.take(),"due":self.due.take()}),
                ));
            }
            "cancel" if !seller && self.feedback.is_none() && self.due.is_some_and(|d| d < now) => {
                self.recording = None;
                self.due = None;
                if self.units_total - self.units_done == 1 {
                    self.status = "cancelled".into();
                }
            }
            _ => return Err(STALE),
        }
        Ok(None)
    }

    fn schedule(&mut self, op: &str, seller: bool, v: &Value, now: i64) -> Result<(), Fail> {
        // Keep the original time and confirmations until the other participant agrees.
        let replaceable =
            !self.paid && !self.paid_request && self.slot.is_some_and(|s| s <= now - HOUR);
        let can_schedule = self.slot.is_none() || replaceable;
        let valid = |s: &i64| {
            *s % MINUTE == 0 && *s > now && *s <= now + HORIZON && Some(*s) < self.expires
        };
        match op {
            "propose" if can_schedule && self.proposal.is_none_or(|s| s <= now) => {
                self.proposal = Some(v["slot"].as_i64().filter(valid).ok_or(TIME)?);
                self.proposed_by_seller = Some(seller);
            }
            "accept" if can_schedule && self.proposed_by_seller == Some(!seller) => {
                self.slot = Some(self.proposal.take().filter(valid).ok_or(TIME)?);
                self.proposed_by_seller = None;
                self.player_done = false;
                self.seller_done = false;
            }
            "dismiss" if self.proposal.is_some() => {
                self.proposal = None;
                self.proposed_by_seller = None;
            }
            "cancel" if self.slot.is_some_and(|s| s >= now + DAY) => {
                self.slot = None;
            }
            "done" if self.slot.is_some_and(|s| s <= now) => {
                if seller {
                    self.seller_done = true
                } else {
                    self.player_done = true
                }
                if self.seller_done && self.player_done {
                    self.proposal = None;
                    self.proposed_by_seller = None;
                    self.units_done += 1;
                    if self.units_done < self.units_total {
                        self.slot = None;
                        self.player_done = false;
                        self.seller_done = false;
                    }
                }
            }
            _ => return Err(STALE),
        }
        Ok(())
    }
}

pub(super) async fn advance(db: &PgPool, me: &str, action: &str, v: &Value, now: i64) -> Res {
    let id = id(v)?;
    let mut tx = db.begin().await.map_err(fail)?;
    // Alerts go to the other side only (migration 0025).
    sqlx::query("SELECT set_config('aegis.actor',$1,true)")
        .bind(me)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    // Lock the profile first so capacity counts are serialized. Take the
    // payment lock before its request, as in webhook processing.
    sqlx::query(
        "SELECT account_id FROM coach_profiles WHERE account_id=(
        SELECT coach_id FROM coach_requests WHERE id=$1 AND $2 IN (coach_id,player_id)) FOR UPDATE",
    )
    .bind(id)
    .bind(me)
    .execute(&mut *tx)
    .await
    .map_err(booked)?;
    let charge: Option<(String, String, String)> = sqlx::query_as(
        "SELECT id,status,checkout_env
        FROM payments WHERE request_id=$1 AND checkout_env IS NOT NULL AND $2 IN (coach,player)
        FOR UPDATE",
    )
    .bind(id)
    .bind(me)
    .fetch_optional(&mut *tx)
    .await
    .map_err(booked)?;
    let mut r: Order = sqlx::query_as("SELECT * FROM coach_requests WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(booked)?
        .ok_or((404, "Order not found."))?;
    let seller = r.coach_id == me;
    if !seller && r.player_id != me {
        return Err((403, "Only order participants can do this."));
    }
    if charge
        .as_ref()
        .is_some_and(|(_, _, env)| env != payments::mode())
    {
        return Err((409, "This payment belongs to a different environment."));
    }
    if v.get("revision").is_some_and(|n| n != r.revision) {
        return Err(STALE);
    }
    if action == "unit" && charge.as_ref().is_some_and(|(_, s, _)| s == "authorised") {
        return Err((409, "Payment is still being confirmed."));
    }
    let old_slot = r.slot;
    let previous_units = r.units_done;
    let mut delivery = None;
    let mut release = false;
    let mut rejection = None;
    let mut capture = None;
    let mut settlement = None;
    if action == "respond" {
        let mut status = v["status"].as_str().ok_or(STALE)?;
        if seller != (status != "cancelled") {
            return Err((403, "Only the seller can answer this request."));
        }
        const GONE: Fail = (409, "This time is no longer free.");
        if r.status != "pending" {
            return Err(
                if r.paid_request && r.status == "declined" && status == "accepted" {
                    GONE
                } else {
                    STALE
                },
            );
        }
        if r.created <= now - DAY || (!r.paid_request && r.slot.is_some_and(|s| s <= now)) {
            status = "expired";
            rejection = Some((409, "This request has expired."));
        } else if status == "accepted" && !r.paid_request {
            // The saved quote stands even if its offer or open times were edited.
            // Read accounts without locking them: suspension locks the account
            // before its requests, so waiting here could deadlock.
            let eligible: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM coach_requests r
                JOIN coach_profiles p ON p.account_id=r.coach_id
                JOIN account_users c ON c.id=r.coach_id
                JOIN account_users b ON b.id=r.player_id
                WHERE r.id=$1 AND p.status='approved'
                AND c.suspended_at IS NULL AND b.suspended_at IS NULL
                AND (r.offer_kind IS DISTINCT FROM 'match_pack' OR p.pro_status='approved')
                AND (r.slot IS NULL OR (SELECT count(*) FROM reserved_slots h
                    WHERE h.request_id=r.id AND h.slot=r.slot
                    AND h.account_id IN (r.coach_id,r.player_id))=2)
                AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=r.player_id AND blocked=r.coach_id)
                AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=r.coach_id AND blocked=r.player_id))",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(fail)?;
            if !eligible {
                status = "cancelled";
                rejection = Some((409, "This request is no longer available."));
            }
        }
        match status {
            "expired" if rejection.is_some() => release = true,
            "accepted" => {
                let mut available = r.slot.is_none_or(|s| s > now);
                if !available && !r.paid_request {
                    return Err(TIME);
                }
                match rules::check_accepting(&mut tx, &r.coach_id, r.slot, now, id).await {
                    Err((409, _)) if r.paid_request => available = false,
                    result => result?,
                }
                if r.paid_request {
                    let (payment, state, env) = charge.ok_or(STALE)?;
                    if state != "authorised" || env != payments::mode() {
                        return Err(STALE);
                    }
                    // A saved request keeps its quote and mode, but a removed
                    // time or a disabled payout destination cannot be accepted.
                    // Both people must still hold the hour claimed at payment.
                    if available {
                        available=sqlx::query_scalar("SELECT EXISTS(
                            SELECT 1 FROM coach_profiles p JOIN payout_accounts a ON a.account_id=p.account_id
                            JOIN payments c ON c.coach=p.account_id AND c.destination=a.provider_account AND c.checkout_env=a.checkout_env
                            WHERE c.id=$1 AND p.status='approved' AND a.kyc='active'
                            AND (c.slot IS NULL OR (c.slot=ANY(p.slots) AND
                                (SELECT count(*) FROM reserved_slots h WHERE h.request_id=c.request_id
                                 AND h.slot=c.slot AND h.account_id IN (c.coach,c.player))=2))
                            AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=c.player AND blocked=c.coach)
                            AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=c.coach AND blocked=c.player)
                            FOR SHARE OF a)")
                            .bind(&payment).fetch_one(&mut *tx).await.map_err(fail)?;
                    }
                    if available {
                        sqlx::query("UPDATE payments SET retry_at=$2 WHERE id=$1")
                            .bind(&payment)
                            .bind(now)
                            .execute(&mut *tx)
                            .await
                            .map_err(fail)?;
                        capture = Some(payment);
                    } else {
                        status = "declined";
                        rejection = Some(GONE);
                        release = true;
                    }
                }
                if available && r.offer_kind.is_some() {
                    r.expires = Some(now + DAY * i64::from(r.valid_days));
                }
            }
            "declined" | "cancelled" => release = true,
            _ => return Err((400, "Choose a booking response.")),
        }
        r.status = status.into();
    } else {
        if r.status != "accepted" || r.offer_kind.is_none() {
            return Err(STALE);
        }
        let op = v["op"].as_str().ok_or(STALE)?;
        if r.expires.is_none_or(|e| e <= now) {
            sqlx::query("UPDATE coach_requests SET status='expired' WHERE id=$1")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(fail)?;
            tx.commit().await.map_err(fail)?;
            return Err((409, "This order has expired."));
        }
        if op == "cancel"
            && let Some((payment, state, env)) = &charge
        {
            if state != "captured" || env != payments::mode() {
                return Err(STALE);
            }
            payments::refunds::cancel(&mut tx, payment, seller, v, now).await?;
            settlement = Some(payment.clone());
            r.status = "cancelled".into();
            r.proposal = None;
            r.proposed_by_seller = None;
            release = true;
        } else if r.offer_kind.as_deref() == Some("gameplay_review") {
            delivery = r.review(op, seller, v, now)?;
        } else {
            r.paid = charge.is_some();
            r.schedule(op, seller, v, now)?;
            if op == "accept" {
                rules::check_accepting(&mut tx, &r.coach_id, r.slot, now, id).await?;
                reserve(&mut tx, &r.coach_id, &r.player_id, id, r.slot.ok_or(TIME)?).await?;
            }
            release = matches!(op, "cancel" | "accept");
        }
        if r.units_done == r.units_total {
            r.status = "completed".into();
            if r.units_total > 1 && charge.is_some() {
                // A timed pack settles when its report window closes, not after expiry.
                // Packs scheduled after purchase settle at once (migration 0033).
                sqlx::query(
                    "UPDATE payments SET settle_at=$2
                    WHERE request_id=$1 AND slot IS NOT NULL AND settle_at>$2",
                )
                .bind(id)
                .bind(now + 3 * DAY)
                .execute(&mut *tx)
                .await
                .map_err(fail)?;
            }
        }
    }
    if release && let Some(slot) = old_slot {
        sqlx::query("DELETE FROM reserved_slots WHERE request_id=$1 AND slot=$2")
            .bind(id)
            .bind(slot)
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
    }
    sqlx::query("WITH advanced AS (UPDATE coach_requests SET status=$2,slot=$3,expires=$4,units_done=$5,proposal=$6,
        proposed_by_seller=$7,player_done=$8,seller_done=$9,recording=$10,due=$11,feedback=$12,
        completed_at=$13,revision=revision+1,
        deliveries=CASE WHEN $14::jsonb IS NULL THEN deliveries ELSE deliveries||jsonb_build_array($14::jsonb) END
        WHERE id=$1 RETURNING coach_id, units_done)
        UPDATE coach_profiles p SET units_completed=p.units_completed+(a.units_done-$15)
        FROM advanced a WHERE p.account_id=a.coach_id AND a.units_done>$15")
        .bind(id).bind(&r.status).bind(r.slot).bind(r.expires).bind(r.units_done).bind(r.proposal)
        .bind(r.proposed_by_seller).bind(r.player_done).bind(r.seller_done).bind(r.recording).bind(r.due).bind(r.feedback)
        .bind((r.status=="completed").then_some(now)).bind(delivery).bind(previous_units)
        .execute(&mut *tx).await.map_err(booked)?;
    tx.commit().await.map_err(booked)?;
    if let Some(payment) = settlement {
        payments::refunds::drain(db, &payment).await?;
    }
    if let Some(payment) = capture {
        payments::capture(db, &payment).await?;
    }
    if r.paid_request {
        payments::drain_voids(db).await?;
    }
    if let Some(error) = rejection {
        return Err(error);
    }
    Ok(json!({"status":r.status,"units_done":r.units_done}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canonical_recordings() {
        for link in [
            "https://youtu.be/abc_1?si=test",
            "https://www.youtube.com/watch?v=abc_1&t=2",
            "https://youtube.com/shorts/abc_1",
        ] {
            assert_eq!(
                recording(link).as_deref(),
                Some("https://www.youtube.com/watch?v=abc_1")
            );
        }
        for link in [
            "https://www.twitch.tv/videos/123",
            "https://clips.twitch.tv/Blue",
            "https://drive.google.com/file/d/a-b/view",
        ] {
            assert_eq!(recording(link).as_deref(), Some(link));
        }
        for link in [
            "https://youtube.com.evil/watch?v=abc",
            "http://youtu.be/x",
            "https://evil@youtu.be/x",
            "https://youtu.be/x/y",
            "https://drive.google.com/open?id=2",
            "https://twitch.tv/videos/nope",
            "https://youtu.be/%2e",
            "https://youtu.be/..",
        ] {
            assert_eq!(recording(link), None);
        }
    }
    #[test]
    fn next_time_needs_a_second_person_and_both_confirmations() {
        let mut r = Order {
            units_total: 2,
            expires: Some(10 * DAY),
            ..Order::default()
        };
        let proposal = json!({"slot":2*DAY});
        assert_eq!(
            r.schedule("propose", false, &json!({"slot":10*DAY}), 0),
            Err(TIME)
        );
        r.schedule("propose", false, &proposal, 0).unwrap();
        assert_eq!(r.schedule("propose", true, &proposal, 0), Err(STALE));
        assert_eq!(r.schedule("accept", false, &proposal, 0), Err(STALE));
        r.schedule("accept", true, &proposal, 0).unwrap();
        assert_eq!(r.schedule("done", true, &proposal, DAY), Err(STALE));
        assert_eq!(r.schedule("cancel", false, &proposal, DAY + 1), Err(STALE));
        for _ in 0..2 {
            r.schedule("done", false, &proposal, 2 * DAY).unwrap();
        }
        assert_eq!(r.units_done, 0);
        r.schedule("done", true, &proposal, 2 * DAY).unwrap();
        assert_eq!(
            (r.units_done, r.slot, r.player_done, r.seller_done),
            (1, None, false, false)
        );
    }

    #[test]
    fn missed_hours_require_agreement_and_never_credit_a_unit() {
        let mut order = Order {
            slot: Some(DAY),
            units_total: 5,
            units_done: 2,
            expires: Some(10 * DAY),
            player_done: true,
            ..Order::default()
        };
        let next = json!({"slot": 3*DAY});
        let end = DAY + HOUR;
        assert_eq!(order.schedule("propose", true, &next, end - 1), Err(STALE));
        order.paid = true;
        assert_eq!(order.schedule("propose", true, &next, end), Err(STALE));
        order.paid = false;
        order.schedule("propose", true, &next, end).unwrap();
        assert_eq!(order.schedule("accept", true, &next, end), Err(STALE));
        assert_eq!(order.slot, Some(DAY));
        assert!(order.player_done);
        order.schedule("accept", false, &next, end).unwrap();
        assert_eq!((order.units_done, order.slot), (2, Some(3 * DAY)));
        assert!(!order.player_done && !order.seller_done);
        order
            .schedule("propose", true, &json!({"slot":5*DAY}), 4 * DAY)
            .unwrap();
        order.schedule("done", true, &next, 4 * DAY).unwrap();
        order.schedule("done", false, &next, 4 * DAY).unwrap();
        assert_eq!(
            (order.units_done, order.proposal, order.proposed_by_seller),
            (3, None, None)
        );
        assert_eq!(order.schedule("accept", false, &next, 4 * DAY), Err(STALE));
    }

    #[test]
    fn cancel_at_exactly_one_day_preserves_the_unit() {
        let mut r = Order {
            slot: Some(DAY),
            units_total: 1,
            ..Order::default()
        };
        r.schedule("cancel", true, &Value::Null, 0).unwrap();
        assert_eq!((r.slot, r.units_done), (None, 0));
    }

    #[test]
    fn feedback_deadline_and_receipt_are_per_recording() {
        let mut r = Order {
            turnaround_days: Some(2),
            units_total: 2,
            ..Order::default()
        };
        let v = json!({"recording":"https://youtu.be/example","feedback":"Nice aim"});
        assert!(r.review("submit", true, &v, 0).is_err());
        r.review("submit", false, &v, 0).unwrap();
        assert_eq!(r.due, Some(2 * DAY));
        assert!(r.review("confirm", false, &v, DAY).is_err());
        assert!(r.review("deliver", false, &v, DAY).is_err());
        assert!(!r.seller_done);
        r.review("deliver", true, &v, 2 * DAY).unwrap();
        assert!(r.seller_done);
        assert!(r.review("cancel", false, &v, 3 * DAY).is_err());
        let delivered = r.review("confirm", false, &v, 3 * DAY).unwrap().unwrap();
        assert_eq!(delivered["feedback"], "Nice aim");
        assert!(!r.seller_done);
        assert_eq!((r.units_done, r.due), (1, None));
        assert!(r.review("confirm", false, &v, 3 * DAY).is_err());
        r.review("submit", false, &v, 3 * DAY).unwrap();
        assert!(r.review("deliver", true, &v, 6 * DAY).is_err());
        r.review("cancel", false, &v, 6 * DAY).unwrap();
        assert_eq!(r.status, "cancelled");
    }

    #[test]
    fn round_each_fee() {
        assert_eq!((fee(50, PLAYER), fee(50, SELLER)), (3, 8));
        assert_eq!((fee(49999, PLAYER), fee(49999, SELLER)), (2500, 7500));
    }
}
