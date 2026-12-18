use crate::{JSON, accounts, coaches, limits, live, reports, response, training};
use hyper::{
    Body, Method, Request, Response, StatusCode,
    header::{COOKIE, RETRY_AFTER, SET_COOKIE},
};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{
    io,
    net::IpAddr,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Semaphore;

static DB: OnceLock<PgPool> = OnceLock::new();
static HASHERS: Semaphore = Semaphore::const_new(2);
const DB_ERROR: (u16, &str) = (503, "Service temporarily unavailable.");
type Outcome = Result<Value, (u16, &'static str)>;

pub enum ActionError {
    Problem(u16, &'static str),
    Limited(u64, &'static str),
}

impl From<(u16, &'static str)> for ActionError {
    fn from((code, msg): (u16, &'static str)) -> Self {
        Self::Problem(code, msg)
    }
}

impl ActionError {
    fn response(self) -> Response<Body> {
        match self {
            Self::Problem(code, msg) => problem(code, msg),
            Self::Limited(seconds, msg) => {
                let mut res = problem(429, msg);
                res.headers_mut().insert(RETRY_AFTER, seconds.into());
                res
            }
        }
    }
}

pub fn pool() -> Option<&'static PgPool> {
    DB.get()
}

pub async fn init() -> Result<(), Box<dyn std::error::Error>> {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        eprintln!("No DATABASE_URL. Local training only.");
        return Ok(());
    };
    let max = std::env::var("AEGIS_DB_POOL")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(6u32)
        .clamp(1, 32);
    let pool = PgPoolOptions::new()
        .max_connections(max)
        .acquire_timeout(Duration::from_secs(4))
        .idle_timeout(Duration::from_secs(120))
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET statement_timeout = '5s'")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(&url)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    DB.set(pool).map_err(|_| "Already initialized")?;
    Ok(())
}

// Restricted to local operators with access to the database. Never served over HTTP.
pub async fn admin(cmd: &str, tag: &str) -> Outcome {
    let db = pool().ok_or(DB_ERROR)?;
    if cmd == "pending" {
        let pending:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM coach_profiles c WHERE status='pending' ORDER BY updated LIMIT 100")
            .fetch_all(db).await.map_err(|_|DB_ERROR)?;
        return Ok(json!(pending));
    }
    if matches!(cmd, "approve" | "reject") {
        return coaches::review(db, tag, cmd == "approve").await;
    }
    if !matches!(cmd, "verify" | "unverify") {
        return Err((
            400,
            "Use pending, approve, reject, verify, unverify, reports or resolve.",
        ));
    }
    let verified = cmd == "verify";
    let res = sqlx::query(
        "WITH changed AS (UPDATE account_users SET verified=$1 WHERE username_key=$2 RETURNING id)
        INSERT INTO verification_log(account_id,verified) SELECT id,$1 FROM changed",
    )
    .bind(verified)
    .bind(tag.to_ascii_lowercase())
    .execute(db)
    .await
    .map_err(|_| DB_ERROR)?;
    if res.rows_affected() == 0 {
        return Err((404, "Account not found."));
    }
    Ok(json!({"username":tag,"verified":verified}))
}

async fn user_info(db: &PgPool, name: &str) -> Outcome {
    let verified: bool =
        sqlx::query_scalar("SELECT verified FROM account_users WHERE username_key=$1")
            .bind(name.to_ascii_lowercase())
            .fetch_one(db)
            .await
            .map_err(|_| DB_ERROR)?;
    Ok(json!({"username":name,"verified":verified}))
}

async fn action(
    db: &PgPool,
    body: Value,
    headers: &hyper::HeaderMap,
    peer: IpAddr,
    now: i64,
) -> Result<Value, ActionError> {
    let op = body["action"].as_str().unwrap_or_default();
    let token = session_token(headers);
    let name = body["username"].as_str().unwrap_or_default().trim();
    // Share the existing per-IP and per-session write budget.
    let bucket = match op {
        "report" | "block" | "unblock" => "post",
        _ => op,
    };
    limits::check(bucket, peer, headers, name, token).map_err(|seconds| {
        ActionError::Limited(seconds, "Too many requests. Please try again later.")
    })?;
    if matches!(op, "login" | "register") {
        let _permit = HASHERS
            .try_acquire()
            .map_err(|_| ActionError::Limited(1, "Please retry in a moment."))?;
        let pass = body["password"].as_str().unwrap_or_default();
        let data = if op == "register" {
            accounts::register(db, name, pass, now).await?
        } else {
            accounts::login(db, name, pass, now).await?
        };
        let mut user = user_info(db, name).await?;
        user["token"] = data["token"].clone();
        return Ok(user);
    }
    if op == "logout" {
        accounts::logout(db, token).await.map_err(|_| DB_ERROR)?;
        return Ok(json!({"token":""}));
    }
    let actor = if token.is_empty() {
        None
    } else {
        accounts::resolve(db, token, now)
            .await
            .map_err(|_| DB_ERROR)?
    };
    if op == "browse" {
        let viewer = actor
            .as_ref()
            .map(|(id, name)| (id.as_str(), name.as_str()));
        return Ok(coaches::handle(db, op, viewer, &body, now).await?);
    }
    if op == "me" {
        return match actor {
            Some((_, name)) => Ok(user_info(db, &name).await?),
            None => Ok(Value::Null),
        };
    }
    let (id, name) = actor.ok_or((401, "Sign in to continue."))?;
    if matches!(op, "report" | "block" | "unblock" | "blocks") {
        return Ok(reports::handle(db, op, &id, &body, now).await?);
    }
    if matches!(op, "messages" | "post" | "ticket") {
        let room = body["id"].as_str().unwrap_or_default();
        if op == "post" {
            let text = body["text"].as_str().unwrap_or_default().trim();
            if text.is_empty() || text.chars().count() > 1000 || text.contains('\0') {
                return Err((400, "Send 1 to 1000 characters.").into());
            }
            // Authorize and write in one statement. Distinguish denial from throttling.
            let (allowed, sent): (bool, bool) = sqlx::query_as(
                "WITH allowed AS (
                    SELECT id FROM coach_requests r WHERE id=$1 AND status='accepted'
                    AND (coach_id=$2 OR player_id=$2)
                    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=r.coach_id AND blocked=r.player_id)
                    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker=r.player_id AND blocked=r.coach_id)
                 ), sent AS (
                    INSERT INTO session_messages(room,sender,body,sent_at)
                    SELECT id,$2,$3,$4 FROM allowed
                    WHERE (SELECT count(*) FROM session_messages WHERE sender=$2 AND sent_at > $5)<40
                    RETURNING 1
                 ) SELECT EXISTS(SELECT 1 FROM allowed), EXISTS(SELECT 1 FROM sent)",
            )
            .bind(room).bind(&id).bind(text).bind(now).bind(now-60)
            .fetch_one(db).await.map_err(|_| DB_ERROR)?;
            if !allowed {
                return Err((403, "Messaging isn't available for this session.").into());
            }
            if !sent {
                return Err(ActionError::Limited(
                    60,
                    "Please slow down and retry in a minute.",
                ));
            }
            live::notify(room);
            return Ok(json!({"sent":true}));
        }
        let blocked: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM blocks WHERE blocker=$2
                    AND blocked=CASE WHEN r.coach_id=$2 THEN r.player_id ELSE r.coach_id END)
             FROM coach_requests r WHERE id=$1 AND status='accepted' AND (coach_id=$2 OR player_id=$2)",
        )
        .bind(room).bind(&id).fetch_optional(db).await.map_err(|_| DB_ERROR)?
        .ok_or((403, "Only participants in an accepted session can chat."))?;
        if op == "ticket" {
            return Ok(json!({"ticket":live::ticket(room)}));
        }
        let mut rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('author',u.username,'at',m.sent_at,'text',m.body)
            FROM session_messages m JOIN account_users u ON u.id=m.sender WHERE m.room=$1 ORDER BY m.seq DESC LIMIT 100")
            .bind(room).fetch_all(db).await.map_err(|_|DB_ERROR)?;
        rows.reverse();
        return Ok(json!({"messages":rows,"blocked":blocked}));
    }
    Ok(coaches::handle(db, op, Some((&id, &name)), &body, now).await?)
}

fn problem(status: u16, text: &str) -> Response<Body> {
    response(
        StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        JSON,
        json!({"error":text}).to_string(),
    )
}

pub async fn route(mut req: Request<Body>, peer: IpAddr) -> io::Result<Response<Body>> {
    if req.method() != Method::POST {
        return Ok(problem(405, "Use POST."));
    }
    let Some(db) = pool() else {
        return Ok(problem(503, "Coach services need a connected database."));
    };
    let body = match training::read_body(&mut req, 16384).await {
        Ok(b) => b,
        Err(s) => return Ok(problem(s.as_u16(), "Invalid request.")),
    };
    let headers = req.headers();
    let native = headers.get("x-aegis-client").is_some_and(|v| v == "native");
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_secs() as i64;
    let mut data = match action(db, body, headers, peer, now).await {
        Ok(v) => v,
        Err(err) => return Ok(err.response()),
    };
    let mut cookie = None;
    if !native && let Some(token) = data.as_object_mut().and_then(|o| o.remove("token")) {
        let val = token.as_str().unwrap_or_default();
        let ttl = if val.is_empty() { 0 } else { 2592000 };
        let secure = if std::env::var("AEGIS_LOCAL_HTTP").as_deref() == Ok("1") {
            ""
        } else {
            "; Secure"
        };
        cookie = Some(format!(
            "aegis_session={val}; Path=/api; HttpOnly; SameSite=Strict; Max-Age={ttl}{secure}"
        ));
    }
    let mut res = response(StatusCode::OK, JSON, serde_json::to_vec(&data)?);
    if let Some(value) = cookie {
        res.headers_mut().insert(SET_COOKIE, value.parse().unwrap());
    }
    Ok(res)
}

pub fn session_token(headers: &hyper::HeaderMap) -> &str {
    if headers.get("x-aegis-client").is_some_and(|v| v == "native") {
        headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
    } else {
        headers
            .get(COOKIE)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| {
                s.split(';')
                    .find_map(|p| p.trim().strip_prefix("aegis_session="))
            })
    }
    .unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rate_limit_returns_json_and_retry_seconds() {
        let res = ActionError::Limited(17, "Try later.").response();
        assert_eq!(res.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(res.headers()[RETRY_AFTER], "17");
        assert_eq!(res.headers()[hyper::header::CONTENT_TYPE], JSON);
        let body = hyper::body::to_bytes(res.into_body()).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&body).unwrap(),
            json!({"error":"Try later."})
        );
    }
}
