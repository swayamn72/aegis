use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, QueryBuilder};

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;

const MINUTE: i64 = 60;
const HOUR: i64 = 3600;
const REVIEW_WINDOW: i64 = 30 * 86_400;
const HORIZON: i64 = 90 * 86_400;
const MAX_PRICE: i64 = 100_000;
const MAX_SLOTS: usize = 12;
const LIST_LIMIT: i64 = 200;
const PAGE_SIZE: i64 = 24;
const MAX_PAGE: i64 = 50;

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
        "detail" => detail(db, input, actor.map(|a| a.0)).await,
        "mine" => mine(db, auth()?, now).await,
        "apply" => apply(db, auth()?, input, now).await,
        "request" => request(db, auth()?, input, now).await,
        "respond" => respond(db, auth()?, input, now).await,
        "review" => leave_review(db, auth()?, input, now).await,
        _ => Err((404, "Unknown action.")),
    }
}

/// Local admin CLI only: moves a pending application to approved or rejected.
pub async fn review(db: &PgPool, tag: &str, approve: bool) -> Res {
    let status = if approve { "approved" } else { "rejected" };
    let mut tx = db.begin().await.map_err(fail)?;
    let changed = sqlx::query(
        "UPDATE coach_profiles SET status = $1 WHERE username = $2 AND status = 'pending'",
    )
    .bind(status)
    .bind(tag)
    .execute(&mut *tx)
    .await
    .map_err(fail)?
    .rows_affected();
    match changed {
        0 => Err((404, "No pending application for that tag.")),
        1 => {
            tx.commit().await.map_err(fail)?;
            Ok(json!({ "status": status }))
        }
        // Dropping the transaction rolls back.
        _ => Err((409, "More than one application uses that tag.")),
    }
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
    solo: i64,
    team: i64,
    slots: Vec<i64>,
    #[serde(rename = "reviewCount")]
    review_count: i64,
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
    // Aggregate once per candidate. An empty set of bookable hours yields NULL.
    let mut q = QueryBuilder::new(
        "SELECT p.account_id AS id, p.username AS tag, u.verified, p.game, p.language,
                p.specialty, p.bio, p.achievement, p.solo, p.team, a.slots, p.updated,
                p.review_count, p.rating_sum
         FROM coach_profiles p JOIN account_users u ON u.id = p.account_id
         CROSS JOIN LATERAL (
             SELECT array_agg(s ORDER BY s) AS slots FROM unnest(p.slots) AS s
             WHERE s > ",
    );
    q.push_bind(now)
        .push(
            " AND NOT EXISTS (
                 SELECT 1 FROM reserved_slots r WHERE r.account_id = p.account_id
                 AND r.during && int8range(s, s + ",
        )
        .push_bind(HOUR)
        .push(
            "))
         ) a WHERE p.status = 'approved' AND a.slots IS NOT NULL",
        );
    if let Some(me) = viewer {
        q.push(" AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = ")
            .push_bind(me)
            .push(
                " AND blocked = p.account_id)
                    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocked = ",
            )
            .push_bind(me)
            .push(" AND blocker = p.account_id)");
    }
    // Keep equality and seek predicates usable even with generic prepared plans.
    for (key, clause) in [
        ("game", " AND p.game = "),
        ("language", " AND p.language = "),
    ] {
        if input.get(key).is_some() {
            let err = "Enter a game or language of 1–40 characters.";
            let value = text(input, key, 40, err)?;
            if value.contains('\0') {
                return Err((400, err));
            }
            q.push(clause).push_bind(value);
        }
    }
    if input.get("kind").is_some() || input.get("budget").is_some() {
        let cost = match input.get("kind").map(Value::as_str) {
            None => "LEAST(NULLIF(p.solo, 0), NULLIF(p.team, 0))",
            Some(Some("solo")) => "p.solo",
            Some(Some("team")) => "p.team",
            _ => return Err((400, "Choose a solo or team session.")),
        };
        let budget = if input.get("budget").is_some() {
            price(input, "budget")?
        } else {
            MAX_PRICE
        };
        q.push(" AND ")
            .push(cost)
            .push(" BETWEEN 1 AND ")
            .push_bind(budget);
    }
    if let Some(cursor) = input.get("cursor") {
        let (updated, id) = decode_cursor(cursor)?;
        q.push(" AND (p.updated, p.account_id) < (")
            .push_bind(updated)
            .push(", ")
            .push_bind(id)
            .push(")");
    }
    q.push(" ORDER BY p.updated DESC, p.account_id DESC LIMIT ")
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
    let rows = q.build_query_as().fetch_all(db).await.map_err(fail)?;
    Ok(page(rows, limit))
}

async fn detail(db: &PgPool, input: &Value, viewer: Option<&str>) -> Res {
    let coach = text(input, "coachId", 36, "Choose a coach.")?;
    if coach.contains('\0') {
        return Err((400, "Choose a coach."));
    }
    let (sum, count, reviews): (i64, i64, Vec<Value>) = sqlx::query_as(
        "SELECT p.rating_sum, p.review_count, ARRAY(
             SELECT jsonb_build_object('tag', u.username, 'rating', r.rating, 'text', r.text)
             FROM reviews r JOIN account_users u ON u.id = r.player
             WHERE r.coach = p.account_id
             ORDER BY r.created DESC, r.request_id DESC LIMIT 10
         ) FROM coach_profiles p WHERE p.account_id = $1 AND p.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = $2 AND blocked = p.account_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocked = $2 AND blocker = p.account_id)",
    )
    .bind(coach)
    .bind(viewer)
    .fetch_optional(db)
    .await
    .map_err(fail)?
    .ok_or((404, "That coach isn't available."))?;
    Ok(json!({ "rating": average(sum, count), "reviewCount": count, "reviews": reviews }))
}

// Session end must be strictly past and no more than 30 days ago.
fn review_slots(now: i64) -> std::ops::Range<i64> {
    now - HOUR - REVIEW_WINDOW..now - HOUR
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
    // One atomic statement. Only a new review increments the counters, never the seek key.
    let (eligible, saved): (bool, bool) = sqlx::query_as(
        "WITH eligible AS (
             SELECT id, coach_id, player_id FROM coach_requests
             WHERE id = $1 AND player_id = $2 AND coach_id <> $2 AND status = 'accepted'
               AND slot >= $3 AND slot < $4
               AND EXISTS (SELECT 1 FROM coach_profiles WHERE account_id = coach_id)
         ), added AS (
             INSERT INTO reviews (request_id, coach, player, rating, text, created)
             SELECT id, coach_id, player_id, $5, $6, $7 FROM eligible
             ON CONFLICT (request_id) DO NOTHING RETURNING coach, rating
         ), counted AS (
             UPDATE coach_profiles SET review_count = review_count + 1,
                 rating_sum = rating_sum + added.rating
             FROM added WHERE account_id = added.coach RETURNING 1
         ) SELECT EXISTS(SELECT 1 FROM eligible), EXISTS(SELECT 1 FROM counted)",
    )
    .bind(id)
    .bind(me)
    .bind(slots.start)
    .bind(slots.end)
    .bind(rating)
    .bind(comment)
    .bind(now)
    .fetch_one(db)
    .await
    .map_err(fail)?;
    if !eligible {
        return Err((
            403,
            "Only the player can review an accepted session within 30 days after it ends.",
        ));
    }
    if !saved {
        return Err((409, "You already reviewed this session."));
    }
    Ok(json!({ "reviewed": true }))
}

async fn mine(db: &PgPool, (me, _): (&str, &str), now: i64) -> Res {
    type Application = (
        String,
        String,
        String,
        String,
        String,
        String,
        String,
        i64,
        i64,
        Vec<i64>,
        String,
    );
    let application: Option<Application> =
        sqlx::query_as(
            "SELECT username, game, language, specialty, bio, achievement, evidence, solo, team, slots, status
             FROM coach_profiles WHERE account_id = $1",
        )
        .bind(me)
        .fetch_optional(db)
        .await
        .map_err(fail)?;
    let application = application.map(
        |(
            tag,
            game,
            language,
            specialty,
            bio,
            achievement,
            evidence,
            solo,
            team,
            slots,
            status,
        )| {
            json!({
                "id": me, "tag": tag, "game": game, "language": language, "specialty": specialty,
                "bio": bio, "achievement": achievement, "evidence": evidence,
                "solo": solo, "team": team, "slots": slots, "status": status,
            })
        },
    );
    type RequestRow = (
        String,
        String,
        bool,
        String,
        bool,
        i64,
        String,
        i64,
        String,
        bool,
        bool,
    );
    let rows: Vec<RequestRow> = sqlx::query_as(
        "SELECT r.id, pu.username, pu.verified, cu.username, cu.verified,
                r.slot, r.kind, r.price, r.status, r.coach_id = $1,
                (EXISTS (SELECT 1 FROM reviews WHERE request_id = r.id)
                 OR NOT EXISTS (SELECT 1 FROM coach_profiles WHERE account_id = r.coach_id))
         FROM coach_requests r
         JOIN account_users pu ON pu.id = r.player_id
         JOIN account_users cu ON cu.id = r.coach_id
         WHERE r.coach_id = $1 OR r.player_id = $1
         ORDER BY r.slot DESC
         LIMIT $2",
    )
    .bind(me)
    .bind(LIST_LIMIT)
    .fetch_all(db)
    .await
    .map_err(fail)?;
    let requests: Vec<Value> = rows
        .into_iter()
        .map(|(id, player, player_verified, coach, coach_verified, slot, kind, price, status, incoming, reviewed)| {
            json!({
                "id": id, "player": player, "playerVerified": player_verified,
                "coach": coach, "coachVerified": coach_verified,
                "slot": slot, "kind": kind, "price": price, "status": status, "incoming": incoming,
                "canReview": !incoming && !reviewed && status == "accepted" && review_slots(now).contains(&slot),
            })
        })
        .collect();
    Ok(json!({ "application": application, "requests": requests }))
}

fn text<'a>(input: &'a Value, key: &str, max: usize, err: &'static str) -> Result<&'a str, Fail> {
    let value = input[key].as_str().map(str::trim).unwrap_or("");
    if value.is_empty() || value.chars().count() > max {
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
        "Pick 1–12 future start times on the minute, at least an hour apart, within 90 days.",
    );
    let raw = input["slots"].as_array().ok_or(bad)?;
    let mut slots = raw
        .iter()
        .map(Value::as_i64)
        .collect::<Option<Vec<_>>>()
        .ok_or(bad)?;
    slots.sort_unstable();
    if !(1..=MAX_SLOTS).contains(&slots.len())
        || slots
            .iter()
            .any(|&s| s % MINUTE != 0 || s <= now || s > now + HORIZON)
        || slots.windows(2).any(|w| w[1] - w[0] < HOUR)
    {
        return Err(bad);
    }
    Ok(slots)
}

async fn apply(db: &PgPool, (me, name): (&str, &str), input: &Value, now: i64) -> Res {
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
    let evidence = text(
        input,
        "evidence",
        300,
        "Describe your evidence (up to 300 characters).",
    )?;
    let (solo, team) = (price(input, "solo")?, price(input, "team")?);
    if solo == 0 && team == 0 {
        return Err((400, "Offer solo or team sessions with a price."));
    }
    let slots = slots(input, now)?;
    sqlx::query(
        "INSERT INTO coach_profiles
         (account_id, username, game, language, specialty, bio, achievement, evidence, solo, team, slots, status, updated)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12)
         ON CONFLICT (account_id) DO UPDATE SET
         username = EXCLUDED.username, game = EXCLUDED.game, language = EXCLUDED.language,
         specialty = EXCLUDED.specialty, bio = EXCLUDED.bio, achievement = EXCLUDED.achievement,
         evidence = EXCLUDED.evidence, solo = EXCLUDED.solo, team = EXCLUDED.team,
         slots = EXCLUDED.slots, status = 'pending', updated = EXCLUDED.updated",
    )
    .bind(me)
    .bind(name)
    .bind(game)
    .bind(language)
    .bind(specialty)
    .bind(bio)
    .bind(achievement)
    .bind(evidence)
    .bind(solo)
    .bind(team)
    .bind(&slots)
    .bind(now)
    .execute(db)
    .await
    .map_err(fail)?;
    Ok(json!({ "status": "pending" }))
}

async fn request(db: &PgPool, (me, _): (&str, &str), input: &Value, now: i64) -> Res {
    let coach_id = input["coachId"].as_str().ok_or((400, "Choose a coach."))?;
    let kind = input["kind"]
        .as_str()
        .filter(|k| matches!(*k, "solo" | "team"));
    let kind = kind.ok_or((400, "Choose a solo or team session."))?;
    let slot = input["slot"]
        .as_i64()
        .ok_or((400, "Choose an open time."))?;
    if coach_id == me {
        return Err((400, "You can't book a session with yourself."));
    }
    if slot <= now || slot > now + HORIZON {
        return Err((409, "That time isn't open."));
    }
    let mut tx = db.begin().await.map_err(fail)?;
    // FOR SHARE keeps the listing from being edited mid-booking.
    let price: Option<(i64, bool)> = sqlx::query_as(
        "SELECT CASE WHEN $2 = 'solo' THEN solo ELSE team END, $3 = ANY(slots)
         FROM coach_profiles WHERE account_id = $1 AND status = 'approved' FOR SHARE",
    )
    .bind(coach_id)
    .bind(kind)
    .bind(slot)
    .fetch_optional(&mut *tx)
    .await
    .map_err(fail)?;
    let (price, listed) = price.ok_or((404, "That coach isn't available."))?;
    if price <= 0 {
        return Err((400, "This coach doesn't offer that session type."));
    }
    if !listed {
        return Err((409, "That time isn't open."));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let inserted = sqlx::query(
        "INSERT INTO coach_requests (id, coach_id, player_id, slot, kind, price, status, created)
         SELECT $1, $2, $3, $4, $5, $6, 'pending', $7
         WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = $2 AND blocked = $3)
           AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = $3 AND blocked = $2)",
    )
    .bind(&id)
    .bind(coach_id)
    .bind(me)
    .bind(slot)
    .bind(kind)
    .bind(price)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(fail)?;
    if inserted.rows_affected() == 0 {
        return Err((409, "This session isn't available."));
    }
    // The exclusion constraint rejects any overlap for either person, in any role.
    sqlx::query("INSERT INTO reserved_slots (account_id, request_id, slot) VALUES ($1, $3, $4), ($2, $3, $4)")
        .bind(coach_id)
        .bind(me)
        .bind(&id)
        .bind(slot)
        .execute(&mut *tx)
        .await
        .map_err(booked)?;
    tx.commit().await.map_err(booked)?;
    Ok(json!({ "status": "pending" }))
}

async fn respond(db: &PgPool, (me, _): (&str, &str), input: &Value, now: i64) -> Res {
    let id = input["id"].as_str().ok_or((400, "Choose a request."))?;
    let status = input["status"]
        .as_str()
        .filter(|s| matches!(*s, "accepted" | "declined"));
    let status = status.ok_or((400, "Accept or decline the request."))?;
    let mut tx = db.begin().await.map_err(fail)?;
    // Row lock serialises racing answers.
    let found: Option<(String, String, i64)> = sqlx::query_as(
        "SELECT coach_id, status, slot FROM coach_requests WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(fail)?;
    let (coach_id, current, slot) = found.ok_or((404, "Request not found."))?;
    if coach_id != me {
        return Err((403, "Only the coach can answer this request."));
    }
    if current != "pending" {
        return Err((409, "This request was already answered."));
    }
    if status == "accepted" && slot <= now {
        return Err((409, "This request's time has passed."));
    }
    sqlx::query("UPDATE coach_requests SET status = $1 WHERE id = $2")
        .bind(status)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(fail)?;
    if status == "declined" {
        // Free the hour for both people.
        sqlx::query("DELETE FROM reserved_slots WHERE request_id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
    }
    tx.commit().await.map_err(fail)?;
    Ok(json!({ "status": status }))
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
            solo: 100,
            team: 0,
            slots: vec![H],
            review_count: 12,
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
        assert!(slots.contains(&(NOW - HOUR - REVIEW_WINDOW)));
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
        assert_eq!(size(json!({})), Ok(24));
        assert_eq!(
            size(json!({"limit": 1, "kind": "team", "budget": 0})),
            Ok(1)
        );
        assert_eq!(
            size(json!({
                "limit": 50, "game": "界".repeat(40), "language": " English ",
                "kind": "solo", "budget": MAX_PRICE, "cursor": "a".repeat(48)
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
    }

    #[test]
    fn rejects_bad_slots() {
        let thirteen: Vec<i64> = (0..13).map(|i| H + i * HOUR).collect();
        for bad in [
            json!([H + 30]),
            json!([NOW - MINUTE]),
            json!([NOW + HORIZON + HOUR]),
            json!([H, H]),
            json!([H, H + 1800]),
            json!([H, H + HOUR - MINUTE]),
            json!(thirteen),
            json!([H as f64 + 0.5]),
            json!(["soon"]),
            json!([]),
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
        for action in ["mine", "apply", "request", "respond", "review"] {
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
        let own = json!({ "coachId": "p1", "kind": "solo", "slot": H });
        assert_eq!(
            handle(&db, "request", me, &own, NOW).await.unwrap_err().0,
            400
        );
    }
}
