use crate::{
    JSON, accounts, coaches, limits, live, payments, player_profile, reports, response, training,
};
use hyper::{
    Body, Method, Request, Response, StatusCode,
    header::{COOKIE, RETRY_AFTER, SET_COOKIE},
};
use serde_json::{Value, json};
use sqlx::{Connection, PgConnection, PgPool, migrate::Migrator, postgres::PgPoolOptions};
use std::{
    env, io,
    net::IpAddr,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Semaphore;

static DB: OnceLock<PgPool> = OnceLock::new();
static MIGRATOR: Migrator = sqlx::migrate!();
static HASHERS: Semaphore = Semaphore::const_new(2);
pub(crate) const DB_ERROR: (u16, &str) = (503, "Service temporarily unavailable.");
type Outcome = Result<Value, (u16, &'static str)>;

pub enum ActionError {
    Capacity(String),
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
            Self::Capacity(msg) => problem(409, &msg),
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

fn auto_migrate(value: Result<String, env::VarError>) -> Result<bool, &'static str> {
    match value.as_deref() {
        Ok("1") | Err(env::VarError::NotPresent) => Ok(true),
        Ok("0") => Ok(false),
        _ => Err("AEGIS_AUTO_MIGRATE must be 0 or 1."),
    }
}

fn pool_settings(size: Option<&str>, timeout: Option<&str>) -> (u32, Duration) {
    let max = size
        .and_then(|s| s.parse().ok())
        .unwrap_or(6u32)
        .clamp(1, 32);
    let seconds = timeout
        .and_then(|s| s.parse().ok())
        .unwrap_or(4u64)
        .clamp(1, 60);
    (max, Duration::from_secs(seconds))
}

pub async fn migrate() -> Result<(), Box<dyn std::error::Error>> {
    let url =
        env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required for aegis migrate.")?;
    let mut conn = PgConnection::connect(&url).await?;
    MIGRATOR.run(&mut conn).await?;
    conn.close().await?;
    Ok(())
}

fn schema_current(rows: &[(i64, bool, Vec<u8>)]) -> bool {
    MIGRATOR
        .iter()
        .filter(|m| m.migration_type.is_up_migration())
        .map(|m| (m.version, true, m.checksum.as_ref()))
        .eq(rows.iter().map(|(v, ok, sum)| (*v, *ok, sum.as_slice())))
}

async fn verify_schema(pool: &PgPool) -> Result<(), String> {
    // One extra row detects a newer schema without loading unbounded history.
    let rows = sqlx::query_as(
        "SELECT version, success, checksum FROM _sqlx_migrations ORDER BY version LIMIT $1",
    )
    .bind(MIGRATOR.iter().len() as i64 + 1)
    .fetch_all(pool)
    .await
    .map_err(|e| {
        format!("Cannot read _sqlx_migrations. Check 'aegis migrate' and SELECT grants. {e}")
    })?;
    if !schema_current(&rows) {
        let latest = MIGRATOR.iter().next_back().map_or(0, |m| m.version);
        return Err(format!(
            "Schema mismatch. Expected successful migrations through version {latest} with matching checksums. Check the release and run 'aegis migrate' as owner."
        ));
    }
    Ok(())
}

pub async fn init() -> Result<(), Box<dyn std::error::Error>> {
    let auto = auto_migrate(env::var("AEGIS_AUTO_MIGRATE"))?;
    let url = match env::var("DATABASE_URL") {
        Ok(url) => url,
        Err(env::VarError::NotPresent) if auto => {
            eprintln!("No DATABASE_URL. Local training only.");
            return Ok(());
        }
        Err(_) => return Err("A valid DATABASE_URL is required to verify the schema.".into()),
    };
    let (max, timeout) = pool_settings(
        env::var("AEGIS_DB_POOL").ok().as_deref(),
        env::var("AEGIS_DB_ACQUIRE_TIMEOUT_SECS").ok().as_deref(),
    );
    let pool = PgPoolOptions::new()
        .max_connections(max)
        .acquire_timeout(timeout)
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
    if auto {
        MIGRATOR.run(&pool).await?;
    } else {
        verify_schema(&pool).await?;
    }
    DB.set(pool).map_err(|_| "Already initialized")?;
    Ok(())
}

// Restricted to local operators with access to the database. Never served over HTTP.
pub async fn admin(cmd: &str, args: &[String]) -> Outcome {
    let db = pool().ok_or(DB_ERROR)?;
    if matches!(cmd, "games" | "game-add" | "game-hide" | "game-show") {
        return crate::teammates::admin(db, cmd, args).await;
    }
    let tag = args.first().map(String::as_str).unwrap_or_default();
    if cmd == "pending" {
        let pending:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM coach_profiles c WHERE pro_status='pending' ORDER BY pro_applied_at,account_id LIMIT 100")
            .fetch_all(db).await.map_err(|_|DB_ERROR)?;
        return Ok(json!(pending));
    }
    match cmd {
        "staff" if args.is_empty() || (args.len() == 1 && accounts::valid_username(tag)) => {
            crate::staff::admin(db, cmd, tag).await
        }
        "staff-add" | "staff-remove" if args.len() == 1 && accounts::valid_username(tag) => {
            crate::staff::admin(db, cmd, tag).await
        }
        "approve" | "reject" | "pro-approve" | "pro-reject" | "verify" | "unverify" => {
            crate::staff::admin(db, cmd, tag).await
        }
        _ => Err((
            400,
            "Use staff, staff-add TAG, staff-remove TAG, pending, pro-approve, pro-reject, approve, reject, verify, unverify, reports, resolve, games, game-add, game-hide or game-show.",
        )),
    }
}

// main passes only the ID to the existing resolve entry point.
pub(crate) fn resolve_outcome() -> Result<String, (u16, &'static str)> {
    let mut args = env::args().skip(3);
    let outcome = args.next().unwrap_or_else(|| "dismissed".into());
    if args.next().is_some() || !matches!(outcome.as_str(), "upheld" | "dismissed") {
        return Err((400, "Use resolve ID [upheld|dismissed]."));
    }
    Ok(outcome)
}

// Fixed windows like the other in-process buckets, keyed by resolved
// account so opening multiple sessions cannot multiply the allowance.
fn checkout_limit(id: &str, now: i64) -> Result<(), ActionError> {
    account_limit(id, now, false)
}

fn account_limit(id: &str, now: i64, waitlist: bool) -> Result<(), ActionError> {
    use std::{
        collections::HashMap,
        sync::{LazyLock, Mutex},
    };
    type Windows = HashMap<String, (i64, u8)>;
    static CHECKOUT: LazyLock<Mutex<Windows>> = LazyLock::new(Mutex::default);
    static WAITLIST: LazyLock<Mutex<Windows>> = LazyLock::new(Mutex::default);
    let (bucket, duration, limit, message) = if waitlist {
        (
            &WAITLIST,
            3600,
            20,
            "Too many waitlist requests. Please try again later.",
        )
    } else {
        (
            &CHECKOUT,
            600,
            10,
            "Too many checkouts. Please try again later.",
        )
    };
    let mut windows = bucket.lock().unwrap_or_else(|e| e.into_inner());
    let limited = |seconds| ActionError::Limited(seconds, message);
    if windows.len() >= 8192 && !windows.contains_key(id) {
        windows.retain(|_, (end, _)| *end > now);
        if windows.len() >= 8192 {
            return Err(limited(60));
        }
    }
    let window = windows.entry(id.into()).or_default();
    if window.0 <= now {
        *window = (now + duration, 0);
    }
    if window.1 >= limit {
        return Err(limited((window.0 - now) as u64));
    }
    window.1 += 1;
    Ok(())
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
    let native = headers.get("x-aegis-client").is_some_and(|v| v == "native");
    let name = body["username"].as_str().unwrap_or_default().trim();
    let birth = body["birthDate"].as_str().unwrap_or_default();
    // Share the existing per-IP and per-session write budget.
    let bucket = match op {
        "booking_settings" | "waitlist_join" | "waitlist_leave" | "notices_seen" => "post",
        "notices" | "player_profile" | "support_decisions" | "faces" => "read",
        "player_profile_save" | "availability_save" | "mascot_save" | "photo_remove" => "post",
        "checkout_start" => "checkout",
        "checkout_confirm" | "checkout_fake" | "payout_request" | "staff_payout" => "post",
        "checkout_status" | "staff_payouts" | "earnings" | "receipt" | "payment_history"
        | "staff_recon" | "staff_export" => "read",
        "staff_reconcile" => "post",
        "staff_payment" | "staff_dispute_chat" | "staff_pro_review" | "staff_verify"
        | "staff_listing" | "staff_resolve" | "staff_suspend" | "staff_unsuspend" => "post",
        "staff_overview" | "staff_accounts" | "staff_account" | "staff_reports" | "staff_pros"
        | "staff_log" | "staff_payments" => "read",
        "recover" | "refresh" | "google_start" | "reset_email" => "login",
        "google_register" => "register",
        "google_unlink" | "push_register" | "push_unregister" => "post",
        "offer" | "offer_pause" | "offer_delete" | "pro_apply" | "unit" => "post",
        "recovery_regenerate" | "device_revoke" | "logout_all" => "post",
        "team_card_save" | "team_invite" | "team_respond" | "team_post" | "team_post_create"
        | "team_post_close" => "post",
        "problem" | "problem_response" | "report" | "block" | "unblock" | "review" | "export"
        | "delete_account" | "confirm_age" => "post",
        _ => op,
    };
    let key = accounts::attempt_key(op, name, &body);
    limits::check(bucket, peer, headers, &key, token).map_err(|seconds| {
        ActionError::Limited(seconds, "Too many requests. Please try again later.")
    })?;
    if op == "refresh" {
        return Ok(accounts::refresh(db, &body, native, now).await?);
    }
    if matches!(op, "login" | "register" | "recover") {
        let _permit = HASHERS
            .try_acquire()
            .map_err(|_| ActionError::Limited(1, "Please retry in a moment."))?;
        return accounts::sign_in(db, op, &body, native, now).await;
    }
    if op == "logout" {
        return Ok(accounts::logout(db, token, native, now).await?);
    }
    if op == "google_options" {
        let mut options = crate::google::options();
        options["resetEmail"] = crate::mail::ready().into();
        return Ok(options);
    }
    if op == "reset_email" {
        return accounts::email_code(db, &body, now).await;
    }
    if op == "faces" {
        return Ok(crate::faces::faces(db, &body).await?);
    }
    if op == "google_register" {
        let _permit = HASHERS
            .try_acquire()
            .map_err(|_| ActionError::Limited(1, "Please retry in a moment."))?;
        return crate::google::register(db, &body, native, now).await;
    }
    let actor = if token.is_empty() {
        None
    } else {
        accounts::resolve(db, token, now)
            .await
            .map_err(|_| DB_ERROR)?
    };
    if actor.is_none() && matches!(op, "browse" | "detail") {
        let data = coaches::handle(db, op, None, &body, now).await?;
        return Ok(payments::decorate(db, op, None, &body, data).await?);
    }
    if op == "me" {
        let Some((id, user)) = actor else {
            return Ok(Value::Null);
        };
        // Owner-only presentation hints. Do not load a full booking history for a dashboard link.
        let mut me = json!(user);
        let (mascot, photo, pro, inbox): (Option<String>, Option<String>, bool, bool) =
            sqlx::query_as(&format!(
                "SELECT (SELECT mascot FROM player_profiles WHERE account_id=$1),
             (SELECT id FROM account_photos WHERE account_id=$1),
             EXISTS (SELECT 1 FROM coach_profiles WHERE account_id=$1 AND pro_status='approved'),
             CASE WHEN $3 THEN {} ELSE false END",
                crate::teammates::INBOX_ACTIVITY
            ))
            .bind(id)
            .bind(now - crate::teammates::EXPIRY)
            .bind(user.adult)
            .fetch_one(db)
            .await
            .map_err(|_| DB_ERROR)?;
        if let Some(mascot) = mascot {
            me["mascot"] = mascot.into();
        }
        if let Some(photo) = photo {
            me["photo"] = photo.into();
        }
        if pro {
            me["pro"] = true.into();
        }
        if inbox {
            me["inboxActivity"] = true.into();
        }
        if user.adult && payments::payments_mode() != payments::Mode::Off {
            me["payments"] = payments::mode().into();
            me["paymentProvider"] = payments::provider_name().into();
        }
        return Ok(me);
    }
    if op == "google_start" {
        let _permit = HASHERS
            .try_acquire()
            .map_err(|_| ActionError::Limited(1, "Please retry in a moment."))?;
        let actor = actor
            .as_ref()
            .map(|(id, user)| (id.as_str(), user.username.as_str(), token));
        return crate::google::start(db, &body, actor, native, now).await;
    }
    if op == "google_finish" {
        let actor = actor.as_ref().map(|(id, _)| (id.as_str(), token));
        return crate::google::finish(db, &body, actor, native, now).await;
    }
    if op == "explore_posts" {
        let viewer = actor.as_ref().map(|(id, _)| id.as_str());
        return Ok(crate::teammates::explore_posts(db, viewer, &body, now).await?);
    }
    if op == "games" {
        return Ok(crate::teammates::games(db).await?);
    }
    if op.starts_with("staff_") {
        let (id, _) = actor
            .filter(|(_, user)| user.staff && user.adult && crate::staff::web(headers))
            .ok_or(crate::staff::DENIED)?;
        if matches!(
            op,
            "staff_overview"
                | "staff_accounts"
                | "staff_account"
                | "staff_reports"
                | "staff_pros"
                | "staff_log"
        ) {
            coaches::reveal_due(db, now, 32)
                .await
                .map_err(|_| DB_ERROR)?;
        }
        return Ok(crate::staff::handle(db, &id, op, &body).await?);
    }
    let (id, user) = actor.ok_or((401, "Sign in to continue."))?;
    if !user.adult && !matches!(op, "export" | "delete_account" | "confirm_age") {
        return Err((403, "Confirm your age to continue.").into());
    }
    if op.starts_with("push_") {
        return Ok(crate::push::handle(db, op, &id, token, &body, now).await?);
    }
    if op == "confirm_age" {
        return Ok(accounts::confirm_age(db, &id, birth, now).await?);
    }
    if payments::payments_mode() != payments::Mode::Off {
        match op {
            "earnings" => return Ok(payments::records::earnings(db, &id, &body, now).await?),
            "payment_history" => return Ok(payments::records::history(db, &id, &body).await?),
            "receipt" => {
                return Ok(
                    payments::records::receipt(db, &id, &body, crate::staff::web(headers)).await?,
                );
            }
            _ => {}
        }
    }
    if payments::payments_mode() != payments::Mode::Off
        && matches!(
            op,
            "checkout_start"
                | "checkout_confirm"
                | "checkout_status"
                | "checkout_fake"
                | "payout_request"
        )
    {
        if bucket == "checkout" {
            checkout_limit(&id, now)?;
        }
        return Ok(payments::handle(db, op, &id, &body, now).await?);
    }
    if op == "waitlist_join" {
        account_limit(&id, now, true)?;
    }
    let name = user.username;
    if op == "availability_save" {
        return Ok(coaches::save_availability(db, &id, &name, &body, now).await?);
    }
    if op == "export" {
        return Ok(accounts::export(db, &id, &body).await?);
    }
    if op == "support_decisions" {
        return Ok(crate::staff::support_decisions(db, &id, &body).await?);
    }
    if op == "player_profile" {
        return Ok(player_profile::get(db, &id, &name).await?);
    }
    if op == "mascot_save" {
        return Ok(crate::faces::choose(db, &id, &body).await?);
    }
    if op == "photo_remove" {
        return Ok(crate::faces::remove(db, &id).await?);
    }
    if op == "player_profile_save" {
        return Ok(player_profile::save(db, &id, &name, &body).await?);
    }
    if matches!(
        op,
        "recovery_status" | "devices" | "device_revoke" | "logout_all"
    ) {
        return Ok(accounts::safety(db, &id, token, &body, now).await?);
    }
    if matches!(
        op,
        "delete_account" | "recovery_regenerate" | "google_unlink"
    ) {
        let _permit = HASHERS
            .try_acquire()
            .map_err(|_| ActionError::Limited(1, "Please retry in a moment."))?;
        return accounts::password_action(db, &id, &name, token, &body, now).await;
    }
    if matches!(
        op,
        "problem" | "problem_response" | "report" | "block" | "unblock" | "blocks"
    ) {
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
                    SELECT id FROM coach_requests r WHERE id=$1 AND status='accepted' AND (expires IS NULL OR expires>$4)
                    AND (coach_id=$2 OR player_id=$2)
                    AND EXISTS (SELECT 1 FROM account_users WHERE username_key IS NOT NULL
                        AND suspended_at IS NULL AND id=CASE WHEN r.coach_id=$2 THEN r.player_id ELSE r.coach_id END FOR SHARE)
                    AND EXISTS (SELECT 1 FROM account_users WHERE id=$2 AND suspended_at IS NULL FOR SHARE)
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
        let (blocked, read_only): (bool, bool) = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM blocks WHERE blocker=$2 AND blocked=u.id),
                    r.status<>'accepted' OR coalesce(r.expires <= extract(epoch from now()),false) OR u.username_key IS NULL OR u.suspended_at IS NOT NULL
             FROM coach_requests r JOIN account_users u
               ON u.id=CASE WHEN r.coach_id=$2 THEN r.player_id ELSE r.coach_id END
             WHERE r.id=$1 AND r.status IN ('accepted','cancelled','expired','completed') AND (coach_id=$2 OR player_id=$2)",
        )
        .bind(room).bind(&id).fetch_optional(db).await.map_err(|_| DB_ERROR)?
        .ok_or((403, "Only participants in an accepted session can chat."))?;
        if op == "ticket" {
            if read_only {
                return Err((403, "This session is read only.").into());
            }
            return Ok(json!({"ticket":live::ticket(room)}));
        }
        let mut rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('author',u.username,'at',m.sent_at,'text',m.body)
            FROM session_messages m JOIN account_users u ON u.id=m.sender WHERE m.room=$1 ORDER BY m.seq DESC LIMIT 100")
            .bind(room).fetch_all(db).await.map_err(|_|DB_ERROR)?;
        rows.reverse();
        return Ok(json!({"messages":rows,"blocked":blocked,"readOnly":read_only}));
    }
    if op.starts_with("team_") {
        return crate::teammates::handle(db, op, &id, &body, now).await;
    }
    let data = match coaches::handle(db, op, Some((&id, &name)), &body, now).await {
        Err((409, msg)) if payments::rules::loss(msg).is_some() => {
            let tag:String=match op {
                "respond"=>name,
                "request"=>sqlx::query_scalar("SELECT username FROM coach_profiles WHERE account_id=$1")
                    .bind(body["coachId"].as_str().map(str::trim)).fetch_one(db).await.map_err(|_|DB_ERROR)?,
                _=>sqlx::query_scalar("SELECT username FROM coach_profiles p JOIN coach_requests r ON r.coach_id=p.account_id WHERE r.id=$1")
                    .bind(body["id"].as_str().map(str::trim)).fetch_one(db).await.map_err(|_|DB_ERROR)?,
            };
            return Err(ActionError::Capacity(format!("@{tag} {msg}")));
        }
        result => result?,
    };
    Ok(payments::decorate(db, op, Some(&id), &body, data).await?)
}

pub(crate) fn problem(status: u16, text: &str) -> Response<Body> {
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

    #[test]
    fn auto_migration_defaults_on_and_rejects_typos() {
        assert_eq!(auto_migrate(Err(env::VarError::NotPresent)), Ok(true));
        assert_eq!(auto_migrate(Ok("1".into())), Ok(true));
        assert_eq!(auto_migrate(Ok("0".into())), Ok(false));
        assert!(auto_migrate(Ok("off".into())).is_err());
        assert!(auto_migrate(Ok(String::new())).is_err());
    }

    #[test]
    fn pool_defaults_and_bounds() {
        let defaults = (6, Duration::from_secs(4));
        assert_eq!(pool_settings(None, None), defaults);
        assert_eq!(pool_settings(Some("bad"), Some("-1")), defaults);
        assert_eq!(
            pool_settings(Some("4"), Some("8")),
            (4, Duration::from_secs(8))
        );
        assert_eq!(
            pool_settings(Some("0"), Some("0")),
            (1, Duration::from_secs(1))
        );
        assert_eq!(
            pool_settings(Some("33"), Some("61")),
            (32, Duration::from_secs(60))
        );
    }

    #[test]
    fn schema_requires_exact_successful_history() {
        let mut rows: Vec<_> = MIGRATOR
            .iter()
            .filter(|m| m.migration_type.is_up_migration())
            .map(|m| (m.version, true, m.checksum.to_vec()))
            .collect();
        assert!(schema_current(&rows));
        assert!(!schema_current(&[]));
        assert!(!schema_current(&rows[..rows.len() - 1]));
        assert!(!schema_current(&rows[1..]));
        rows.push((i64::MAX, true, vec![]));
        assert!(!schema_current(&rows));
        rows.pop();
        rows[0].1 = false;
        assert!(!schema_current(&rows));
        rows[0].1 = true;
        rows[0].2.clear();
        assert!(!schema_current(&rows));
    }

    #[test]
    fn checkout_limits_follow_the_account_for_ten_minutes() {
        for _ in 0..10 {
            assert!(checkout_limit("payer", 100).is_ok());
        }
        assert!(matches!(
            checkout_limit("payer", 699),
            Err(ActionError::Limited(1, _))
        ));
        assert!(checkout_limit("other", 699).is_ok());
        assert!(checkout_limit("payer", 700).is_ok());
    }

    #[test]
    fn waitlist_limit_is_separate_from_checkout() {
        for _ in 0..20 {
            assert!(account_limit("waiting", 100, true).is_ok());
        }
        assert!(matches!(
            account_limit("waiting", 101, true),
            Err(ActionError::Limited(3599, _))
        ));
        assert!(checkout_limit("waiting", 101).is_ok());
        assert!(account_limit("waiting", 3700, true).is_ok());
    }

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
