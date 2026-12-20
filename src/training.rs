//! Browser and account training data and a bounded, opt-in Claude relay.
use super::{JSON, PLAIN, claude, profile_id, response};
use hyper::{Body, Method, Request, Response, StatusCode, body::HttpBody, header::CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{fs, sync::Mutex};
use uuid::Uuid;

// Serialize short read/replace sections only. No lock is held during inference.
static WRITE: Mutex<()> = Mutex::const_new(());

pub async fn account(req: &Request<Body>) -> io::Result<Option<String>> {
    let token = crate::market::session_token(req.headers());
    let Some(db) = crate::market::pool().filter(|_| !token.is_empty()) else {
        return Ok(None);
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_secs() as i64;
    Ok(crate::accounts::resolve(db, token, now)
        .await
        .map_err(io::Error::other)?
        .map(|(id, _)| id))
}

#[derive(Debug, PartialEq)]
enum FirstUse {
    Link(Uuid),
    Create,
}

fn first_use(signed_in: bool, found: bool, browser: Option<Uuid>) -> Option<FirstUse> {
    if !signed_in || found {
        return None;
    }
    Some(browser.map_or(FirstUse::Create, FirstUse::Link))
}

// Query by account_id directly on the hot path. Only a miss needs to try linking.
pub async fn device_query<T, F: Future<Output = Result<Option<T>, sqlx::Error>>>(
    db: &sqlx::PgPool,
    account: Option<&str>,
    browser: Option<Uuid>,
    query: impl Fn() -> F,
) -> io::Result<Option<T>> {
    let result = query().await.map_err(io::Error::other)?;
    let Some(action) = first_use(account.is_some(), result.is_some(), browser) else {
        return Ok(result);
    };
    let id = Uuid::new_v4().to_string();
    let mut linked = false;
    if let FirstUse::Link(browser) = action {
        // Move the claimed row off the browser key and leave its pre-login snapshot
        // there atomically. The cookie never grants access to later account writes.
        let claim = sqlx::query(
            "WITH claimed AS (
               UPDATE player_devices SET account_id=$1,id=$3
               WHERE id=$2 AND account_id IS NULL
                 AND NOT EXISTS (SELECT 1 FROM player_devices WHERE account_id=$1)
               RETURNING profile,training,revision,updated_at
             )
             INSERT INTO player_devices(id,profile,training,revision,updated_at)
             SELECT $2,profile,training,revision,updated_at FROM claimed",
        )
        .bind(account)
        .bind(browser.to_string())
        .bind(&id)
        .execute(db)
        .await;
        match claim {
            Ok(done) => linked = done.rows_affected() == 1,
            Err(e)
                if e.as_database_error()
                    .is_some_and(|e| e.is_unique_violation()) =>
            {
                // A different browser won. Read its record in a fresh snapshot.
                return query().await.map_err(io::Error::other);
            }
            Err(e) => return Err(io::Error::other(e)),
        }
    }
    if !linked {
        sqlx::query("INSERT INTO player_devices(id,account_id) VALUES ($1,$2) ON CONFLICT(account_id) DO NOTHING")
            .bind(id).bind(account).execute(db).await.map_err(io::Error::other)?;
    }
    query().await.map_err(io::Error::other)
}

async fn replace(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let temp = path.with_extension(Uuid::new_v4().to_string());
    let result = async {
        fs::write(&temp, serde_json::to_vec(value)?).await?;
        fs::rename(&temp, path).await
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(temp).await;
    }
    result
}

fn error(status: StatusCode) -> Response<Body> {
    response(
        status,
        PLAIN,
        status.canonical_reason().unwrap_or("Try again"),
    )
}

pub(crate) async fn read_body(req: &mut Request<Body>, limit: usize) -> Result<Value, StatusCode> {
    if req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        != Some(JSON)
    {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = req.body_mut().data().await {
        let data = chunk.map_err(|_| StatusCode::BAD_REQUEST)?;
        if data.len() + bytes.len() > limit {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        bytes.extend_from_slice(&data);
    }
    serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_REQUEST)
}

pub async fn route(mut req: Request<Body>) -> io::Result<Response<Body>> {
    let chat = req.uri().path() == "/api/chat";
    let device = req
        .headers()
        .get("x-aegis-device")
        .and_then(|s| s.to_str().ok())
        .and_then(|s| Uuid::parse_str(s).ok());
    let browser = profile_id(&req);
    if chat && req.method() == Method::POST {
        // Native clients carry a random installation id. It can only access chat.
        let actor = if crate::market::pool().is_some() {
            let Some(id) = account(&req).await? else {
                return Ok(error(StatusCode::UNAUTHORIZED));
            };
            id
        } else if let Some(device) = device {
            format!("mobile-{device}")
        } else if let Some(id) = browser {
            format!("web-{id}")
        } else {
            return Ok(error(StatusCode::UNAUTHORIZED));
        };
        if !claude::configured() {
            return Ok(error(StatusCode::SERVICE_UNAVAILABLE));
        };
        let body = match read_body(&mut req, 32 * 1024).await {
            Ok(v) => v,
            Err(s) => return Ok(error(s)),
        };
        return send(actor, body).await;
    }
    if chat || !matches!(*req.method(), Method::GET | Method::PUT) {
        return Ok(error(StatusCode::METHOD_NOT_ALLOWED));
    }
    let account = account(&req).await?;
    if browser.is_none() && account.is_none() {
        return Ok(error(StatusCode::UNAUTHORIZED));
    }
    let update = if req.method() == Method::PUT {
        match read_body(&mut req, 512 * 1024).await {
            Ok(v) if v["data"].is_object() => Some(v),
            Ok(_) => return Ok(error(StatusCode::BAD_REQUEST)),
            Err(s) => return Ok(error(s)),
        }
    } else {
        None
    };
    if let Some(pool) = crate::market::pool() {
        let id = browser.map(|id| id.to_string());
        let account = account.as_deref();
        let mut doc = if let Some(update) = update {
            let rev = Uuid::new_v4().to_string();
            let changed = device_query(pool, account, browser, || async {
                sqlx::query_scalar::<_, String>(
                    "UPDATE player_devices SET training=$3,revision=$4,updated_at=now()
                     WHERE (account_id=$1 OR ($1 IS NULL AND id=$2 AND account_id IS NULL))
                       AND revision IS NOT DISTINCT FROM $5 RETURNING id",
                )
                .bind(account)
                .bind(&id)
                .bind(&update["data"])
                .bind(&rev)
                .bind(update["revision"].as_str())
                .fetch_optional(pool)
                .await
            })
            .await?;
            if changed.is_none() {
                return Ok(error(StatusCode::CONFLICT));
            }
            json!({"revision":rev})
        } else {
            let record = device_query(pool, account, browser, || async {
                sqlx::query_scalar::<_,Value>(
                    "SELECT jsonb_build_object('revision',revision,'data',training) FROM player_devices
                     WHERE account_id=$1 OR ($1 IS NULL AND id=$2 AND account_id IS NULL)",
                )
                .bind(account).bind(&id).fetch_optional(pool).await
            }).await?;
            let mut current = record.unwrap_or(json!({"revision":null,"data":null}));
            if current["revision"].is_null()
                && account.is_none()
                && let Some(id) = browser
                && std::env::var("AEGIS_LOCAL_HTTP").as_deref() == Ok("1")
                && let Ok(old) = fs::read(format!(".aegis/{id}.training.json")).await
            {
                let old: Value = serde_json::from_slice(&old)?;
                current["data"] = old["data"].clone();
            }
            current
        };
        doc["cloud"] = json!(claude::configured());
        return Ok(response(StatusCode::OK, JSON, serde_json::to_vec(&doc)?));
    }
    let Some(id) = browser else {
        return Ok(error(StatusCode::UNAUTHORIZED));
    };
    let path = format!(".aegis/{id}.training.json");
    let _guard = WRITE.lock().await;
    let mut doc: Value = match fs::read(&path).await {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => json!({"revision":0,"data":null}),
        Err(e) => return Err(e),
    };
    if let Some(mut update) = update {
        if update["revision"] != doc["revision"] {
            return Ok(error(StatusCode::CONFLICT));
        }
        doc["data"] = update["data"].take();
        doc["revision"] = json!(Uuid::new_v4().to_string());
        replace(Path::new(&path), &doc).await?;
        doc["data"] = Value::Null;
    }
    doc["cloud"] = json!(claude::configured());
    Ok(response(StatusCode::OK, JSON, serde_json::to_vec(&doc)?))
}

#[derive(Default, Serialize, Deserialize)]
struct Usage {
    day: i64,
    total: usize,
    actors: HashMap<String, Daily>,
}

#[derive(Default, Serialize, Deserialize)]
struct Daily {
    day: i64,
    threads: HashMap<String, u8>,
}

impl Usage {
    fn reserve(
        &mut self,
        actor: String,
        thread: String,
        now: i64,
        offset: i64,
        cap: usize,
    ) -> bool {
        let utc = now.div_euclid(86400);
        if self.day != utc {
            self.day = utc;
            self.total = 0;
            self.actors.retain(|_, d| d.day >= utc - 1);
        }
        if self.total >= cap {
            return false;
        }
        let local = (now - offset * 60).div_euclid(86400);
        let daily = self.actors.entry(actor).or_default();
        if local > daily.day {
            daily.day = local;
            daily.threads.clear();
        }
        if daily.threads.len() >= 3 && !daily.threads.contains_key(&thread) {
            return false;
        }
        let turns = daily.threads.entry(thread).or_default();
        if *turns >= 6 {
            return false;
        }
        *turns += 1;
        self.total += 1;
        true
    }
}

fn valid_history(messages: &Value) -> bool {
    let Some(list) = messages.as_array() else {
        return false;
    };
    (1..=11).contains(&list.len())
        && list.len() % 2 == 1
        && list.iter().enumerate().all(|(i, m)| {
            let user = i % 2 == 0;
            m.as_object().is_some_and(|o| o.len() == 2)
                && m["role"] == if user { "user" } else { "assistant" }
                && m["content"].as_str().is_some_and(|s| {
                    !s.trim().is_empty() && s.chars().count() <= if user { 500 } else { 1200 }
                })
        })
}

async fn send(actor: String, body: Value) -> io::Result<Response<Body>> {
    let (Some(thread), Some(offset @ -840..=840)) = (
        body["id"].as_str().and_then(|s| Uuid::parse_str(s).ok()),
        body["offset"].as_i64(),
    ) else {
        return Ok(error(StatusCode::BAD_REQUEST));
    };
    let messages = &body["messages"];
    let context = &body["context"];
    if !valid_history(messages) || !context.is_object() || context.to_string().len() > 4096 {
        return Ok(error(StatusCode::BAD_REQUEST));
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_secs() as i64;
    let cap = std::env::var("AEGIS_DAILY_CALLS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(100);
    // Charge attempts before calling the provider, even if it later times out.
    if let Some(db) = crate::market::pool() {
        if !reserve_pg(db, actor, thread.to_string(), now, offset, cap)
            .await
            .map_err(io::Error::other)?
        {
            return Ok(error(StatusCode::TOO_MANY_REQUESTS));
        }
    } else {
        let _guard = WRITE.lock().await;
        let path = Path::new(".aegis/chat-usage.json");
        let mut usage: Usage = match fs::read(path).await {
            Ok(data) => serde_json::from_slice(&data)?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => Usage::default(),
            Err(e) => return Err(e),
        };
        if !usage.reserve(actor, thread.to_string(), now, offset, cap) {
            return Ok(error(StatusCode::TOO_MANY_REQUESTS));
        }
        replace(path, &usage).await?;
    }
    Ok(match claude::reply(messages, context).await {
        Ok(text) => response(StatusCode::OK, JSON, json!({"text":text}).to_string()),
        Err(()) => error(StatusCode::BAD_GATEWAY),
    })
}

async fn reserve_pg(
    db: &sqlx::PgPool,
    actor: String,
    thread: String,
    now: i64,
    offset: i64,
    cap: usize,
) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    let utc = now.div_euclid(86400);
    if cap == 0 {
        return Ok(false);
    }
    let result=sqlx::query("INSERT INTO ai_usage(actor,day,calls) VALUES ('global',$1,1)
        ON CONFLICT(actor) DO UPDATE SET day=$1,calls=CASE WHEN ai_usage.day=$1 THEN ai_usage.calls+1 ELSE 1 END
        WHERE ai_usage.day<>$1 OR ai_usage.calls::bigint<$2")
        .bind(utc).bind(cap as i64).execute(&mut *tx).await?;
    if result.rows_affected() == 0 {
        return Ok(false);
    }
    let mut usage = Usage::default();
    if let Some((day, threads)) =
        sqlx::query_as::<_, (i64, sqlx::types::Json<HashMap<String, u8>>)>(
            "SELECT day,threads FROM ai_usage WHERE actor=$1 FOR UPDATE",
        )
        .bind(&actor)
        .fetch_optional(&mut *tx)
        .await?
    {
        usage.actors.insert(
            actor.clone(),
            Daily {
                day,
                threads: threads.0,
            },
        );
    }
    if !usage.reserve(actor.clone(), thread, now, offset, cap) {
        return Ok(false);
    }
    let daily = &usage.actors[&actor];
    sqlx::query(
        "INSERT INTO ai_usage(actor,day,calls,threads) VALUES ($1,$2,0,$3)
        ON CONFLICT(actor) DO UPDATE SET day=$2,threads=$3",
    )
    .bind(&actor)
    .bind(daily.day)
    .bind(sqlx::types::Json(&daily.threads))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guests_and_existing_accounts_never_claim_a_browser() {
        let browser = Some(Uuid::new_v4());
        assert_eq!(first_use(false, false, browser), None);
        assert_eq!(first_use(false, true, browser), None);
        assert_eq!(first_use(true, true, browser), None);
        assert_eq!(first_use(true, true, None), None);
    }

    #[test]
    fn new_accounts_claim_guest_progress_or_start_empty() {
        let id = Uuid::new_v4();
        assert_eq!(first_use(true, false, Some(id)), Some(FirstUse::Link(id)));
        assert_eq!(first_use(true, false, None), Some(FirstUse::Create));
    }

    #[test]
    fn quota_survives_restart_and_resets_at_local_midnight() {
        let mut u = Usage::default();
        let now = 86400 * 10 + 18 * 3600 + 29 * 60;
        for t in ["a", "b", "c"] {
            assert!(u.reserve("one".into(), t.into(), now, -330, 100));
        }
        let mut u: Usage = serde_json::from_slice(&serde_json::to_vec(&u).unwrap()).unwrap();
        assert!(!u.reserve("one".into(), "d".into(), now, -330, 100));
        for _ in 1..6 {
            assert!(u.reserve("one".into(), "a".into(), now, -330, 100));
        }
        assert!(!u.reserve("one".into(), "a".into(), now, -330, 100));
        assert!(u.reserve("two".into(), "d".into(), now, -330, 100));
        assert!(u.reserve("one".into(), "d".into(), now + 60, -330, 100));
        assert!(!u.reserve("two".into(), "d".into(), now + 60, -330, 10));
    }
    #[test]
    fn bounded_user_text_only() {
        assert!(valid_history(
            &json!([{"role":"user","content":"Next drill?"}])
        ));
        for bad in [
            json!([]),
            json!([{"role":"system","content":"x"}]),
            json!([{"role":"user","content":"x".repeat(501)}]),
            json!([{"role":"user","content":"x","extra":true}]),
        ] {
            assert!(!valid_history(&bad));
        }
    }
}
