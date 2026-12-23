use crate::{accounts, live, market::ActionError};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;
const DB_ERROR: Fail = (503, "Service temporarily unavailable.");
const DAY: i64 = 86400;
pub(crate) const EXPIRY: i64 = 14 * DAY;

pub async fn games(db: &PgPool) -> Res {
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('slug',slug,'name',name) FROM games
         WHERE active ORDER BY sort,name LIMIT 200",
    )
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(json!({"games":rows}))
}

fn slug(s: &str) -> bool {
    (1..=40).contains(&s.len())
        && s.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

pub async fn admin(db: &PgPool, cmd: &str, args: &[String]) -> Res {
    let result = match (cmd, args) {
        ("games", []) => {
            let rows: Vec<Value> =
                sqlx::query_scalar("SELECT to_jsonb(g) FROM games g ORDER BY sort,name LIMIT 200")
                    .fetch_all(db)
                    .await
                    .map_err(|_| DB_ERROR)?;
            return Ok(Value::Array(rows));
        }
        ("game-add", [key, name])
            if slug(key)
                && !name.trim().is_empty()
                && !name.contains(char::is_control)
                && name.chars().count() <= 60 =>
        {
            sqlx::query("WITH saved AS (INSERT INTO games (slug,name) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING slug)
                INSERT INTO staff_actions(staff_name,action,detail,at)
                SELECT 'cli','game-add',slug,floor(extract(epoch FROM statement_timestamp())) FROM saved")
                .bind(key)
                .bind(name.trim())
                .execute(db)
                .await
        }
        ("game-show" | "game-hide", [key]) if slug(key) => {
            sqlx::query("WITH saved AS (UPDATE games SET active=$1 WHERE slug=$2 RETURNING slug)
                INSERT INTO staff_actions(staff_name,action,detail,at)
                SELECT 'cli',CASE WHEN $1 THEN 'game-show' ELSE 'game-hide' END,
                    slug,floor(extract(epoch FROM statement_timestamp())) FROM saved")
                .bind(cmd == "game-show")
                .bind(key)
                .execute(db)
                .await
        }
        _ => {
            return Err((
                400,
                "Use games, game-add slug \"Name\", game-hide slug or game-show slug.",
            ));
        }
    }
    .map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err(if cmd == "game-add" {
            (409, "Game already exists.")
        } else {
            (404, "Game not found.")
        });
    }
    Ok(json!({"slug":args[0],"active":cmd!="game-hide"}))
}

const ROLES: [&str; 4] = ["entry", "support", "flex", "shotcaller"];
const RANKS: [&str; 4] = ["new", "mid", "high", "top"];
const LANGUAGES: &[&str] = &[
    "English",
    "Hindi",
    "Bengali",
    "Gujarati",
    "Kannada",
    "Malayalam",
    "Marathi",
    "Punjabi",
    "Tamil",
    "Telugu",
    "Urdu",
    "Arabic",
    "Chinese",
    "French",
    "German",
    "Indonesian",
    "Japanese",
    "Korean",
    "Nepali",
    "Odia",
    "Portuguese",
    "Russian",
    "Spanish",
    "Thai",
    "Turkish",
    "Vietnamese",
];
const REGIONS: &[&str] = &[
    "South Asia",
    "Southeast Asia",
    "East Asia",
    "Middle East",
    "Europe",
    "Africa",
    "North America",
    "South America",
    "Oceania",
];

// Older clients omit these fields. An explicit null clears a saved preference.
fn preference<'a>(input: &'a Value, key: &str, choices: &[&str]) -> Result<Option<&'a str>, Fail> {
    match input.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if choices.contains(&s.as_str()) => Ok(Some(s)),
        _ => Err((
            400,
            "Choose a listed teammate role, language and server region.",
        )),
    }
}

// Accept a small ASCII grammar before any browser URL parsing can rewrite
// backslashes, dot segments, credentials, escaped hosts or default ports.
fn profile_url(site: &str, url: &str) -> Option<String> {
    if !url.is_ascii() || url.len() > 256 {
        return None;
    }
    let (scheme, rest) = url.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return None;
    }
    let (host, path) = rest.split_once('/')?;
    let host = host.to_ascii_lowercase();
    let host = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("m."))
        .unwrap_or(&host);
    let path = path.strip_suffix('/').unwrap_or(path);
    let (domain, handle) = match (site, host) {
        ("instagram", "instagram.com") | ("twitch", "twitch.tv") => (host, path),
        ("x", "x.com" | "twitter.com") => ("x.com", path),
        ("youtube", "youtube.com") => (
            host,
            path.strip_prefix('@')
                .or_else(|| path.strip_prefix("c/"))
                .or_else(|| path.strip_prefix("channel/"))
                .or_else(|| path.strip_prefix("user/"))?,
        ),
        _ => return None,
    };
    if !handle
        .bytes()
        .any(|b| b.is_ascii_alphanumeric() || b == b'_')
        || !handle
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return None;
    }
    let canonical = format!("https://{domain}/{path}");
    (canonical.len() <= 256).then_some(canonical)
}

fn links(input: &Value) -> Res {
    let mut result = json!({});
    if let Some(value) = input.get("links") {
        let bad = (
            400,
            "Use a full Instagram, YouTube channel, Twitch or X profile URL without extras.",
        );
        for (site, url) in value.as_object().ok_or(bad)? {
            result[site] = profile_url(site, url.as_str().ok_or(bad)?)
                .ok_or(bad)?
                .into();
        }
    }
    Ok(result)
}

fn achievements(input: &Value) -> Result<Vec<&str>, Fail> {
    let Some(value) = input.get("achievements") else {
        return Ok(vec![]);
    };
    let bad = (
        400,
        "Add up to 3 single-line achievements of 1 to 60 characters each.",
    );
    value
        .as_array()
        .filter(|a| a.len() <= 3)
        .ok_or(bad)?
        .iter()
        .map(|v| {
            v.as_str()
                .filter(|s| {
                    !s.trim().is_empty()
                        && s.chars().count() <= 60
                        && !s.contains(char::is_control)
                        && !s.contains(['\u{2028}', '\u{2029}'])
                })
                .map(str::trim)
                .ok_or(bad)
        })
        .collect()
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Card<'a> {
    game: &'a str,
    role: &'a str,
    rank_band: &'a str,
    times: i16,
    vibe: &'a str,
    voice: bool,
    mascot: &'a str,
    visible: bool,
}

fn card(input: &Value) -> Result<Card<'_>, Fail> {
    use serde::Deserialize;
    let bad = (
        400,
        "Choose a game, role, rank, play times, vibe, voice, Aegi and visibility.",
    );
    let c = Card::deserialize(input).map_err(|_| bad)?;
    if slug(c.game)
        && ROLES.contains(&c.role)
        && RANKS.contains(&c.rank_band)
        && (1..=15).contains(&c.times)
        && matches!(c.vibe, "casual" | "focused" | "competitive")
        && matches!(c.mascot, "blue" | "orange" | "yellow" | "red")
    {
        Ok(c)
    } else {
        Err(bad)
    }
}

async fn save(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let c = card(input)?;
    let result = sqlx::query(
        "INSERT INTO player_cards (account_id,game,role,rank_band,times,vibe,voice,mascot,visible,updated,
             achievements,links,preferred_role,play_language,server_region)
         SELECT $1,slug,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15 FROM games WHERE slug=$2
         AND (active OR (NOT $9 AND EXISTS (
             SELECT 1 FROM player_cards WHERE account_id=$1 AND game=$2)))
         ON CONFLICT (account_id) DO UPDATE SET game=excluded.game, role=excluded.role,
         rank_band=excluded.rank_band, times=excluded.times, vibe=excluded.vibe,
         voice=excluded.voice, mascot=excluded.mascot, visible=excluded.visible, updated=excluded.updated,
         achievements=excluded.achievements, links=excluded.links,
         preferred_role=CASE WHEN $16 THEN excluded.preferred_role ELSE player_cards.preferred_role END,
         play_language=CASE WHEN $17 THEN excluded.play_language ELSE player_cards.play_language END,
         server_region=CASE WHEN $18 THEN excluded.server_region ELSE player_cards.server_region END")
        .bind(me).bind(c.game).bind(c.role).bind(c.rank_band).bind(c.times).bind(c.vibe)
        .bind(c.voice).bind(c.mascot).bind(c.visible).bind(now)
        .bind(achievements(input)?).bind(links(input)?)
        .bind(preference(input,"preferredRole",&ROLES)?)
        .bind(preference(input,"language",LANGUAGES)?)
        .bind(preference(input,"region",REGIONS)?)
        .bind(input.get("preferredRole").is_some())
        .bind(input.get("language").is_some())
        .bind(input.get("region").is_some())
        .execute(db).await.map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err((400, "Choose an active game."));
    }
    Ok(json!({"saved":true}))
}

async fn get(db: &PgPool, me: &str) -> Result<Value, sqlx::Error> {
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT jsonb_strip_nulls(jsonb_build_object('game',game,'role',role,'rankBand',rank_band,'times',times,
            'vibe',vibe,'voice',voice,'mascot',mascot,'visible',visible,
            'achievements',achievements,'links',links,'preferredRole',preferred_role,
            'language',play_language,'region',server_region))
         FROM player_cards WHERE account_id=$1",
    )
    .bind(me)
    .fetch_optional(db)
    .await?;
    Ok(row.unwrap_or(Value::Null))
}

async fn profile(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let tag = input["tag"]
        .as_str()
        .filter(|s| accounts::valid_username(s))
        .ok_or((400, "Choose a player tag."))?;
    let player: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object('tag',u.username,'mascot',c.mascot,'game',g.name,
            'role',c.role,'rankBand',c.rank_band,'times',c.times,'vibe',c.vibe,
            'voice',c.voice,'achievements',c.achievements,'links',c.links)
         FROM account_users u JOIN player_cards c ON c.account_id=u.id JOIN games g ON g.slug=c.game
         WHERE u.username_key=$1 AND u.id<>$2 AND u.suspended_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=u.id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=u.id AND blocked=$2)
         AND (c.visible OR EXISTS (SELECT 1 FROM team_invites
             WHERE least(sender,recipient)=least($2,u.id) AND greatest(sender,recipient)=greatest($2,u.id)
             AND NOT via_public AND status IN ('pending','accepted') AND (status='accepted' OR created >= $3))) LIMIT 1")
        .bind(tag.to_ascii_lowercase()).bind(me).bind(now-EXPIRY)
        .fetch_optional(db).await.map_err(|_|DB_ERROR)?
        .ok_or((404,"This profile isn't available."))?;
    Ok(json!({"profile":player}))
}

fn note(input: &Value) -> Result<&str, Fail> {
    match input.get("note") {
        None => Ok(""),
        Some(Value::String(s)) if s.chars().count() <= 140 && !s.contains(char::is_control) => {
            Ok(s.trim())
        }
        _ => Err((400, "Use up to 140 characters without control characters.")),
    }
}

fn uuid(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|s| Uuid::parse_str(s).is_ok_and(|id| id.to_string() == *s))
}

fn invite_id(input: &Value) -> Result<&str, Fail> {
    uuid(&input["id"]).ok_or((400, "Choose an invite."))
}

fn kind(value: &str) -> bool {
    matches!(value, "need_player" | "need_team")
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Post<'a> {
    kind: &'a str,
    game: &'a str,
    #[serde(borrow)]
    roles: Vec<&'a str>,
    rank_band: &'a str,
    times: i16,
    #[serde(default)]
    headline: &'a str,
    #[serde(default)]
    schedule: &'a str,
    #[serde(default)]
    note: String,
    #[serde(default)]
    public: bool,
}

fn post(input: &Value) -> Result<Post<'_>, Fail> {
    use serde::Deserialize;
    let bad = (400, "Choose a post type, game, roles, rank and play times.");
    let mut p = Post::deserialize(input).map_err(|_| bad)?;
    if !kind(p.kind)
        || !slug(p.game)
        || !RANKS.contains(&p.rank_band)
        || !(1..=15).contains(&p.times)
        || !(1..=4).contains(&p.roles.len())
        || p.roles
            .iter()
            .enumerate()
            .any(|(i, r)| !ROLES.contains(r) || p.roles[..i].contains(r))
    {
        return Err(bad);
    }
    if p.headline.chars().count() > 100 || p.headline.contains(char::is_control) {
        return Err((400, "Use a one-line headline up to 100 characters."));
    }
    if p.schedule.chars().count() > 80 || p.schedule.contains(char::is_control) {
        return Err((400, "Use a one-line schedule up to 80 characters."));
    }
    if p.note.contains('\r') {
        p.note = p.note.replace("\r\n", "\n");
    }
    if p.note.chars().count() > 2000 || p.note.chars().any(|c| c != '\n' && c.is_control()) {
        return Err((400, "Use up to 2,000 characters with line breaks."));
    }
    Ok(p)
}

async fn create_post(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let p = post(input)?;
    let id = Uuid::new_v4().to_string();
    let result = sqlx::query(
        "INSERT INTO team_posts(id,author,kind,game,roles,rank_band,times,note,created,expires,is_public,headline,schedule)
         SELECT $1,$2,$3,slug,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM games WHERE slug=$4 AND active
         AND EXISTS (SELECT 1 FROM account_users WHERE id=$2 AND suspended_at IS NULL FOR SHARE)
         AND ($11 OR EXISTS (SELECT 1 FROM player_cards WHERE account_id=$2 AND visible))",
    )
    .bind(&id)
    .bind(me)
    .bind(p.kind)
    .bind(p.game)
    .bind(p.roles)
    .bind(p.rank_band)
    .bind(p.times)
    .bind(p.note.trim())
    .bind(now)
    .bind(now + EXPIRY)
    .bind(p.public)
    .bind(p.headline.trim())
    .bind(p.schedule.trim())
    .execute(db)
    .await
    .map_err(
        |e| match e.as_database_error().and_then(|d| d.code()).as_deref() {
            Some("P0429") => (409, "Close a post first. You can have 2 at a time."),
            _ => DB_ERROR,
        },
    )?;
    if result.rows_affected() == 0 {
        return Err(if p.public {
            (403, "Choose an active game to post.")
        } else {
            (403, "Show your card and choose an active game to post.")
        });
    }
    Ok(json!({"id":id}))
}

async fn close_post(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let result =
        sqlx::query("UPDATE team_posts SET expires=$3 WHERE id=$1 AND author=$2 AND expires>$3")
            .bind(uuid(&input["id"]).ok_or((400, "Choose a post."))?)
            .bind(me)
            .bind(now)
            .execute(db)
            .await
            .map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err((403, "Only the author can close an active post."));
    }
    Ok(json!({"closed":true}))
}

async fn my_posts(db: &PgPool, me: &str, now: i64) -> Res {
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',p.id,'game',g.name,'kind',p.kind,'roles',roles,
            'rankBand',rank_band,'times',times,'note',note,'created',created,'expires',expires,
            'headline',p.headline,'schedule',p.schedule,'public',is_public)
         FROM team_posts p JOIN games g ON g.slug=p.game
         WHERE author=$1 AND expires>$2 ORDER BY expires DESC LIMIT 2",
    )
    .bind(me)
    .bind(now)
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(json!({"posts":rows}))
}

async fn posts(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let bad = (400, "Choose a post type, game and optional role.");
    let filter = input["kind"].as_str().filter(|s| kind(s)).ok_or(bad)?;
    let game = input["game"].as_str().filter(|s| slug(s)).ok_or(bad)?;
    let role = input
        .get("role")
        .map(|r| r.as_str().filter(|r| ROLES.contains(r)).ok_or(bad))
        .transpose()?;
    let cursor = &input["after"];
    let (created, id) = if cursor.is_null() {
        (i64::MAX, "")
    } else {
        let bad = (400, "Invalid post cursor.");
        (
            cursor["created"].as_i64().ok_or(bad)?,
            uuid(&cursor["id"]).ok_or(bad)?,
        )
    };
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',p.id,'tag',u.username,'mascot',c.mascot,'game',g.name,
            'kind',p.kind,'roles',p.roles,'rankBand',p.rank_band,'times',p.times,'note',p.note,'created',p.created,
            'headline',p.headline,'schedule',p.schedule,'public',p.is_public)
         FROM team_posts p JOIN games g ON g.slug=p.game AND g.active
         LEFT JOIN player_cards c ON c.account_id=p.author AND c.visible
         JOIN account_users u ON u.id=p.author AND u.suspended_at IS NULL
         WHERE (p.is_public OR c.account_id IS NOT NULL) AND p.kind=$1 AND p.game=$2 AND (p.created,p.id)<($3,$4)
         AND p.created>$5 AND p.expires>$6 AND p.author<>$7
         AND ($8::text IS NULL OR $8=ANY(p.roles))
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$7 AND blocked=p.author)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=p.author AND blocked=$7)
         ORDER BY p.created DESC,p.id DESC LIMIT 21")
        .bind(filter).bind(game).bind(created).bind(id).bind(now-EXPIRY).bind(now)
        .bind(me).bind(role).fetch_all(db).await.map_err(|_|DB_ERROR)?;
    let next = if rows.len() > 20 {
        rows.truncate(20);
        json!({"created":rows[19]["created"],"id":rows[19]["id"]})
    } else {
        Value::Null
    };
    Ok(json!({"posts":rows,"next":next}))
}

fn explore_game(input: &Value) -> Result<&str, Fail> {
    match &input["game"] {
        Value::Null => Ok(""),
        Value::String(s) if s.is_empty() || slug(s) => Ok(s),
        _ => Err((400, "Choose a game.")),
    }
}

// Safe for guests: only posts published with public:true, and nothing from a player card.
pub async fn explore_posts(db: &PgPool, me: Option<&str>, input: &Value, now: i64) -> Res {
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',p.id,'tag',u.username,'kind',p.kind,'game',g.name,
            'slug',g.slug,'roles',p.roles,'rankBand',p.rank_band,'times',p.times,
            'headline',p.headline,'schedule',p.schedule,'note',p.note,'created',p.created)
         FROM team_posts p JOIN games g ON g.slug=p.game AND g.active
         JOIN account_users u ON u.id=p.author AND u.suspended_at IS NULL
         WHERE p.is_public AND p.expires>$1 AND ($2='' OR p.game=$2)
         AND ($3::text IS NULL OR (p.author<>$3
             AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$3 AND blocked=p.author)
             AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=p.author AND blocked=$3)))
         ORDER BY p.created DESC,p.id DESC LIMIT 12",
    )
    .bind(now)
    .bind(explore_game(input)?)
    .bind(me)
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(json!({"posts":rows}))
}

fn room(id: &str) -> String {
    format!("t:{id}")
}

fn reasons(distance: i32, shared: i16, vibe: Option<&str>, voice: bool) -> Vec<&str> {
    let mut result = vec!["Same game"];
    for (bit, label) in [
        (1, "Mornings"),
        (2, "Afternoons"),
        (4, "Evenings"),
        (8, "Late"),
    ] {
        if shared & bit != 0 {
            result.push(label);
        }
    }
    if voice {
        result.push("Voice");
    }
    if let Some(v) = vibe {
        result.push(match v {
            "casual" => "Casual",
            "focused" => "Focused",
            _ => "Competitive",
        });
    }
    if distance <= 1 {
        result.push("Similar rank");
    }
    result
}

// Four seeks into player_matches. Bound the scoring sort even for a very
// popular game. Keep the caller row for the empty (but authorized) case.
// Automatic role pairs are symmetric. Each player contributes up to ten points,
// and can override their own half by requesting a particular teammate role.
const MATCHES: &str = r#"WITH me AS (
    SELECT c.game,c.role,c.times,c.vibe,c.voice,c.preferred_role,c.play_language,c.server_region,
        array_position(ARRAY['new','mid','high','top'],rank_band) AS level,
        (CASE
          WHEN c.game IN ('valorant','counter-strike-2','tactical-fps') THEN
            '{"entry":"support","support":"entry","flex":"shotcaller","shotcaller":"flex"}'::jsonb
          WHEN c.game IN ('bgmi','free-fire-max','battle-royale') THEN
            '{"entry":"shotcaller","shotcaller":"entry","support":"flex","flex":"support"}'::jsonb
          WHEN c.game IN ('mobile-legends','moba') THEN
            '{"support":"shotcaller","shotcaller":"support","entry":"flex","flex":"entry"}'::jsonb
        END) ->> c.role AS complement
    FROM player_cards c JOIN games g ON g.slug=c.game AND g.active
    WHERE account_id=$1 AND visible
), candidates AS (
    SELECT p.*, abs(me.level-r.n) AS distance, me.times & p.times AS shared,
           CASE WHEN me.vibe=p.vibe THEN p.vibe END AS common, me.voice AND p.voice AS talk,
           CASE WHEN me.play_language=p.play_language THEN 5 ELSE 0 END AS language_points,
           CASE WHEN me.server_region=p.server_region THEN 10 ELSE 0 END AS region_points,
           me.role AS my_role, me.preferred_role AS my_preference,
           CASE WHEN me.role=p.role THEN 0
                WHEN me.complement IS NULL OR me.complement=p.role THEN 10
                ELSE 5 END AS automatic
    FROM me CROSS JOIN (VALUES ('new',1),('mid',2),('high',3),('top',4)) r(band,n)
    CROSS JOIN LATERAL (
        SELECT account_id,role,rank_band,times,vibe,voice,mascot,updated,
               preferred_role,play_language,server_region
        FROM player_cards WHERE visible AND game=me.game AND rank_band=r.band
        AND account_id<>$1
        AND EXISTS (SELECT 1 FROM account_users WHERE id=player_cards.account_id AND suspended_at IS NULL)
        ORDER BY updated DESC, account_id DESC LIMIT 100
    ) p
    WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$1 AND blocked=p.account_id)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=p.account_id AND blocked=$1)
      AND NOT EXISTS (SELECT 1 FROM team_invites WHERE sender=$1 AND recipient=p.account_id
          AND status='declined' AND created >= $2)
      AND NOT EXISTS (SELECT 1 FROM team_invites
          WHERE least(sender,recipient)=least($1,p.account_id)
          AND greatest(sender,recipient)=greatest($1,p.account_id)
          AND status IN ('pending','accepted') AND (status='accepted' OR created >= $2))
), points AS (
    SELECT *, CASE distance WHEN 0 THEN 25 WHEN 1 THEN 15 WHEN 2 THEN 5 ELSE 0 END AS rank_points,
        least(25,10*bit_count(shared::int::bit(4))) AS time_points,
        coalesce(10*(my_preference=role)::int,automatic)
          + coalesce(10*(preferred_role=my_role)::int,automatic) AS role_points,
        10*(common IS NOT NULL)::int AS vibe_points, 5*talk::int AS voice_points
    FROM candidates
), best AS (
    SELECT *, rank_points + time_points + role_points + vibe_points
        + language_points + voice_points + region_points AS score
    FROM points ORDER BY score DESC, updated DESC, account_id DESC LIMIT 20
)
SELECT ARRAY(SELECT jsonb_build_object('tag',u.username,'role',p.role,'rankBand',p.rank_band,
    'mascot',p.mascot,'times',p.times,'vibe',p.vibe,'voice',p.voice,'score',p.score,
    'points',jsonb_build_object('rank',p.rank_points,'time',p.time_points,'role',p.role_points,
        'vibe',p.vibe_points,'language',p.language_points,'voice',p.voice_points,'region',p.region_points),
    'distance',p.distance,'shared',p.shared,'common',p.common,'talk',p.talk)
    FROM best p JOIN account_users u ON u.id=p.account_id
    ORDER BY p.score DESC,p.updated DESC,p.account_id DESC LIMIT 20) FROM me"#;

async fn matches(db: &PgPool, me: &str, now: i64) -> Res {
    let mut rows: Vec<Value> = sqlx::query_scalar(MATCHES)
        .bind(me)
        .bind(now - EXPIRY)
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?
        .ok_or((403, "Show your card in an active game to see matches."))?;
    for row in &mut rows {
        let mut labels = reasons(
            row["distance"].as_i64().ok_or(DB_ERROR)? as i32,
            row["shared"].as_i64().ok_or(DB_ERROR)? as i16,
            row["common"].as_str(),
            row["talk"] == true,
        );
        let points = &row["points"];
        if points["role"] == 20 {
            labels.push("Role match");
        }
        if points["language"] == 5 {
            labels.push("Same language");
        }
        if points["region"] == 10 {
            labels.push("Same server region");
        }
        row["reasons"] = json!(labels);
        let obj = row.as_object_mut().ok_or(DB_ERROR)?;
        for key in ["distance", "shared", "common", "talk"] {
            obj.remove(key);
        }
    }
    Ok(json!({"matches":rows}))
}

fn write_error(e: sqlx::Error, invite: bool) -> ActionError {
    match e.as_database_error().and_then(|d| d.code()).as_deref() {
        Some("23505") => (409, "You already have an invite together.").into(),
        Some("P0429") if invite => {
            ActionError::Limited(86400, "Five invites per 24 hours. Try again later.")
        }
        Some("P0429") => ActionError::Limited(60, "Please slow down and retry in a minute."),
        _ => DB_ERROR.into(),
    }
}

async fn invite(db: &PgPool, me: &str, input: &Value, now: i64) -> Result<Value, ActionError> {
    let tag = input["recipient"]
        .as_str()
        .filter(|s| accounts::valid_username(s))
        .ok_or((400, "Choose a player tag."))?;
    let post = input
        .get("post")
        .map(|v| uuid(v).ok_or((400, "Choose a post.")))
        .transpose()?;
    let id = Uuid::new_v4().to_string();
    // Only a live public post by this recipient waives the visible cards.
    let result = sqlx::query(
        "INSERT INTO team_invites (id,sender,recipient,note,created,post,via_public)
         SELECT $1,$2,u.id,$4,$5,$6,coalesce(t.is_public,false) FROM account_users u
         LEFT JOIN player_cards p ON p.account_id=u.id AND p.visible
         LEFT JOIN player_cards mine ON mine.account_id=$2 AND mine.visible
         LEFT JOIN team_posts t ON t.id=$6 AND t.author=u.id AND t.expires>$5
         JOIN games g ON g.slug=coalesce(t.game,p.game) AND g.active
         WHERE u.username_key=$3 AND u.id<>$2 AND u.suspended_at IS NULL
         AND EXISTS (SELECT 1 FROM account_users WHERE id=$2 AND suspended_at IS NULL FOR SHARE)
         AND (coalesce(t.is_public,false) OR (p.account_id IS NOT NULL AND mine.account_id IS NOT NULL
             AND (($6 IS NULL AND mine.game=p.game) OR t.id IS NOT NULL)))
         AND EXISTS (SELECT 1 FROM account_users WHERE id=u.id AND suspended_at IS NULL FOR SHARE)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=u.id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=u.id AND blocked=$2)",
    )
    .bind(&id)
    .bind(me)
    .bind(tag.to_ascii_lowercase())
    .bind(note(input)?)
    .bind(now)
    .bind(post)
    .execute(db)
    .await
    .map_err(|e| write_error(e, true))?;
    if result.rows_affected() == 0 {
        return Err((403, "This player isn't available.").into());
    }
    Ok(json!({"id":id}))
}

// A declined invite looks pending to its sender until expiry. Never expose
// account IDs or the decision timestamp through the inbox. Applications to public
// posts show card details only while that card is visible, otherwise null.
const INBOX: &str = "WITH unblocked AS NOT MATERIALIZED (
    SELECT * FROM team_invites i
    WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=i.recipient)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.recipient AND blocked=i.sender)
), items AS (
    (SELECT id,sender AS other,created,note,status,post,via_public,true AS incoming FROM unblocked
     WHERE recipient=$1 AND status='pending' AND created >= $2
     ORDER BY created DESC LIMIT 50)
    UNION ALL
    (SELECT id,recipient,created,note,status,post,via_public,false
     FROM unblocked s WHERE sender=$1 AND status<>'accepted' AND created >= $2
     AND (status='pending' OR NOT EXISTS (SELECT 1 FROM team_invites t
         WHERE least(t.sender,t.recipient)=least($1,s.recipient)
         AND greatest(t.sender,t.recipient)=greatest($1,s.recipient)
         AND t.status IN ('pending','accepted')))
     ORDER BY created DESC LIMIT 50)
), latest AS (
    SELECT DISTINCT ON (other) * FROM items
    ORDER BY other, (status='declined'), created DESC, id DESC
), visible AS (
    SELECT i.incoming,i.created,jsonb_build_object('id',i.id,'note',i.note,
        'status','pending',
        'tag',u.username,'mascot',p.mascot,'role',p.role,'rankBand',p.rank_band,
        'times',p.times,'vibe',p.vibe,'voice',p.voice) ||
        CASE WHEN t.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('postId',t.id,'post',
            jsonb_build_object('roles',t.roles,'rankBand',t.rank_band)) END AS item
    FROM latest i JOIN account_users u ON u.id=i.other AND u.suspended_at IS NULL
    LEFT JOIN player_cards p ON p.account_id=i.other AND (p.visible OR NOT i.via_public)
    LEFT JOIN team_posts t ON t.id=i.post
)
SELECT jsonb_build_object(
    'incoming',ARRAY(SELECT item FROM visible WHERE incoming ORDER BY created DESC LIMIT 50),
    'outgoing',ARRAY(SELECT item FROM visible WHERE NOT incoming ORDER BY created DESC LIMIT 50),
    'remaining',5-(SELECT count(*) FROM (SELECT 1 FROM team_invites
        WHERE sender=$1 AND created > $3 LIMIT 5) recent))";

async fn respond(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let status = input["status"]
        .as_str()
        .filter(|s| matches!(*s, "accepted" | "declined"))
        .ok_or((400, "Accept or decline the invite."))?;
    let result = sqlx::query(
        "UPDATE team_invites i SET status=$3,decided=$4
         WHERE id=$1 AND recipient=$2 AND status='pending' AND created >= $5
         AND NOT EXISTS (SELECT 1 FROM account_users WHERE id=i.sender AND suspended_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=i.sender)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=$2)",
    )
    .bind(invite_id(input)?)
    .bind(me)
    .bind(status)
    .bind(now)
    .bind(now - EXPIRY)
    .execute(db)
    .await
    .map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err((403, "Only the recipient can answer a pending invite."));
    }
    Ok(json!({"status":status}))
}

// The chat list and the Inbox activity hint must look at the same recent window.
macro_rules! recent_chats {
    () => {
        "WITH connected AS NOT MATERIALIZED (
    SELECT id,sender,recipient,sender_read,recipient_read,coalesce(last_at,decided) AS activity,last_seq,via_public
    FROM team_invites i WHERE status='accepted'
    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=i.recipient)
    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.recipient AND blocked=i.sender)
), recent AS (
    (SELECT id,recipient AS other,sender_read AS seen,activity,last_seq,via_public FROM connected
     WHERE sender=$1 ORDER BY activity DESC,last_seq DESC,id DESC LIMIT 50)
    UNION ALL
    (SELECT id,sender,recipient_read,activity,last_seq,via_public FROM connected
     WHERE recipient=$1 ORDER BY activity DESC,last_seq DESC,id DESC LIMIT 50)
    ORDER BY activity DESC,last_seq DESC,id DESC LIMIT 50
) "
    };
}

const CHATS: &str = concat!(
    recent_chats!(),
    "SELECT jsonb_build_object('id',r.id,'tag',u.username,'mascot',c.mascot,'at',r.activity,
    'text',left(m.body,120),'unread',coalesce(m.sender<>$1 AND m.seq>r.seen,false))
FROM recent r JOIN account_users u ON u.id=r.other AND u.suspended_at IS NULL
LEFT JOIN player_cards c ON c.account_id=r.other AND (c.visible OR NOT r.via_public)
LEFT JOIN LATERAL (SELECT seq,sender,body FROM team_messages WHERE invite=r.id ORDER BY seq DESC LIMIT 1) m ON true
ORDER BY activity DESC,last_seq DESC,r.id DESC LIMIT 50"
);

/// Boolean SQL for the owner's `me` hint: $1 is the account and $2 the oldest live invite time.
/// True when INBOX would list an incoming request or CHATS an unread thread. The chat half
/// only runs without a pending request, and no message text is read.
pub(crate) const INBOX_ACTIVITY: &str = concat!(
    "(EXISTS (SELECT 1 FROM (
        SELECT sender FROM team_invites i WHERE recipient=$1 AND status='pending' AND created >= $2
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=i.recipient)
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.recipient AND blocked=i.sender)
        ORDER BY created DESC LIMIT 50
    ) p JOIN account_users u ON u.id=p.sender AND u.suspended_at IS NULL)
    OR EXISTS (",
    recent_chats!(),
    "SELECT 1 FROM recent r JOIN account_users u ON u.id=r.other AND u.suspended_at IS NULL
        CROSS JOIN LATERAL (SELECT seq,sender FROM team_messages WHERE invite=r.id ORDER BY seq DESC LIMIT 1) m
        WHERE m.sender<>$1 AND m.seq>r.seen))"
);

const ALLOWED: &str = "WITH allowed AS (
    SELECT id FROM team_invites i WHERE id=$1 AND status='accepted' AND $2 IN (sender,recipient)
    AND EXISTS (SELECT 1 FROM account_users WHERE id=i.sender AND suspended_at IS NULL FOR SHARE)
    AND EXISTS (SELECT 1 FROM account_users WHERE id=i.recipient AND suspended_at IS NULL FOR SHARE)
    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=i.recipient)
    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.recipient AND blocked=i.sender)
) ";

async fn chat(
    db: &PgPool,
    op: &str,
    me: &str,
    input: &Value,
    now: i64,
) -> Result<Value, ActionError> {
    let id = invite_id(input)?;
    let denied = (403, "Only accepted teammates can chat.");
    if op == "team_post" {
        let text = input["text"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.contains('\0') && s.chars().count() <= 1000)
            .ok_or((400, "Send 1 to 1000 characters."))?;
        let result = sqlx::query(&format!(
            "{ALLOWED}, sent AS (
                INSERT INTO team_messages(invite,sender,body,sent_at)
                SELECT id,$2,$3,$4 FROM allowed RETURNING invite,seq,sent_at
            ), activity AS (
                UPDATE team_invites i SET last_at=s.sent_at,last_seq=s.seq
                FROM sent s WHERE i.id=s.invite AND i.last_seq<s.seq
            ) SELECT seq FROM sent"
        ))
        .bind(id)
        .bind(me)
        .bind(text)
        .bind(now)
        .fetch_optional(db)
        .await
        .map_err(|e| write_error(e, false))?;
        if result.is_none() {
            return Err(denied.into());
        }
        live::notify(&room(id));
        return Ok(json!({"sent":true}));
    }
    if op == "team_ticket" {
        sqlx::query(&format!("{ALLOWED} SELECT 1 FROM allowed"))
            .bind(id)
            .bind(me)
            .fetch_optional(db)
            .await
            .map_err(|_| DB_ERROR)?
            .ok_or(denied)?;
        return Ok(json!({"ticket":live::ticket(&room(id))}));
    }
    let mut rows: Vec<Value> = sqlx::query_scalar(&format!(
        "{ALLOWED}, recent AS MATERIALIZED (
            SELECT seq,sender,sent_at,body FROM team_messages WHERE invite=$1 AND EXISTS (SELECT 1 FROM allowed)
            ORDER BY seq DESC LIMIT 100
        ), seen AS (
            UPDATE team_invites i SET
                sender_read=CASE WHEN sender=$2 THEN latest ELSE sender_read END,
                recipient_read=CASE WHEN recipient=$2 THEN latest ELSE recipient_read END
            FROM (SELECT max(seq) AS latest FROM recent) r WHERE i.id=$1
            AND (CASE WHEN sender=$2 THEN sender_read ELSE recipient_read END)<latest
        )
        SELECT ARRAY(SELECT jsonb_build_object('author',u.username,'at',m.sent_at,'text',m.body)
            FROM recent m JOIN account_users u ON u.id=m.sender
            ORDER BY m.seq DESC LIMIT 100) FROM allowed"
    ))
    .bind(id)
    .bind(me)
    .fetch_optional(db)
    .await
    .map_err(|_| DB_ERROR)?
    .ok_or(denied)?;
    rows.reverse();
    Ok(json!({"messages":rows}))
}

pub async fn handle(
    db: &PgPool,
    op: &str,
    me: &str,
    input: &Value,
    now: i64,
) -> Result<Value, ActionError> {
    Ok(match op {
        "team_card_get" => json!({
            "card":get(db,me).await.map_err(|_|DB_ERROR)?,
            "matchingOptions":{"languages":LANGUAGES,"regions":REGIONS}
        }),
        "team_card_save" => save(db, me, input, now).await?,
        "team_profile" => profile(db, me, input, now).await?,
        "team_post_create" => create_post(db, me, input, now).await?,
        "team_post_close" => close_post(db, me, input, now).await?,
        "team_posts" => posts(db, me, input, now).await?,
        "team_my_posts" => my_posts(db, me, now).await?,
        "team_chats" => {
            let rows: Vec<Value> = sqlx::query_scalar(CHATS)
                .bind(me)
                .fetch_all(db)
                .await
                .map_err(|_| DB_ERROR)?;
            json!({"chats":rows})
        }
        "team_matches" => matches(db, me, now).await?,
        "team_invite" => return invite(db, me, input, now).await,
        "team_invites" => sqlx::query_scalar(INBOX)
            .bind(me)
            .bind(now - EXPIRY)
            .bind(now - DAY)
            .fetch_one(db)
            .await
            .map_err(|_| DB_ERROR)?,
        "team_respond" => respond(db, me, input, now).await?,
        "team_messages" | "team_post" | "team_ticket" => return chat(db, op, me, input, now).await,
        _ => return Err((404, "Unknown action.").into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_urls_are_canonical_and_site_specific() {
        for (site, url, path) in [
            (
                "instagram",
                "HTTP://WWW.Instagram.COM/Pro.1_/",
                "instagram.com/Pro.1_",
            ),
            (
                "youtube",
                "https://m.youtube.com/@Pro-1",
                "youtube.com/@Pro-1",
            ),
            ("youtube", "https://youtube.com/c/Pro", "youtube.com/c/Pro"),
            (
                "youtube",
                "https://www.youtube.com/channel/UC_ab",
                "youtube.com/channel/UC_ab",
            ),
            (
                "youtube",
                "http://youtube.com/user/Pro/",
                "youtube.com/user/Pro",
            ),
            ("twitch", "https://twitch.tv/pro", "twitch.tv/pro"),
            ("x", "https://m.twitter.com/pro", "x.com/pro"),
            ("x", "https://www.x.com/Pro", "x.com/Pro"),
        ] {
            let canonical = format!("https://{path}");
            assert_eq!(profile_url(site, url).as_ref(), Some(&canonical));
            assert_eq!(profile_url(site, &canonical).as_ref(), Some(&canonical));
            assert!(profile_url("unknown", url).is_none());
        }
        assert_eq!(links(&json!({})), Ok(json!({})));
        for bad in [
            json!(null),
            json!([]),
            json!({"x":2}),
            json!({"twitch":"https://x.com/pro"}),
            json!({"twitter":"https://twitter.com/pro"}),
            json!({"x":""}),
        ] {
            assert!(links(&json!({"links":bad})).is_err());
        }
    }

    #[test]
    fn reject_ambiguous_or_non_profile_urls() {
        for url in [
            "javascript:alert(1)",
            "javascript://instagram.com/name",
            "data://instagram.com/name",
            "ftp://instagram.com/name",
            "//instagram.com/name",
            "instagram.com/name",
            "https://instagram.com.evil.io/name",
            "https://evilinstagram.com/name",
            "https://instagram.com./name",
            "https://www.m.instagram.com/name",
            "https://evil@instagram.com/name",
            "https://instagram.com@evil.io/name",
            "https://instagram.com:443/name",
            "http://instagram.com:80/name",
            "https://instagram.com\\@evil.com/name",
            "https://instagram.com/name\\other",
            "https://instagram.com/name#",
            "https://instagram.com/name?x=1",
            "https://instagram.com/name//",
            "https://instagram.com/name/more",
            "https://instagram.com/",
            "https://instagram.com/.",
            "https://instagram.com/..",
            "https://instagram.com/%2e%2e",
            "https://instagram.com/a%2fb",
            "https://instagrаm.com/name",
            "https://instagram。com/name",
            "https://instagram.com/ｐro",
            "https://instagram.com/name\u{200b}",
            "https://instagram.com/a\u{202e}b",
            "https://insta\tgram.com/name",
            "https://instagram.com/name\n",
        ] {
            assert!(profile_url("instagram", url).is_none(), "{url}");
        }
        for path in [
            "@",
            "user",
            "user/",
            "c//a",
            "channel/..",
            "watch?v=a",
            "shorts/a",
            "pro",
            "@p/a",
        ] {
            assert!(
                profile_url("youtube", &format!("https://youtube.com/{path}")).is_none(),
                "{path}"
            );
        }
    }

    #[test]
    fn achievement_limits() {
        let valid = json!({"achievements":["  Finalist ","🎮".repeat(60),"MVP"]});
        assert_eq!(achievements(&valid).unwrap()[0], "Finalist");
        assert!(achievements(&json!({})).unwrap().is_empty());
        for bad in [
            json!("a"),
            json!(null),
            json!([2]),
            json!(["a", "b", "c", "d"]),
            json!([" "]),
            json!(["a".repeat(61)]),
            json!(["\nabc"]),
            json!(["a\u{2028}b"]),
            json!(["a\u{2029}b"]),
            json!(["a\u{7f}"]),
        ] {
            assert!(achievements(&json!({"achievements":bad})).is_err());
        }
    }

    #[test]
    fn post_choices_are_bounded() {
        let base = json!({"kind":"need_team","game":"moba","roles":ROLES,"rankBand":"high","times":15,
            "note":"🎮".repeat(2000)});
        assert!(!post(&base).unwrap().public, "posts are private by default");
        let mut open = base.clone();
        open["public"] = json!(true);
        assert!(post(&open).unwrap().public);
        open["note"] = json!("Need a flex\r\n\r\nOur achievements\nTop 4");
        assert_eq!(
            post(&open).unwrap().note,
            "Need a flex\n\nOur achievements\nTop 4"
        );
        for (k, v) in [
            ("public", json!("true")),
            ("public", json!(1)),
            ("kind", json!("team")),
            ("game", json!("A!")),
            ("roles", json!([])),
            ("roles", json!(["flex", "flex"])),
            ("roles", json!(["tank"])),
            ("rankBand", json!("pro")),
            ("times", json!(0)),
            ("times", json!(16)),
            ("headline", json!("a".repeat(101))),
            ("headline", json!("a\nb")),
            ("schedule", json!("a".repeat(81))),
            ("schedule", json!("a\nb")),
            ("note", json!("🎮".repeat(2001))),
            ("note", json!("a\t")),
            ("note", json!("a\r")),
        ] {
            let mut p = base.clone();
            p[k] = v;
            assert!(post(&p).is_err(), "{k}");
        }
    }

    #[test]
    fn explore_game_is_optional() {
        for all in [json!({}), json!({"game":null}), json!({"game":""})] {
            assert_eq!(explore_game(&all), Ok(""));
        }
        assert_eq!(explore_game(&json!({"game":"moba"})), Ok("moba"));
        for bad in [json!("A B"), json!(1), json!([]), json!(false)] {
            assert!(explore_game(&json!({"game":bad})).is_err());
        }
    }

    #[test]
    fn require_explicit_card_choices() {
        let base = json!({"game":"tactical-fps","role":"flex","rankBand":"new","times":15,
            "voice":false,"vibe":"casual","mascot":"blue","visible":false});
        assert!(!card(&base).unwrap().visible);
        for key in base.as_object().unwrap().keys() {
            let mut input = base.clone();
            input.as_object_mut().unwrap().remove(key);
            assert!(card(&input).is_err(), "{key}");
        }
        for (key, value) in [
            ("game", json!("A B")),
            ("game", json!("a--b")),
            ("role", json!("tank")),
            ("rankBand", json!("pro")),
            ("times", json!(0)),
            ("times", json!(16)),
            ("times", json!(1.1)),
            ("voice", json!(1)),
            ("vibe", json!("fun")),
            ("mascot", json!("green")),
            ("visible", json!("true")),
        ] {
            let mut input = base.clone();
            input[key] = value;
            assert!(card(&input).is_err(), "{key}");
        }
    }

    #[test]
    fn notes_use_unicode_scalars_and_no_controls_even_at_edges() {
        assert_eq!(note(&json!({})), Ok(""));
        assert_eq!(note(&json!({"note":" Duo? "})), Ok("Duo?"));
        assert!(note(&json!({"note":"🎮".repeat(140)})).is_ok());
        for value in [
            json!("a".repeat(141)),
            json!("a\n"),
            json!("\t"),
            json!("\u{7f}"),
            json!("\0"),
            json!(3),
        ] {
            assert!(note(&json!({"note":value})).is_err());
        }
    }

    #[test]
    fn teammate_rooms_are_distinct_and_bounded() {
        let id = Uuid::new_v4().to_string();
        assert_eq!(room(&id), format!("t:{id}"));
        assert!(room(&id).len() <= 128);
        assert_eq!(invite_id(&json!({"id":id})), Ok(id.as_str()));
        assert!(invite_id(&json!({"id":room(&id)})).is_err());
    }

    #[test]
    fn matching_preferences_are_optional_and_limited_to_the_editor_choices() {
        for (key, choices) in [
            ("preferredRole", ROLES.as_slice()),
            ("language", LANGUAGES),
            ("region", REGIONS),
        ] {
            assert_eq!(preference(&json!({}), key, choices), Ok(None));
            assert_eq!(preference(&json!({key:null}), key, choices), Ok(None));
            for &choice in choices {
                assert_eq!(
                    preference(&json!({key:choice}), key, choices),
                    Ok(Some(choice))
                );
            }
            for invalid in [
                json!(""),
                json!(true),
                json!(123),
                json!([]),
                json!("custom"),
            ] {
                assert!(preference(&json!({key:invalid}), key, choices).is_err());
            }
        }
    }

    #[test]
    fn reasons_only_include_shared_preferences() {
        assert_eq!(
            reasons(1, 5, Some("focused"), true),
            [
                "Same game",
                "Mornings",
                "Evenings",
                "Voice",
                "Focused",
                "Similar rank"
            ]
        );
        assert_eq!(reasons(3, 0, None, false), ["Same game"]);
    }
}
