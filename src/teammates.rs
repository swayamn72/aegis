use crate::{accounts, live, market::ActionError};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;
const DB_ERROR: Fail = (503, "Service temporarily unavailable.");
const DAY: i64 = 86400;
const EXPIRY: i64 = 14 * DAY;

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
            sqlx::query("INSERT INTO games (slug,name) VALUES ($1,$2) ON CONFLICT DO NOTHING")
                .bind(key)
                .bind(name.trim())
                .execute(db)
                .await
        }
        ("game-show" | "game-hide", [key]) if slug(key) => {
            sqlx::query("UPDATE games SET active=$1 WHERE slug=$2")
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
        && matches!(c.role, "entry" | "support" | "flex" | "shotcaller")
        && matches!(c.rank_band, "new" | "mid" | "high" | "top")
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
        "INSERT INTO player_cards (account_id,game,role,rank_band,times,vibe,voice,mascot,visible,updated)
         SELECT $1,slug,$3,$4,$5,$6,$7,$8,$9,$10 FROM games WHERE slug=$2
         AND (active OR (NOT $9 AND EXISTS (
             SELECT 1 FROM player_cards WHERE account_id=$1 AND game=$2)))
         ON CONFLICT (account_id) DO UPDATE SET game=excluded.game, role=excluded.role,
         rank_band=excluded.rank_band, times=excluded.times, vibe=excluded.vibe,
         voice=excluded.voice, mascot=excluded.mascot, visible=excluded.visible, updated=excluded.updated")
        .bind(me).bind(c.game).bind(c.role).bind(c.rank_band).bind(c.times).bind(c.vibe)
        .bind(c.voice).bind(c.mascot).bind(c.visible).bind(now)
        .execute(db).await.map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err((400, "Choose an active game."));
    }
    Ok(json!({"saved":true}))
}

async fn get(db: &PgPool, me: &str) -> Result<Value, sqlx::Error> {
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('game',game,'role',role,'rankBand',rank_band,'times',times,
            'vibe',vibe,'voice',voice,'mascot',mascot,'visible',visible)
         FROM player_cards WHERE account_id=$1",
    )
    .bind(me)
    .fetch_optional(db)
    .await?;
    Ok(row.unwrap_or(Value::Null))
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

fn invite_id(input: &Value) -> Result<&str, Fail> {
    input["id"]
        .as_str()
        .filter(|s| Uuid::parse_str(s).is_ok_and(|id| id.to_string() == *s))
        .ok_or((400, "Choose an invite."))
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
const MATCHES: &str = "WITH me AS (
    SELECT c.*, array_position(ARRAY['new','mid','high','top'],rank_band) AS level
    FROM player_cards c JOIN games g ON g.slug=c.game AND g.active
    WHERE account_id=$1 AND visible
), candidates AS (
    SELECT p.*, abs(me.level-r.n) AS distance, me.times & p.times AS shared,
           CASE WHEN me.vibe=p.vibe THEN p.vibe END AS common, me.voice AND p.voice AS talk
    FROM me CROSS JOIN (VALUES ('new',1),('mid',2),('high',3),('top',4)) r(band,n)
    CROSS JOIN LATERAL (
        SELECT * FROM player_cards WHERE visible AND game=me.game AND rank_band=r.band
        AND account_id<>$1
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
), best AS (
    SELECT *, CASE distance WHEN 0 THEN 40 WHEN 1 THEN 25 WHEN 2 THEN 5 ELSE 0 END
        + least(45,15*bit_count(shared::int::bit(4))) + 10*(common IS NOT NULL)::int + 5*talk::int AS score
    FROM candidates ORDER BY score DESC, updated DESC, account_id DESC LIMIT 20
)
SELECT ARRAY(SELECT jsonb_build_object('tag',u.username,'role',p.role,'rankBand',p.rank_band,
    'mascot',p.mascot,'times',p.times,'vibe',p.vibe,'voice',p.voice,'score',p.score,
    'distance',p.distance,'shared',p.shared,'common',p.common,'talk',p.talk)
    FROM best p JOIN account_users u ON u.id=p.account_id
    ORDER BY p.score DESC,p.updated DESC,p.account_id DESC LIMIT 20) FROM me";

async fn matches(db: &PgPool, me: &str, now: i64) -> Res {
    let mut rows: Vec<Value> = sqlx::query_scalar(MATCHES)
        .bind(me)
        .bind(now - EXPIRY)
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?
        .ok_or((403, "Show your card in an active game to see matches."))?;
    for row in &mut rows {
        row["reasons"] = json!(reasons(
            row["distance"].as_i64().ok_or(DB_ERROR)? as i32,
            row["shared"].as_i64().ok_or(DB_ERROR)? as i16,
            row["common"].as_str(),
            row["talk"] == true
        ));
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
    let id = Uuid::new_v4().to_string();
    let result = sqlx::query(
        "INSERT INTO team_invites (id,sender,recipient,note,created)
         SELECT $1,$2,u.id,$4,$5 FROM account_users u
         JOIN player_cards p ON p.account_id=u.id AND p.visible
         JOIN player_cards mine ON mine.account_id=$2 AND mine.visible AND mine.game=p.game
         JOIN games g ON g.slug=p.game AND g.active
         WHERE u.username_key=$3 AND u.id<>$2
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=u.id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=u.id AND blocked=$2)",
    )
    .bind(&id)
    .bind(me)
    .bind(tag.to_ascii_lowercase())
    .bind(note(input)?)
    .bind(now)
    .execute(db)
    .await
    .map_err(|e| write_error(e, true))?;
    if result.rows_affected() == 0 {
        return Err((403, "This player isn't available.").into());
    }
    Ok(json!({"id":id}))
}

// A declined invite looks pending to its sender until expiry. Never expose
// account IDs or the decision timestamp through the inbox.
const INBOX: &str = "WITH unblocked AS NOT MATERIALIZED (
    SELECT * FROM team_invites i
    WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.sender AND blocked=i.recipient)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=i.recipient AND blocked=i.sender)
), items AS (
    (SELECT id,sender AS other,created,note,status,true AS incoming FROM unblocked
     WHERE recipient=$1 AND status='pending' AND created >= $2
     ORDER BY created DESC LIMIT 50)
    UNION ALL
    (SELECT id,sender,created,note,status,false FROM unblocked
     WHERE recipient=$1 AND status='accepted' ORDER BY created DESC LIMIT 50)
    UNION ALL
    (SELECT id,recipient,created,note,status,false
     FROM unblocked WHERE sender=$1 AND (status='accepted' OR created >= $2)
     ORDER BY created DESC LIMIT 50)
), latest AS (
    SELECT DISTINCT ON (other) * FROM items
    ORDER BY other, (status='declined'), created DESC, id DESC
), visible AS (
    SELECT i.incoming,i.created,jsonb_build_object('id',i.id,'note',i.note,
        'status',CASE WHEN i.status='declined' THEN 'pending' ELSE i.status END,
        'tag',u.username,'mascot',p.mascot,'role',p.role,'rankBand',p.rank_band,
        'times',p.times,'vibe',p.vibe,'voice',p.voice) AS item
    FROM latest i JOIN account_users u ON u.id=i.other JOIN player_cards p ON p.account_id=i.other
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

const ALLOWED: &str = "WITH allowed AS (
    SELECT id FROM team_invites i WHERE id=$1 AND status='accepted' AND $2 IN (sender,recipient)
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
            "{ALLOWED} INSERT INTO team_messages(invite,sender,body,sent_at)
            SELECT id,$2,$3,$4 FROM allowed"
        ))
        .bind(id)
        .bind(me)
        .bind(text)
        .bind(now)
        .execute(db)
        .await
        .map_err(|e| write_error(e, false))?;
        if result.rows_affected() == 0 {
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
        "{ALLOWED}
        SELECT ARRAY(SELECT jsonb_build_object('author',u.username,'at',m.sent_at,'text',m.body)
            FROM team_messages m JOIN account_users u ON u.id=m.sender
            WHERE m.invite=a.id ORDER BY m.seq DESC LIMIT 100) FROM allowed a"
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
        "team_card_get" => json!({"card":get(db,me).await.map_err(|_|DB_ERROR)?}),
        "team_card_save" => save(db, me, input, now).await?,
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

// The account exporter can seek each collection independently. Only include
// notes and chat authored by the exporter, and mask outgoing silent declines.
#[allow(dead_code)] // Wired by the account export integration.
pub async fn export(db: &PgPool, id: &str) -> Result<Value, sqlx::Error> {
    export_page(db, id, Some(""), Some(0)).await
}

pub async fn export_page(
    db: &PgPool,
    id: &str,
    after: Option<&str>,
    seq: Option<i64>,
) -> Result<Value, sqlx::Error> {
    let invites: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',i.id,'tag',u.username,'incoming',i.recipient=$1,
            'note',CASE WHEN sender=$1 THEN note END,'created',created,
            'status',CASE WHEN status='accepted' OR (recipient=$1 AND status='declined') THEN status
                WHEN created < floor(extract(epoch FROM now()))::bigint - 1209600 THEN 'expired'
                ELSE 'pending' END)
         FROM ((SELECT * FROM team_invites WHERE sender=$1 AND id>$2 ORDER BY id LIMIT 101)
            UNION ALL (SELECT * FROM team_invites WHERE recipient=$1 AND id>$2 ORDER BY id LIMIT 101)) i
         JOIN account_users u ON u.id=CASE WHEN i.sender=$1 THEN i.recipient ELSE i.sender END
         ORDER BY i.id LIMIT 101")
        .bind(id).bind(after).fetch_all(db).await?;
    let messages: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('seq',seq::text,'invite',invite,'text',body,'at',sent_at)
         FROM team_messages WHERE sender=$1 AND seq>$2 ORDER BY seq LIMIT 101",
    )
    .bind(id)
    .bind(seq)
    .fetch_all(db)
    .await?;
    let next = (invites.len() > 100 || messages.len() > 100).then(|| {
        json!({
            "invites":(invites.len()>100).then(||&invites[99]["id"]),
            "messages":(messages.len()>100).then(||&messages[99]["seq"])
        })
    });
    Ok(
        json!({"card":get(db,id).await?,"invites":&invites[..invites.len().min(100)],
        "messages":&messages[..messages.len().min(100)],"next":next}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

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
