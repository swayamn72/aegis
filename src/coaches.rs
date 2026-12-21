use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, QueryBuilder};

#[path = "offers.rs"]
mod offers;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;

const MINUTE: i64 = 60;
const HOUR: i64 = 3600;
const REVIEW_WINDOW: i64 = 30 * 86_400;
const HORIZON: i64 = 90 * 86_400;
const MAX_PRICE: i64 = 100_000;
const MAX_SLOTS: usize = 12;
const LIST_LIMIT: i64 = 200;
const PAGE_SIZE: i64 = 20;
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
        "mine" => mine(db, auth()?, input, now).await,
        "apply" => apply(db, auth()?, input, now).await,
        "request" => offers::request(db, auth()?.0, input, now).await,
        "respond" | "unit" => offers::advance(db, auth()?.0, action, input, now).await,
        "offer" | "offer_pause" | "offer_delete" | "pro_apply" => {
            offers::manage(db, auth()?.0, action, input, now).await
        }
        "deliveries" => offers::deliveries(db, auth()?.0, input).await,
        "review" => leave_review(db, auth()?, input, now).await,
        _ => Err((404, "Unknown action.")),
    }
}

pub async fn review(db: &PgPool, tag: &str, cmd: &str) -> Res {
    let status = if cmd.ends_with("approve") {
        "approved"
    } else {
        "rejected"
    };
    let sql = match cmd {
        "pro-approve" => {
            "UPDATE coach_profiles SET pro_status=$1 WHERE username=$2 AND pro_status='pending' AND status='approved'"
        }
        "pro-reject" => {
            "UPDATE coach_profiles SET pro_status=$1 WHERE username=$2 AND pro_status IN ('pending','approved')"
        }
        _ => "UPDATE coach_profiles SET status=$1 WHERE username=$2",
    };
    let mut tx = db.begin().await.map_err(fail)?;
    let changed = sqlx::query(sql)
        .bind(status)
        .bind(tag)
        .execute(&mut *tx)
        .await
        .map_err(fail)?
        .rows_affected();
    match changed {
        0 => Err((404, "No eligible profile for that tag.")),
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
    price: i64,
    pro: bool,
    offer_game: String,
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
    let sort = match input.get("sort").map(Value::as_str) {
        None | Some(Some("newest")) => "p.updated",
        Some(Some("rating")) => "coalesce(p.rating_sum*1000000/nullif(p.review_count,0),0)",
        Some(Some("price")) => "-o.price",
        _ => return Err((400, "Choose a sort order.")),
    };
    let mut q=QueryBuilder::new(format!(
        "SELECT p.account_id AS id,p.username AS tag,u.verified,p.game,p.language,
         p.specialty,p.bio,p.achievement,p.pro_status='approved' AS pro,o.price,o.game AS offer_game,
         p.review_count,p.rating_sum,{sort} AS updated,
         ARRAY(SELECT s FROM unnest(p.slots) s WHERE s > "));
    q.push_bind(now).push(" AND NOT EXISTS (SELECT 1 FROM reserved_slots r
        WHERE r.account_id=p.account_id AND r.during && int8range(s,s+3600)) ORDER BY s LIMIT 12) AS slots
        FROM coach_profiles p JOIN account_users u ON u.id=p.account_id");
    // For price order, seek directly in offer_by_price. Compare against the
    // cheapest matching offer before the cursor so a seller cannot repeat.
    let by_price = sort == "-o.price";
    if by_price {
        q.push(" JOIN offers o ON o.seller=p.account_id WHERE p.status='approved' AND o.active AND o.id=(SELECT f.id");
    } else {
        q.push(" CROSS JOIN LATERAL (SELECT f.price,f.game");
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
    let rows = q.build_query_as().fetch_all(db).await.map_err(fail)?;
    let mut data = page(rows, limit);
    data["fees"] = offers::fees();
    Ok(data)
}

async fn detail(db: &PgPool, input: &Value, viewer: Option<&str>) -> Res {
    let coach = text(input, "coachId", 36, "Choose a coach.")?;
    if coach.contains('\0') {
        return Err((400, "Choose a coach."));
    }
    let (sum,count,reviews,items):(i64,i64,Vec<Value>,Vec<Value>) = sqlx::query_as(
        "SELECT p.rating_sum, p.review_count, ARRAY(
             SELECT jsonb_build_object('tag', u.username, 'rating', r.rating, 'text', r.text)
             FROM reviews r JOIN account_users u ON u.id = r.player
             WHERE r.coach = p.account_id
             ORDER BY r.created DESC, r.request_id DESC LIMIT 10
         ), ARRAY(SELECT to_jsonb(f)-'legacy_price' FROM offers f JOIN games g ON g.slug=f.game AND g.active
             WHERE f.seller=p.account_id AND f.active AND (f.kind<>'match_pack' OR p.pro_status='approved')
             ORDER BY f.price,f.id LIMIT 12) FROM coach_profiles p WHERE p.account_id = $1 AND p.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = $2 AND blocked = p.account_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocked = $2 AND blocker = p.account_id)",
    )
    .bind(coach)
    .bind(viewer)
    .fetch_optional(db)
    .await
    .map_err(fail)?
    .ok_or((404, "That coach isn't available."))?;
    Ok(
        json!({ "rating": average(sum, count), "reviewCount": count, "reviews": reviews,"offers":items,"fees":offers::fees() }),
    )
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
    // Only a new review increments the counters.
    let (eligible, saved): (bool, bool) = sqlx::query_as(
        "WITH eligible AS (
             SELECT id, coach_id, player_id FROM coach_requests
             WHERE id = $1 AND player_id = $2 AND coach_id <> $2 AND ((offer_kind IS NULL AND status='accepted' AND slot >= $3 AND slot < $4)
                OR (status='completed' AND completed_at >= $3+3600))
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
            "Only the player can review a completed order within 30 days.",
        ));
    }
    if !saved {
        return Err((409, "You already reviewed this session."));
    }
    Ok(json!({ "reviewed": true }))
}

async fn mine(db: &PgPool, (me, _): (&str, &str), input: &Value, now: i64) -> Res {
    offers::expire(db, me, now).await?;
    let application:Option<Value>=sqlx::query_scalar("SELECT (to_jsonb(p)-'account_id') ||
        jsonb_build_object('id',account_id,'tag',username) FROM coach_profiles p WHERE account_id=$1")
        .bind(me).fetch_optional(db).await.map_err(fail)?;
    let (created, id) = if let Some(cursor) = input.get("cursor") {
        decode_cursor(cursor)?
    } else {
        (i64::MAX, String::new())
    };
    let mut requests:Vec<Value>=sqlx::query_scalar(
        "SELECT (to_jsonb(r)-'coach_id'-'player_id'-'deliveries') || jsonb_build_object(
        'coach',cu.username,'player',pu.username,'coachVerified',cu.verified,'playerVerified',pu.verified,
        'incoming',r.coach_id=$1,'canReview',r.player_id=$1 AND
          ((r.status='completed' AND r.completed_at >= $2) OR
           (r.offer_kind IS NULL AND r.status='accepted' AND r.slot >= $2-3600 AND r.slot < $3))
          AND NOT EXISTS (SELECT 1 FROM reviews WHERE request_id=r.id)
          AND EXISTS (SELECT 1 FROM coach_profiles WHERE account_id=r.coach_id))
        FROM (
          (SELECT * FROM coach_requests WHERE coach_id=$1 AND (created,id)<($4,$5)
           ORDER BY created DESC,id DESC LIMIT $6)
          UNION ALL
          (SELECT * FROM coach_requests WHERE player_id=$1 AND (created,id)<($4,$5)
           ORDER BY created DESC,id DESC LIMIT $6)
        ) r JOIN account_users pu ON pu.id=r.player_id JOIN account_users cu ON cu.id=r.coach_id
        ORDER BY r.created DESC,r.id DESC LIMIT $6")
        .bind(me).bind(now-REVIEW_WINDOW).bind(now-HOUR).bind(created).bind(id).bind(LIST_LIMIT+1)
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
    data["application"] = json!(application);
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
        "Pick up to 12 future start times on the minute, at least an hour apart, within 90 days.",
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
    let evidence = if input.get("evidence").is_some() {
        text(input, "evidence", 300, "Enter proof.")?
    } else {
        "-"
    };
    let slots = slots(input, now)?;
    let mut tx = db.begin().await.map_err(fail)?;
    let saved=sqlx::query("INSERT INTO coach_profiles
        (account_id,username,game,language,specialty,bio,achievement,evidence,solo,team,slots,status,updated)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,0,$9,'approved',$10)
        ON CONFLICT (account_id) DO UPDATE SET game=excluded.game,language=excluded.language,
        specialty=excluded.specialty,bio=excluded.bio,achievement=excluded.achievement,
        slots=excluded.slots,updated=excluded.updated WHERE coach_profiles.status='approved'")
        .bind(me).bind(name).bind(game).bind(language).bind(specialty).bind(bio).bind(achievement).bind(evidence)
        .bind(slots).bind(now).execute(&mut *tx).await.map_err(fail)?;
    if saved.rows_affected() == 0 {
        return Err((403, "Staff have hidden this profile."));
    }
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
    Ok(json!({"status":"approved"}))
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
        let own = json!({ "coachId": "p1", "kind": "solo", "slot": H });
        assert_eq!(
            handle(&db, "request", me, &own, NOW).await.unwrap_err().0,
            400
        );
    }
}
