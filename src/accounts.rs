use crate::market::ActionError;
use std::sync::OnceLock;

use argon2::Argon2;
use argon2::password_hash::rand_core::{OsRng, RngCore};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use tokio::task::spawn_blocking;
use uuid::Uuid;

type Outcome = Result<Value, (u16, &'static str)>;

const SESSION_SECS: i64 = 30 * 86_400;
/// How long a Google confirmation stands in for the password.
pub(crate) const GOOGLE_CONFIRM_SECS: i64 = 10 * 60;
const IDLE_SECS: i64 = 60 * 86_400;
const FAMILY_SECS: i64 = 180 * 86_400;
const MAX_FAILURES: i32 = 5;
const COOLDOWN_SECS: i64 = 15 * 60;

pub(crate) const FAILED: (u16, &str) = (500, "Something went wrong. Please try again.");
const WRONG_LOGIN: (u16, &str) = (401, "Wrong username or password.");
const WRONG_CODE: (u16, &str) = (401, "That code didn't work.");
pub(crate) const SUSPENDED: (u16, &str) = (403, "This account is suspended. Contact support.");
pub(crate) const SIGN_IN: (u16, &str) = (401, "Sign in to continue.");
const BAD_BIRTH_DATE: (u16, &str) = (400, "Enter a valid date of birth.");
/// The Terms and Privacy notice version shown at sign-up (web/terms.html, web/privacy.html).
pub const TERMS_VERSION: &str = "2026-12-23";
pub(crate) const NEED_TERMS: (u16, &str) = (
    400,
    "Agree to the Terms and Privacy notice to create an account.",
);
const BAD_EMAIL: (u16, &str) = (400, "Enter a valid email address.");
const UNDERAGE: (u16, &str) = (403, "Aegis accounts are for players 18 and older.");

#[derive(serde::Serialize)]
pub struct User {
    pub username: String,
    verified: bool,
    pub adult: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub staff: bool,
}

pub(crate) fn user_info(username: String, verified: bool, adult: bool) -> User {
    User {
        username,
        verified,
        adult,
        staff: false,
    }
}

fn days_before_year(year: i64) -> i64 {
    let y = year - 1;
    365 * y + y / 4 - y / 100 + y / 400
}

fn month_lengths(year: i64) -> [i64; 12] {
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let feb = if leap { 29 } else { 28 };
    [31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
}

pub(crate) fn require_adult(birth: &str, now: i64) -> Result<(), (u16, &'static str)> {
    if birth.len() != 10
        || !birth.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
    {
        return Err(BAD_BIRTH_DATE);
    }
    let year: i64 = birth[..4].parse().map_err(|_| BAD_BIRTH_DATE)?;
    let month: usize = birth[5..7].parse().map_err(|_| BAD_BIRTH_DATE)?;
    let day: i64 = birth[8..].parse().map_err(|_| BAD_BIRTH_DATE)?;
    if year < 1900
        || !(1..=12).contains(&month)
        || !(1..=month_lengths(year)[month - 1]).contains(&day)
    {
        return Err(BAD_BIRTH_DATE);
    }
    // Count from the start of the month so Feb 29 rolls to Mar 1 in non-leap years.
    let birthday =
        |y| days_before_year(y) + month_lengths(y)[..month - 1].iter().sum::<i64>() + day - 1;
    let today = days_before_year(1970) + now.div_euclid(86_400);
    if birthday(year) > today {
        return Err(BAD_BIRTH_DATE);
    }
    if birthday(year + 18) > today {
        return Err(UNDERAGE);
    }
    Ok(())
}

fn name_hash(key: &str) -> Vec<u8> {
    Sha256::digest(key.to_ascii_lowercase()).to_vec()
}

/// The lowercase form of a common ASCII email address, or None if it isn't one.
fn normalize_email(text: &str) -> Option<String> {
    let text = text.trim();
    if text.len() > 254 {
        return None;
    }
    let (local, domain) = text.rsplit_once('@')?;
    let local_ok = local.len() <= 64
        && local.split('.').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~".contains(&b))
        });
    let domain_ok = domain.split('.').all(|label| {
        (1..=63).contains(&label.len())
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    });
    let (_, tld) = domain.rsplit_once('.')?;
    let tld_ok = tld.len() >= 2 && tld.as_bytes()[0].is_ascii_alphabetic();
    (local_ok && domain_ok && tld_ok).then(|| text.to_ascii_lowercase())
}

/// Lookup digest of a normalized address. The prefix keeps it unlike any other stored hash.
fn email_hash(normalized: &str) -> Vec<u8> {
    Sha256::new()
        .chain_update(b"aegis:email-login:v1\0")
        .chain_update(normalized)
        .finalize()
        .to_vec()
}

/// The optional sign-up email as a digest. Older clients omit it.
fn signup_email(body: &Value) -> Result<Option<Vec<u8>>, (u16, &'static str)> {
    match &body["email"] {
        Value::Null => Ok(None),
        email => email
            .as_str()
            .and_then(normalize_email)
            .map(|email| Some(email_hash(&email)))
            .ok_or(BAD_EMAIL),
    }
}

/// What the owner typed to sign in or recover: a username or an email.
fn identifier(body: &Value) -> &str {
    let field = |name: &str| body[name].as_str().unwrap_or_default().trim();
    match field("username") {
        "" => field("email"),
        name => name,
    }
}

pub fn attempt_key<'a>(op: &str, name: &'a str, body: &Value) -> std::borrow::Cow<'a, str> {
    match op {
        "refresh" => {
            // Use the login IP and name buckets without retaining a token or trusting a supplied name.
            let digest = token_hash(body["refreshToken"].as_str().unwrap_or_default());
            hex::encode(&digest[..10]).into()
        }
        "login" | "recover" | "reset_email" => {
            let name = identifier(body);
            // Never keep an address in the limiter. The digest prefix has the shape of a username.
            match normalize_email(name) {
                Some(email) => hex::encode(&email_hash(&email)[..10]).into(),
                None => name.to_owned().into(),
            }
        }
        _ => name.into(),
    }
}

/// The account a sign-in name points to, if any, and its throttle bucket.
struct Target {
    id: Option<String>,
    key: String,
}

/// Usernames cannot contain '@', so the two kinds of name never overlap. Both share the
/// account's username bucket. Unknown emails get their own bucket and lock the same way.
/// Later steps use the account id, which is never reused, so a name freed and taken again
/// in the meantime cannot switch accounts.
async fn find_target(db: &PgPool, name: &str) -> Result<Option<Target>, (u16, &'static str)> {
    if valid_username(name) {
        let key = name.to_ascii_lowercase();
        let id = sqlx::query_scalar("SELECT id FROM account_users WHERE username_key=$1")
            .bind(&key)
            .fetch_optional(db)
            .await
            .map_err(|_| FAILED)?;
        return Ok(Some(Target { id, key }));
    }
    let Some(email) = normalize_email(name) else {
        return Ok(None);
    };
    let digest = email_hash(&email);
    let found: Option<(String, String)> = sqlx::query_as(
        "SELECT u.id, u.username_key FROM account_emails e JOIN account_users u ON u.id=e.account_id
         WHERE e.email_hash=$1 AND u.username_key IS NOT NULL",
    )
    .bind(&digest)
    .fetch_optional(db)
    .await
    .map_err(|_| FAILED)?;
    Ok(Some(match found {
        Some((id, key)) => Target { id: Some(id), key },
        None => Target {
            id: None,
            key: format!("email:{}", hex::encode(digest)),
        },
    }))
}

pub(crate) struct Device {
    family: String,
    created: i64,
    label: String,
}

fn refresh_expiry(created: i64, now: i64) -> i64 {
    (now + IDLE_SECS).min(created + FAMILY_SECS)
}

/// A refresh-token family for native clients; web sessions use the cookie only.
pub(crate) fn device(native: bool, body: &Value, now: i64) -> Option<Device> {
    native.then(|| Device {
        family: Uuid::new_v4().to_string(),
        created: now,
        label: match body["label"].as_str() {
            Some("Android phone") => "Android phone",
            Some("iPhone") => "iPhone",
            _ => "Mobile device",
        }
        .to_owned(),
    })
}

pub async fn sign_in(
    db: &PgPool,
    op: &str,
    body: &Value,
    native: bool,
    now: i64,
) -> Result<Value, ActionError> {
    let name = identifier(body);
    let password = body["password"].as_str().unwrap_or_default();
    let device = device(native, body, now);
    match op {
        "register" => {
            // An email never stands in for the public username here.
            let name = body["username"].as_str().unwrap_or_default();
            let birth = body["birthDate"].as_str().unwrap_or_default();
            if body["acceptTerms"] != Value::Bool(true) {
                return Err(NEED_TERMS.into());
            }
            let email = signup_email(body)?;
            let extra = email.as_deref().map(SignIn::Email);
            Ok(create_account(db, name, password, birth, device, extra, now).await?)
        }
        "recover" => {
            let code = body["code"].as_str().unwrap_or_default();
            let new_password = body["newPassword"].as_str().unwrap_or(password);
            recover(db, name, code, new_password, device, now).await
        }
        _ => login(db, name, password, device, now).await,
    }
}

/// With `google`, the account signs in through Google and gets an unusable random
/// password until the owner sets one with a recovery code.
pub(crate) async fn register(
    db: &PgPool,
    username: &str,
    password: &str,
    birth: &str,
    device: Option<Device>,
    google: Option<&[u8]>,
    now: i64,
) -> Outcome {
    let extra = google.map(SignIn::Google);
    create_account(db, username, password, birth, device, extra, now).await
}

/// A second way to sign in, set at sign-up. A Google account never gets an email name,
/// and an email name never links Google.
enum SignIn<'a> {
    Google(&'a [u8]),
    Email(&'a [u8]),
}

async fn create_account(
    db: &PgPool,
    username: &str,
    password: &str,
    birth: &str,
    device: Option<Device>,
    extra: Option<SignIn<'_>>,
    now: i64,
) -> Outcome {
    require_adult(birth, now)?;
    let username = username.trim();
    if !valid_username(username) {
        return Err((400, "Usernames are 3-20 letters, numbers or underscores."));
    }
    if !(10..=128).contains(&password.chars().count()) {
        return Err((400, "Passwords need 10-128 characters."));
    }
    let hash = hash_password(password).await?;
    let id = Uuid::new_v4().to_string();
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    let added = sqlx::query(
        "INSERT INTO account_users (id, username, username_key, password_hash, created_at, adult_confirmed_at,
             terms_version, terms_accepted_at)
         VALUES ($1, $2, $3, $4, $5, $5, $6, $5) ON CONFLICT (username_key) DO NOTHING",
    )
    .bind(&id)
    .bind(username)
    .bind(username.to_ascii_lowercase())
    .bind(&hash)
    .bind(now)
    .bind(TERMS_VERSION)
    .execute(&mut *tx)
    .await
    .map_err(|_| FAILED)?
    .rows_affected();
    // Check in a fresh snapshot after the unique insert waits for any racing deletion.
    let held: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM deleted_usernames WHERE name_hash=$1 AND release_at>$2)",
    )
    .bind(name_hash(username))
    .bind(now)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    if added == 0 || held {
        return Err((409, "That username is taken."));
    }
    match extra {
        Some(SignIn::Google(sub)) => {
            let linked = sqlx::query(
                "INSERT INTO account_google (account_id, sub_hash, linked_at, password_unset)
                 VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING",
            )
            .bind(&id)
            .bind(sub)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(|_| FAILED)?
            .rows_affected();
            if linked == 0 {
                return Err((
                    409,
                    "This Google account already has an Aegis account. Sign in with Google instead.",
                ));
            }
        }
        Some(SignIn::Email(digest)) => {
            // Waits for a racing sign-up or deletion that holds the same address.
            let added = sqlx::query(
                "INSERT INTO account_emails (email_hash, account_id) VALUES ($1,$2)
                 ON CONFLICT DO NOTHING",
            )
            .bind(digest)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(|_| FAILED)?
            .rows_affected();
            if added == 0 {
                return Err((409, "That email can't be used. Try another or sign in."));
            }
        }
        None => {}
    }
    let user = user_info(username.to_owned(), false, true);
    let mut data = session(&mut tx, &id, user, device, now).await?;
    data["recoveryCodes"] = issue_codes(&mut tx, &id, now).await?;
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(data)
}

pub async fn confirm_age(db: &PgPool, id: &str, birth: &str, now: i64) -> Outcome {
    require_adult(birth, now)?;
    sqlx::query(
        "UPDATE account_users SET adult_confirmed_at=$2 WHERE id=$1 AND adult_confirmed_at IS NULL",
    )
    .bind(id)
    .bind(now)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    Ok(json!({"adult":true}))
}

async fn login(
    db: &PgPool,
    name: &str,
    password: &str,
    device: Option<Device>,
    now: i64,
) -> Result<Value, ActionError> {
    if password.chars().count() > 128 {
        return Err(WRONG_LOGIN.into());
    }
    let Target { id, key } = find_target(db, name).await?.ok_or(WRONG_LOGIN)?;
    // Charge the attempt before hashing so parallel guesses cannot slip past the lock.
    check_attempt(db, &key, now).await?;

    let stored: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM account_users WHERE id=$1")
            .bind(&id)
            .fetch_optional(db)
            .await
            .map_err(|_| FAILED)?;
    // Unknown names still pay for a verify so timing does not reveal which accounts exist.
    if !verify_password(password, stored.clone()).await? {
        prune_failures(db, now).await?;
        return Err(WRONG_LOGIN.into());
    }
    // An old password verified concurrently with a reset cannot open a session afterwards.
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    let (id, name, verified, adult, suspended): (String, String, bool, bool, bool) = sqlx::query_as(
        "SELECT id, username, verified, adult_confirmed_at IS NOT NULL, suspended_at IS NOT NULL FROM account_users
         WHERE id=$1 AND password_hash=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(stored)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| FAILED)?
    .ok_or(WRONG_LOGIN)?;
    if suspended {
        return Err(SUSPENDED.into());
    }
    clear_failures(&mut tx, &key).await?;
    let data = session(&mut tx, &id, user_info(name, verified, adult), device, now).await?;
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(data)
}

fn code_hash(code: &str) -> Vec<u8> {
    let normalized: String = code
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    token_hash(&normalized)
}

fn new_code() -> String {
    const SYMBOLS: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let mut bytes = [0; 10];
    OsRng.fill_bytes(&mut bytes);
    let mut code = String::with_capacity(11);
    for (i, byte) in bytes.into_iter().enumerate() {
        if i == 5 {
            code.push('-');
        }
        code.push(SYMBOLS[(byte & 31) as usize] as char);
    }
    code
}

pub(crate) async fn issue_codes(db: &mut PgConnection, id: &str, now: i64) -> Outcome {
    let codes: Vec<_> = (0..8).map(|_| new_code()).collect();
    let hashes: Vec<_> = codes.iter().map(|code| code_hash(code)).collect();
    sqlx::query(
        "INSERT INTO account_recovery_codes(account_id, code_hash, created)
                 SELECT $1, digest, $2 FROM unnest($3::bytea[]) AS digest",
    )
    .bind(id)
    .bind(now)
    .bind(hashes)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    Ok(json!(codes))
}

/// Emails a short-lived code to an address that signs in to an account. The answer never says
/// whether one was sent, and the lookup and sending happen after it.
pub async fn email_code(db: &PgPool, body: &Value, now: i64) -> Result<Value, ActionError> {
    if !crate::mail::ready() {
        return Err((
            404,
            "Reset emails are not available yet. Use a saved recovery code.",
        )
            .into());
    }
    let email = body["email"]
        .as_str()
        .and_then(normalize_email)
        .ok_or(BAD_EMAIL)?;
    let db = db.clone();
    tokio::spawn(async move {
        if send_code(&db, &email, now).await.is_err() {
            eprintln!("A reset code could not be prepared.");
        }
    });
    Ok(json!({"sent":true}))
}

const EMAIL_CODE_SECS: i64 = 15 * 60;

async fn send_code(db: &PgPool, email: &str, now: i64) -> Result<(), sqlx::Error> {
    let mut tx = db.begin().await?;
    let found: Option<(String, String)> = sqlx::query_as(
        "SELECT u.id, u.username FROM account_emails e JOIN account_users u ON u.id=e.account_id
         WHERE e.email_hash=$1 AND u.username_key IS NOT NULL AND u.suspended_at IS NULL FOR UPDATE OF u",
    )
    .bind(email_hash(email))
    .fetch_optional(&mut *tx)
    .await?;
    let Some((id, name)) = found else {
        return Ok(());
    };
    sqlx::query("DELETE FROM account_recovery_codes WHERE account_id=$1 AND expires IS NOT NULL AND created<=$2")
        .bind(&id)
        .bind(now - 86_400)
        .execute(&mut *tx)
        .await?;
    // At most one a minute and five a day, so nobody's inbox can be flooded.
    let (sent, last): (i64, Option<i64>) = sqlx::query_as(
        "SELECT count(*), max(created) FROM account_recovery_codes WHERE account_id=$1 AND expires IS NOT NULL",
    )
    .bind(&id)
    .fetch_one(&mut *tx)
    .await?;
    if sent >= 5 || last.is_some_and(|t| t > now - 60) {
        return Ok(());
    }
    let code = new_code();
    sqlx::query("INSERT INTO account_recovery_codes(account_id,code_hash,created,expires) VALUES ($1,$2,$3,$4)")
        .bind(&id)
        .bind(code_hash(&code))
        .bind(now)
        .bind(now + EMAIL_CODE_SECS)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let _ = crate::mail::send_code(email, &name, &code).await;
    Ok(())
}

async fn recover(
    db: &PgPool,
    name: &str,
    code: &str,
    password: &str,
    device: Option<Device>,
    now: i64,
) -> Result<Value, ActionError> {
    let Target { id, key } = find_target(db, name).await?.ok_or(WRONG_CODE)?;
    if !(10..=128).contains(&password.chars().count()) {
        return Err((400, "Passwords need 10-128 characters.").into());
    }
    check_attempt(db, &key, now).await?;
    // Identical Argon2 work and lookup for wrong codes, unknown names and held names.
    let hash = hash_password(password).await?;
    let digest = code_hash(code);
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    let account: Option<(String, String, bool, bool, bool)> = sqlx::query_as(
        "SELECT u.id, u.username, u.verified, u.adult_confirmed_at IS NOT NULL, u.suspended_at IS NOT NULL
         FROM account_users u JOIN account_recovery_codes c ON c.account_id=u.id
         WHERE u.id=$1 AND c.code_hash=$2 AND c.used_at IS NULL
         AND (c.expires IS NULL OR c.expires>$3) FOR UPDATE OF u",
    )
    .bind(id)
    .bind(&digest)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    let Some((id, name, verified, adult, suspended)) = account else {
        tx.rollback().await.map_err(|_| FAILED)?;
        prune_failures(db, now).await?;
        return Err(WRONG_CODE.into());
    };
    if suspended {
        return Err(SUSPENDED.into());
    }
    let used = sqlx::query(
        "UPDATE account_recovery_codes SET used_at=$3
         WHERE account_id=$1 AND code_hash=$2 AND used_at IS NULL",
    )
    .bind(&id)
    .bind(digest)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    if used.rows_affected() != 1 {
        return Err(WRONG_CODE.into());
    }
    // Other emailed codes stop working, but still count towards the daily limit.
    sqlx::query("UPDATE account_recovery_codes SET used_at=$2 WHERE account_id=$1 AND expires IS NOT NULL AND used_at IS NULL")
        .bind(&id)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|_| FAILED)?;
    // password_reset removes all sessions and refresh tokens before issuing the replacement.
    sqlx::query("UPDATE account_users SET password_hash=$2 WHERE id=$1")
        .bind(&id)
        .bind(hash)
        .execute(&mut *tx)
        .await
        .map_err(|_| FAILED)?;
    // A linked Google account could belong to whoever learned the old password, so recovery
    // removes it. An account created through Google keeps its original sign-in.
    sqlx::query("DELETE FROM account_google WHERE account_id=$1 AND NOT password_unset")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|_| FAILED)?;
    sqlx::query(
        "UPDATE account_google SET password_unset=false WHERE account_id=$1 AND password_unset",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    clear_failures(&mut tx, &key).await?;
    let data = session(&mut tx, &id, user_info(name, verified, adult), device, now).await?;
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(data)
}

pub async fn resolve(
    db: &PgPool,
    token: &str,
    now: i64,
) -> Result<Option<(String, User)>, sqlx::Error> {
    let row: Option<(String, String, bool, bool, bool)> = sqlx::query_as(
        "SELECT u.id, u.username, u.verified, u.adult_confirmed_at IS NOT NULL,
         EXISTS (SELECT 1 FROM staff WHERE account_id=u.id) FROM account_sessions s
         JOIN account_users u ON u.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.suspended_at IS NULL",
    )
    .bind(token_hash(token))
    .bind(now)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(id, name, verified, adult, staff)| {
        (
            id,
            User {
                username: name,
                verified,
                adult,
                staff,
            },
        )
    }))
}

// All family changes lock the account first. A waiter then sees the latest rotation
// in a fresh READ COMMITTED snapshot, even if the original token is now retired.
async fn revoke(
    db: &mut PgConnection,
    id: &str,
    family: Option<&str>,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE account_refresh_tokens SET revoked=$3 WHERE account_id=$1
                 AND ($2::text IS NULL OR family=$2) AND revoked IS NULL",
    )
    .bind(id)
    .bind(family)
    .bind(now)
    .execute(&mut *db)
    .await?;
    sqlx::query(
        "DELETE FROM account_sessions WHERE account_id=$1
                 AND ($2::text IS NULL OR family=$2)",
    )
    .bind(id)
    .bind(family)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn logout(db: &PgPool, token: &str, native: bool, now: i64) -> Outcome {
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    let digest = token_hash(token);
    let device: Option<(String, String)> = sqlx::query_as(
        "SELECT s.account_id, s.family FROM account_sessions s JOIN account_users u ON u.id=s.account_id
         WHERE s.token_hash=$1 AND s.family IS NOT NULL FOR UPDATE OF u",
    ).bind(&digest).fetch_optional(&mut *tx).await.map_err(|_| FAILED)?;
    if let Some((id, family)) = device {
        revoke(&mut tx, &id, Some(&family), now)
            .await
            .map_err(|_| FAILED)?;
    } else {
        let removed = sqlx::query("DELETE FROM account_sessions WHERE token_hash=$1")
            .bind(digest)
            .execute(&mut *tx)
            .await
            .map_err(|_| FAILED)?;
        // A purged bearer no longer identifies the phone. Let it refresh and retry once.
        if native && removed.rows_affected() == 0 {
            return Err(SIGN_IN);
        }
    }
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(json!({"token":""}))
}

pub async fn refresh(db: &PgPool, body: &Value, native: bool, now: i64) -> Outcome {
    if !native {
        return Err(SIGN_IN);
    }
    let digest = token_hash(body["refreshToken"].as_str().ok_or(SIGN_IN)?);
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    let row = sqlx::query_as::<_, (String, String, bool, bool, String, bool)>(
        "SELECT u.id, u.username, u.verified, u.adult_confirmed_at IS NOT NULL, t.family, u.suspended_at IS NOT NULL
         FROM account_refresh_tokens t JOIN account_users u ON u.id=t.account_id
         WHERE t.token_hash=$1 FOR UPDATE OF u",
    )
    .bind(&digest)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    let Some((id, name, verified, adult, family, suspended)) = row else {
        let denied: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM suspended_refresh
            WHERE fingerprint=sha256($1::bytea) AND expires>$2)",
        )
        .bind(&digest)
        .bind(now)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| FAILED)?;
        return Err(if denied { SUSPENDED } else { SIGN_IN });
    };
    if suspended {
        return Err(SUSPENDED);
    }
    let active: Option<(i64, String)> = sqlx::query_as(
        "SELECT created, label FROM account_refresh_tokens
         WHERE token_hash=$1 AND revoked IS NULL AND expires>$2",
    )
    .bind(digest)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| FAILED)?;
    // Retire the current bearer and refresh token, even on a replay of an older one.
    revoke(&mut tx, &id, Some(&family), now)
        .await
        .map_err(|_| FAILED)?;
    let Some((created, label)) = active else {
        tx.commit().await.map_err(|_| FAILED)?;
        return Err(SIGN_IN);
    };
    let device = Device {
        family,
        created,
        label,
    };
    let data = session(
        &mut tx,
        &id,
        user_info(name, verified, adult),
        Some(device),
        now,
    )
    .await?;
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(data)
}

pub async fn safety(db: &PgPool, id: &str, token: &str, body: &Value, now: i64) -> Outcome {
    let digest = token_hash(token);
    match body["action"].as_str() {
        Some("recovery_status") => {
            let remaining: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM account_recovery_codes WHERE account_id=$1 AND used_at IS NULL AND expires IS NULL",
            ).bind(id).fetch_one(db).await.map_err(|_| FAILED)?;
            let google: Option<Value> = sqlx::query_scalar(
                "SELECT jsonb_build_object('linked',true,'passwordSet',NOT password_unset)
                 FROM account_google WHERE account_id=$1",
            )
            .bind(id)
            .fetch_optional(db)
            .await
            .map_err(|_| FAILED)?;
            Ok(json!({"remaining":remaining,"google":google}))
        }
        Some("devices") => {
            let devices: Vec<Value> = sqlx::query_scalar(
                "SELECT jsonb_build_object('family',family,'label',label,'created',created,
                    'lastUsed',last_used,'current',EXISTS(SELECT 1 FROM account_sessions s
                        WHERE s.token_hash=$3 AND s.family=t.family))
                 FROM account_refresh_tokens t WHERE account_id=$1 AND revoked IS NULL AND expires>$2
                 ORDER BY last_used DESC LIMIT 100",
            ).bind(id).bind(now).bind(digest).fetch_all(db).await.map_err(|_| FAILED)?;
            Ok(json!({"devices":devices}))
        }
        _ => {
            let family = if body["action"] == "logout_all" {
                None
            } else {
                Some(
                    body["family"]
                        .as_str()
                        .filter(|s| Uuid::parse_str(s).is_ok())
                        .ok_or((400, "Choose a device."))?,
                )
            };
            let mut tx = db.begin().await.map_err(|_| FAILED)?;
            sqlx::query("SELECT id FROM account_users WHERE id=$1 FOR UPDATE")
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|_| FAILED)?;
            let current: Option<String> = sqlx::query_scalar(
                "SELECT family FROM account_sessions WHERE account_id=$1 AND token_hash=$2 AND expires_at>$3",
            ).bind(id).bind(digest).bind(now).fetch_optional(&mut *tx).await.map_err(|_| FAILED)?.ok_or(SIGN_IN)?;
            revoke(&mut tx, id, family, now).await.map_err(|_| FAILED)?;
            tx.commit().await.map_err(|_| FAILED)?;
            if family.is_none() || family == current.as_deref() {
                Ok(json!({"token":""}))
            } else {
                Ok(json!({"revoked":true}))
            }
        }
    }
}

const PAGE: usize = 128;
const BAD_CURSOR: (u16, &str) = (400, "Invalid export cursor.");

// Keep bigint cursors as strings across JavaScript round trips.
fn export_cursor<'a>(
    after: &'a Value,
    id: &str,
    field: &str,
) -> Result<Option<&'a str>, (u16, &'static str)> {
    let numeric = matches!(field, "messages" | "reports" | "team_messages");
    if after.is_null() {
        return Ok(Some(if numeric { "0" } else { "" }));
    }
    if after["account"] != id {
        return Err(BAD_CURSOR);
    }
    if after[field].is_null() {
        return Ok(None);
    }
    let s = after[field].as_str().ok_or(BAD_CURSOR)?;
    let valid = if numeric {
        s.parse::<i64>().is_ok_and(|n| n > 0 && n.to_string() == s)
    } else {
        // A refund cursor identifies the payment and optionally its last refund.
        // Each order can contribute two reviews. Seek by UUID plus direction.
        let key = if field == "reviews" && s.len() == 37 {
            s.strip_suffix(['0', '1']).ok_or(BAD_CURSOR)?
        } else if matches!(field, "refunds" | "disputes") && s.len() == 72 {
            let (payment, refund) = s.split_at_checked(36).ok_or(BAD_CURSOR)?;
            if !Uuid::parse_str(payment).is_ok_and(|u| u.to_string() == payment) {
                return Err(BAD_CURSOR);
            }
            refund
        } else {
            s
        };
        Uuid::parse_str(key).is_ok_and(|u| u.to_string() == key)
    };
    valid.then_some(Some(s)).ok_or(BAD_CURSOR)
}

fn export_page(mut rows: Vec<(String, Value)>, field: &str, next: &mut Value) -> Value {
    if rows.len() > PAGE {
        rows.truncate(PAGE);
        next[field] = Value::String(rows[PAGE - 1].0.clone());
    }
    // Empty refund probes count towards the work limit but contain no export data.
    Value::Array(
        rows.into_iter()
            .filter_map(|(_, data)| {
                (!matches!(field, "refunds" | "disputes") || !data.is_null()).then_some(data)
            })
            .collect(),
    )
}

pub async fn export(db: &PgPool, id: &str, body: &Value) -> Outcome {
    let after = &body["after"];
    let mut data = sqlx::query_scalar::<_, Value>(
        "SELECT jsonb_build_object(
            'account', jsonb_build_object('id',u.id,'username',u.username,'verified',u.verified,'created_at',u.created_at,
                'suspended_at',u.suspended_at,'suspended_reason',u.suspended_reason,
                'terms_version',u.terms_version,'terms_accepted_at',u.terms_accepted_at)
                || coalesce((SELECT jsonb_build_object('staff_since',added_at) FROM staff WHERE account_id=u.id),'{}'::jsonb)
                || coalesce((SELECT jsonb_build_object('google_linked_at',linked_at,'password_set',NOT password_unset)
                    FROM account_google WHERE account_id=u.id),'{}'::jsonb),
            'recovery', (SELECT jsonb_build_object('remaining',count(*) FILTER (WHERE used_at IS NULL),
                         'created',max(created)) FROM account_recovery_codes WHERE account_id=u.id AND expires IS NULL),
            'coach', (SELECT to_jsonb(p) FROM coach_profiles p WHERE p.account_id=u.id),
            'player_card', (SELECT to_jsonb(c) - 'account_id' FROM player_cards c WHERE c.account_id=u.id),
            'player_profile', (SELECT jsonb_build_object('mascot',mascot,'games',games)
                FROM player_profiles WHERE account_id=u.id),
            'photo', (SELECT jsonb_build_object('created',created,'jpeg_base64',encode(image,'base64'))
                FROM account_photos WHERE account_id=u.id),
            'usage', (SELECT jsonb_build_object('day',day,'calls',calls,'threads',threads) FROM ai_usage WHERE actor=u.id))
         FROM account_users u WHERE u.id=$1 AND u.username_key IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(db)
    .await
    .map_err(|_| FAILED)?
    .ok_or(SIGN_IN)?;
    if body
        .get("username")
        .is_some_and(|s| s != &data["account"]["username"])
    {
        return Err(SIGN_IN);
    }
    let mut next = Value::Null;
    // Each seek has its own index. Limit before joining public participant names.
    for (field, query) in [
        ("waitlist","SELECT coach,to_jsonb(w)-'player'-'queue_id' FROM waitlist w
           WHERE player=$1 AND coach>$2 ORDER BY coach LIMIT $3"),
        ("alert_devices","SELECT id,jsonb_build_object('platform',platform,'created',created,'updated',updated)
           FROM push_devices WHERE account_id=$1 AND id>$2 ORDER BY id LIMIT $3"),
        ("notices","SELECT id,to_jsonb(n)-'account' FROM notices n
           WHERE account=$1 AND id>$2 ORDER BY id LIMIT $3"),
        ("offers","SELECT id,to_jsonb(f)-'seller'-'legacy_price' FROM offers f
           WHERE seller=$1 AND id>$2 ORDER BY id LIMIT $3"),
        ("payments",
         "WITH records AS NOT MATERIALIZED (
            SELECT id,request_id,player,coach,title,total,price,player_fee,seller_fee,coach_share,
                   aegis_fee,gst_in_fee,refunded,status,created,updated FROM payments
          )
          SELECT p.id,jsonb_build_object('id',p.id,'request_id',p.request_id,'title',p.title,
            'role',CASE WHEN p.player=$1 THEN 'player' ELSE 'coach' END,
            'total',p.total,'price',p.price,'player_fee',p.player_fee,'seller_fee',p.seller_fee,
            'coach_share',p.coach_share,'aegis_fee',p.aegis_fee,'gst_in_fee',p.gst_in_fee,
            'refunded',p.refunded,'status',p.status,'created',p.created,'updated',p.updated)
          FROM (
            (SELECT * FROM records WHERE player=$1 AND id>$2 ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT * FROM records WHERE coach=$1 AND id>$2 ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) p ORDER BY p.id"),
        // Bound both payment seeks and refund probes even for sparse refund histories.
        ("refunds",
         "SELECT p.id||coalesce(r.id,''), CASE WHEN r.id IS NULL THEN 'null'::jsonb ELSE
            jsonb_build_object('id',r.id,'payment_id',p.id,'title',p.title,'amount',r.amount,
                'reason',r.reason,'status',r.status,'created',r.created,'updated',r.updated) END
          FROM (
            (SELECT id,title FROM payments WHERE player=$1 AND id>=left($2,36) AND id<>$2 ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT id,title FROM payments WHERE coach=$1 AND id>=left($2,36) AND id<>$2 ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) p LEFT JOIN LATERAL (
            SELECT id,amount,reason,status,created,updated FROM refunds WHERE payment_id=p.id
              AND id>CASE WHEN p.id=left($2,36) THEN substr($2,37) ELSE '' END ORDER BY id LIMIT $3
          ) r ON true ORDER BY p.id,r.id LIMIT $3"),
        ("disputes",
         "SELECT p.id||coalesce(r.id,''), CASE WHEN r.id IS NULL THEN 'null'::jsonb ELSE
            jsonb_build_object('id',r.id,'payment_id',p.id,'title',p.title,'amount',r.amount,
                'reason',r.reason,'respond_by',r.respond_by,'status',r.status,'created',r.created,'updated',r.updated) END
          FROM (
            (SELECT id,title FROM payments WHERE player=$1 AND id>=left($2,36) AND id<>$2 ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT id,title FROM payments WHERE coach=$1 AND id>=left($2,36) AND id<>$2 ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) p LEFT JOIN LATERAL (
            SELECT id,amount,reason,respond_by,status,created,updated FROM disputes WHERE payment_id=p.id
              AND id>CASE WHEN p.id=left($2,36) THEN substr($2,37) ELSE '' END ORDER BY id LIMIT $3
          ) r ON true ORDER BY p.id,r.id LIMIT $3"),
        ("requests",
         "SELECT r.id, (to_jsonb(r)-'coach_id'-'player_id'-'review_pending') || jsonb_build_object('coach',c.username,'player',p.username)
          FROM (
            (SELECT * FROM coach_requests WHERE coach_id=$1 AND id>$2 ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT * FROM coach_requests WHERE player_id=$1 AND id>$2 ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) r JOIN account_users c ON c.id=r.coach_id JOIN account_users p ON p.id=r.player_id
          ORDER BY r.id"),
        ("messages",
         "SELECT seq::text, jsonb_build_object('room',room,'body',body,'sent_at',sent_at)
          FROM session_messages WHERE sender=$1 AND seq>$2::text::bigint ORDER BY session_messages.seq LIMIT $3"),
        ("reports",
         "SELECT r.id::text, jsonb_build_object('id',r.id::text,'request_id',r.request_id,
                 'response',r.response,'responded_at',r.responded_at) ||
            CASE WHEN r.reporter=$1 THEN jsonb_build_object('target',u.username,
                 'reason',r.reason,'note',r.note,'created',r.created,'status',r.status,'outcome',r.outcome)
            ELSE jsonb_build_object('incoming',true) END
          FROM (
            (SELECT * FROM reports WHERE reporter=$1 AND id>$2::text::bigint ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT * FROM reports WHERE target=$1 AND responded_at IS NOT NULL
                AND id>$2::text::bigint ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) r JOIN account_users u ON u.id=r.target ORDER BY r.id"),
        ("reviews",
         "SELECT r.request_id||r.direction, jsonb_build_object('request_id',r.request_id,
                 'coach',c.username,'player',p.username,'written',r.written,
                 'subject',CASE WHEN r.direction='0' THEN 'coach' ELSE 'player' END,
                 'rating',r.rating,'text',r.text,'created',r.created,'revealed_at',r.revealed_at)
          FROM (
            (SELECT request_id,coach,player,rating,text,created,revealed_at,'0' AS direction,true AS written FROM reviews
             WHERE player=$1 AND request_id>=left($2,36) AND request_id||'0'>$2 ORDER BY request_id LIMIT $3)
            UNION ALL
            (SELECT request_id,coach,player,rating,text,created,revealed_at,'0',false FROM reviews
             WHERE coach=$1 AND revealed_at IS NOT NULL AND request_id>=left($2,36)
               AND request_id||'0'>$2 ORDER BY request_id LIMIT $3)
            UNION ALL
            (SELECT request_id,seller,player,rating,text,created,revealed_at,'1',true FROM player_reviews
             WHERE seller=$1 AND request_id>=left($2,36) AND request_id||'1'>$2 ORDER BY request_id LIMIT $3)
            UNION ALL
            (SELECT request_id,seller,player,rating,text,created,revealed_at,'1',false FROM player_reviews
             WHERE player=$1 AND revealed_at IS NOT NULL AND request_id>=left($2,36)
               AND request_id||'1'>$2 ORDER BY request_id LIMIT $3)
            ORDER BY request_id,direction LIMIT $3
          ) r JOIN account_users c ON c.id=r.coach JOIN account_users p ON p.id=r.player
          ORDER BY r.request_id,r.direction"),
        ("blocks",
         "SELECT b.blocked, jsonb_build_object('username',u.username,'created',b.created)
          FROM blocks b JOIN account_users u ON u.id=b.blocked
          WHERE b.blocker=$1 AND b.blocked>$2 ORDER BY b.blocked LIMIT $3"),
        ("team_posts",
         "SELECT id, to_jsonb(p) - 'author' FROM team_posts p
          WHERE author=$1 AND id>$2 ORDER BY id LIMIT $3"),
        // Silent declines stay "pending" to the sender until they expire after 14 days.
        ("team_invites",
         "SELECT i.id, jsonb_build_object('id',i.id,'player',u.username,'incoming',i.recipient=$1,
                 'note',CASE WHEN i.sender=$1 THEN i.note END,'created',i.created,
                 'status',CASE WHEN i.status='accepted' OR (i.recipient=$1 AND i.status='declined') THEN i.status
                     WHEN i.created < floor(extract(epoch FROM now()))::bigint - 1209600 THEN 'expired'
                     ELSE 'pending' END)
          FROM (
            (SELECT * FROM team_invites WHERE sender=$1 AND id>$2 ORDER BY id LIMIT $3)
            UNION ALL
            (SELECT * FROM team_invites WHERE recipient=$1 AND id>$2 ORDER BY id LIMIT $3)
            ORDER BY id LIMIT $3
          ) i JOIN account_users u ON u.id=CASE WHEN i.sender=$1 THEN i.recipient ELSE i.sender END
          ORDER BY i.id"),
        ("team_messages",
         "SELECT seq::text, jsonb_build_object('invite',invite,'body',body,'sent_at',sent_at)
          FROM team_messages WHERE sender=$1 AND seq>$2::text::bigint ORDER BY team_messages.seq LIMIT $3"),
    ] {
        let rows = if let Some(cursor) = export_cursor(after, id, field)? {
            sqlx::query_as(query)
                .bind(id)
                .bind(cursor)
                .bind((PAGE + 1) as i64)
                .fetch_all(db)
                .await
                .map_err(|_| FAILED)?
        } else {
            Vec::new()
        };
        data[field] = export_page(rows, field, &mut next);
    }
    // Existing download clients keep the profile header and ignore new top-level
    // collections. Include the first offers page there while the API seeks the rest.
    if after.is_null() && data["coach"].is_object() {
        data["coach"]["offers"] = data["offers"].clone();
        data["coach"]["more_offers"] = json!(!next["offers"].is_null());
    }
    if !next.is_null() {
        next["account"] = Value::String(id.to_owned());
    }
    data["next"] = next;
    Ok(data)
}

fn deletion_password<'a>(body: &'a Value, username: &str) -> Result<&'a str, (u16, &'static str)> {
    // A different tab may have replaced the session since the form opened.
    if body.get("username").is_some_and(|s| s != username) {
        return Err(SIGN_IN);
    }
    body["password"]
        .as_str()
        .filter(|p| (10..=128).contains(&p.chars().count()))
        .ok_or((400, "Enter your current password."))
}

/// Check the signed-in owner's current password before linking Google sign-in.
pub(crate) async fn confirm_password(
    db: &PgPool,
    id: &str,
    username: &str,
    body: &Value,
    now: i64,
) -> Result<(), ActionError> {
    let pass = deletion_password(body, username)?;
    let key = username.to_ascii_lowercase();
    check_attempt(db, &key, now).await?;
    let hash: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM account_users WHERE id=$1")
            .bind(id)
            .fetch_optional(db)
            .await
            .map_err(|_| FAILED)?;
    if !verify_password(pass, hash).await? {
        return Err((403, "Incorrect current password.").into());
    }
    let mut conn = db.acquire().await.map_err(|_| FAILED)?;
    clear_failures(&mut conn, &key).await?;
    Ok(())
}

pub async fn password_action(
    db: &PgPool,
    id: &str,
    username: &str,
    token: &str,
    body: &Value,
    now: i64,
) -> Result<Value, ActionError> {
    let key = username.to_ascii_lowercase();
    let google = body["google"] == Value::Bool(true) && body["action"] != "google_unlink";
    let hash: String = if google {
        if body.get("username").is_some_and(|s| s != username) {
            return Err(SIGN_IN.into());
        }
        // Confirmed with Google on this session in the last 10 minutes, and still linked.
        sqlx::query_scalar(
            "SELECT u.password_hash FROM account_users u
             JOIN account_sessions s ON s.account_id=u.id
             JOIN account_google g ON g.account_id=u.id
             WHERE u.id=$1 AND s.token_hash=$2 AND s.expires_at>$3 AND s.google_confirmed_at>$4",
        )
        .bind(id)
        .bind(token_hash(token))
        .bind(now)
        .bind(now - GOOGLE_CONFIRM_SECS)
        .fetch_optional(db)
        .await
        .map_err(|_| FAILED)?
        .ok_or((403, "Confirm with Google again to continue."))?
    } else {
        let pass = deletion_password(body, username)?;
        check_attempt(db, &key, now).await?;
        // Don't occupy a connection or hold row locks while hashing.
        let hash: String =
            sqlx::query_scalar("SELECT password_hash FROM account_users WHERE id=$1")
                .bind(id)
                .fetch_optional(db)
                .await
                .map_err(|_| FAILED)?
                .ok_or(SIGN_IN)?;
        if !verify_password(pass, Some(hash.clone())).await? {
            return Err((403, "Incorrect current password.").into());
        }
        hash
    };
    if body["action"] == "google_unlink" {
        // Keep a way in: only accounts with a password the owner knows can unlink.
        let removed =
            sqlx::query("DELETE FROM account_google WHERE account_id=$1 AND NOT password_unset")
                .bind(id)
                .execute(db)
                .await
                .map_err(|_| FAILED)?
                .rows_affected();
        if removed == 0 {
            return Err((409, "Google sign-in is not linked to this account.").into());
        }
        let mut conn = db.acquire().await.map_err(|_| FAILED)?;
        clear_failures(&mut conn, &key).await?;
        return Ok(json!({"unlinked":true}));
    }
    if body["action"] == "recovery_regenerate" {
        let mut tx = db.begin().await.map_err(|_| FAILED)?;
        sqlx::query("SELECT id FROM account_users WHERE id=$1 AND password_hash=$2 FOR UPDATE")
            .bind(id)
            .bind(hash)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|_| FAILED)?
            .ok_or(SIGN_IN)?;
        sqlx::query("SELECT 1 FROM account_sessions WHERE token_hash=$1 AND account_id=$2 AND expires_at>$3")
            .bind(token_hash(token)).bind(id).bind(now).fetch_optional(&mut *tx).await.map_err(|_| FAILED)?.ok_or(SIGN_IN)?;
        sqlx::query("DELETE FROM account_recovery_codes WHERE account_id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|_| FAILED)?;
        let codes = issue_codes(&mut tx, id, now).await?;
        clear_failures(&mut tx, &key).await?;
        tx.commit().await.map_err(|_| FAILED)?;
        return Ok(json!({"recoveryCodes":codes}));
    }

    // One PostgreSQL transaction. Recheck the session and unchanged password
    // under lock before anonymising history, reserving the name and deleting.
    let deleted: bool = sqlx::query_scalar("SELECT close_market_account($1,$2,$3)")
        .bind(id)
        .bind(token_hash(token))
        .bind(hash)
        .fetch_one(db)
        .await
        .map_err(|_| FAILED)?;
    if !deleted {
        return Err(SIGN_IN.into());
    }
    Ok(json!({"deleted":true,"token":""}))
}

pub(crate) fn new_token() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub(crate) async fn session(
    db: &mut PgConnection,
    account: &str,
    user: User,
    device: Option<Device>,
    now: i64,
) -> Outcome {
    let mut data = json!(user);
    let mut expires = now + SESSION_SECS;
    let mut family = None;
    if let Some(device) = device {
        let refresh = new_token();
        let until = refresh_expiry(device.created, now);
        expires = expires.min(until);
        sqlx::query(
            "INSERT INTO account_refresh_tokens(account_id, family, token_hash, created, last_used, expires, label)
             VALUES ($1,$2,$3,$4,$5,$6,$7)",
        ).bind(account).bind(&device.family).bind(token_hash(&refresh)).bind(device.created)
            .bind(now).bind(until).bind(device.label).execute(&mut *db).await.map_err(|_| FAILED)?;
        family = Some(device.family);
        data["refreshToken"] = Value::String(refresh);
    }
    let token = new_token();
    sqlx::query(
        "INSERT INTO account_sessions (token_hash, account_id, expires_at, family) VALUES ($1,$2,$3,$4)",
    )
    .bind(token_hash(&token))
    .bind(account)
    .bind(expires)
    .bind(family)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    data["token"] = Value::String(token);
    Ok(data)
}

async fn clear_failures(db: &mut PgConnection, key: &str) -> Result<(), (u16, &'static str)> {
    sqlx::query("DELETE FROM account_login_failures WHERE username_key=$1")
        .bind(key)
        .execute(db)
        .await
        .map_err(|_| FAILED)?;
    Ok(())
}

async fn check_attempt(db: &PgPool, key: &str, now: i64) -> Result<(), ActionError> {
    let until = charge_attempt(db, key, now).await?;
    if until > now {
        return Err(ActionError::Limited(
            (until - now) as u64,
            "Too many attempts. Try again in a few minutes.",
        ));
    }
    Ok(())
}

/// Records one login attempt and returns the lock expiry (0 when unlocked).
/// A single upsert keeps counting atomic. The attempt after MAX_FAILURES
/// recent ones starts the cooldown; an expired lock or a quiet window resets the count.
async fn charge_attempt(db: &PgPool, key: &str, now: i64) -> Result<i64, (u16, &'static str)> {
    sqlx::query_scalar(
        "INSERT INTO account_login_failures AS f (username_key, failures, locked_until, updated_at)
         VALUES ($1, 1, 0, $2)
         ON CONFLICT (username_key) DO UPDATE SET
            failures = CASE
                WHEN f.locked_until > $2 THEN f.failures
                WHEN f.locked_until <> 0 OR f.updated_at <= $2 - $4 THEN 1
                ELSE f.failures + 1 END,
            locked_until = CASE
                WHEN f.locked_until > $2 THEN f.locked_until
                WHEN f.locked_until = 0 AND f.updated_at > $2 - $4 AND f.failures >= $3 THEN $2 + $4
                ELSE 0 END,
            updated_at = $2
         RETURNING locked_until",
    )
    .bind(key)
    .bind(now)
    .bind(MAX_FAILURES)
    .bind(COOLDOWN_SECS)
    .fetch_one(db)
    .await
    .map_err(|_| FAILED)
}

/// Drops throttle rows that are unlocked and outside the counting window, so
/// guesses at unknown usernames only occupy rows for about one cooldown.
async fn prune_failures(db: &PgPool, now: i64) -> Result<(), (u16, &'static str)> {
    sqlx::query(
        "DELETE FROM account_login_failures WHERE username_key IN
         (SELECT username_key FROM account_login_failures WHERE locked_until <= $1 AND updated_at <= $1 - $2
          ORDER BY updated_at LIMIT 32 FOR UPDATE SKIP LOCKED)",
    )
    .bind(now)
    .bind(COOLDOWN_SECS)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    Ok(())
}

pub(crate) async fn hash_password(password: &str) -> Result<String, (u16, &'static str)> {
    let password = password.to_owned();
    spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        hasher()
            .hash_password(password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| FAILED)
    })
    .await
    .map_err(|_| FAILED)?
}

async fn verify_password(
    password: &str,
    stored: Option<String>,
) -> Result<bool, (u16, &'static str)> {
    let password = password.to_owned();
    spawn_blocking(move || {
        // dummy_hash may hash on first use, so it stays inside the blocking task.
        let stored = stored.as_deref().unwrap_or_else(|| dummy_hash());
        let parsed = PasswordHash::new(stored).map_err(|_| FAILED)?;
        Ok(hasher()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await
    .map_err(|_| FAILED)?
}

pub fn valid_username(name: &str) -> bool {
    (3..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub(crate) fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

fn dummy_hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        let salt = SaltString::generate(&mut OsRng);
        hasher()
            .hash_password(b"aegis-dummy-password", &salt)
            .map(|hash| hash.to_string())
            .unwrap_or_default()
    })
}

#[cfg(not(test))]
fn hasher() -> Argon2<'static> {
    // Argon2id v19 with the crate's recommended memory and time costs.
    Argon2::default()
}

#[cfg(test)]
fn hasher() -> Argon2<'static> {
    // Cheap parameters keep debug-mode tests fast; verify reads params from the stored hash.
    let params = argon2::Params::new(256, 1, 1, None).expect("valid test params");
    Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
}

// Offline checks only; database behaviour is covered by separate integration tests.
#[cfg(test)]
mod tests {
    use super::*;

    const PASSWORD: &str = "correct horse battery";

    #[test]
    fn recovery_codes_use_ten_crockford_digits_and_hash_without_separators() {
        let code = new_code();
        assert_eq!(code.len(), 11);
        assert!(code.bytes().enumerate().all(|(i, b)| if i == 5 {
            b == b'-'
        } else {
            b"0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(&b)
        }));
        assert_eq!(code_hash(" a1b2c- d3e4f "), token_hash("A1B2CD3E4F"));
        assert_ne!(code_hash("A1B2C-D3E4!"), code_hash("A1B2C-D3E4F"));
    }

    #[test]
    fn rotation_slides_idle_expiry_but_preserves_the_family_deadline() {
        let day = 86_400;
        assert_eq!(refresh_expiry(123, 123), 123 + 60 * day);
        assert_eq!(refresh_expiry(123, 123 + 50 * day), 123 + 110 * day);
        assert_eq!(refresh_expiry(123, 123 + 179 * day), 123 + 180 * day);
    }

    #[test]
    fn birth_dates_are_strict_and_real() {
        let now = 1_777_939_200; // 2026-05-05 UTC
        for bad in [
            "",
            "2000-5-05",
            "2000-05-5",
            "2000/05/05",
            "2000-05-05 ",
            "2000-+5-05",
            "2000-05-é",
            "1899-12-31",
            "1900-02-29",
            "2001-02-29",
            "2000-04-31",
            "2000-00-10",
            "2000-13-01",
            "2000-01-00",
            "2000-01-32",
            "2026-05-06",
        ] {
            assert_eq!(require_adult(bad, now), Err(BAD_BIRTH_DATE), "{bad}");
        }
        assert_eq!(require_adult("1900-01-01", now), Ok(()));
        assert_eq!(require_adult("2026-05-05", now), Err(UNDERAGE));
    }

    #[test]
    fn adult_at_midnight_utc_on_eighteenth_birthday() {
        let midnight = 1_777_939_200; // 2026-05-05 UTC
        assert_eq!(require_adult("2008-05-05", midnight - 1), Err(UNDERAGE));
        assert_eq!(require_adult("2008-05-05", midnight), Ok(()));
        assert_eq!(require_adult("2008-05-06", midnight), Err(UNDERAGE));
    }

    #[test]
    fn leap_day_birthdays_wait_for_march_in_non_leap_years() {
        let march = 1_519_862_400; // 2018-03-01 UTC
        assert_eq!(require_adult("2000-02-29", march - 1), Err(UNDERAGE));
        assert_eq!(require_adult("2000-02-29", march), Ok(()));
        assert_eq!(require_adult("2000-03-01", march), Ok(()));
    }

    #[test]
    fn deletion_requires_current_password_and_matching_form() {
        for bad in [
            Value::Null,
            json!(1),
            json!(""),
            json!("123456789"),
            json!("x".repeat(129)),
        ] {
            assert_eq!(
                deletion_password(&json!({"password":bad}), "Ace")
                    .unwrap_err()
                    .0,
                400
            );
        }
        let form = json!({"password":" 12345678 ", "username":"Ace"});
        assert_eq!(deletion_password(&form, "Ace"), Ok(" 12345678 "));
        assert_eq!(deletion_password(&form, "Bob"), Err(SIGN_IN));
        let long = "é".repeat(128);
        assert_eq!(
            deletion_password(&json!({"password":long}), "Ace"),
            Ok(long.as_str())
        );
    }

    #[test]
    fn names_are_reserved_across_case_changes() {
        assert_eq!(name_hash("Ace_01"), name_hash("ace_01"));
        assert_ne!(name_hash("Ace_01"), name_hash("Ace_02"));
        assert!(!valid_username("Deleted account"));
    }

    #[test]
    fn emails_are_normalized_and_bounded() {
        for (text, email) in [
            (
                " Ace.Player+game@Example.COM ",
                "ace.player+game@example.com",
            ),
            ("a@b.co", "a@b.co"),
            ("o'neil_1@mail.xn--p1ai", "o'neil_1@mail.xn--p1ai"),
        ] {
            assert_eq!(normalize_email(text).as_deref(), Some(email));
        }
        for bad in [
            "",
            "Ace_Player",
            "@example.com",
            "ace@",
            "ace@example",
            "ace@example.c",
            "ace@example.123",
            "ace@example.com.",
            "ace@.example.com",
            "ace@-example.com",
            "ace@example-.com",
            "ace@exa_mple.com",
            ".ace@example.com",
            "ace.@example.com",
            "a..ce@example.com",
            "a ce@example.com",
            "ace@one@example.com",
            "\"ace\"@example.com",
            "ace\0@example.com",
            "äce@example.com",
            "ace@exämple.com",
        ] {
            assert_eq!(normalize_email(bad), None, "{bad}");
        }
        assert!(normalize_email(&format!("{}@example.com", "a".repeat(64))).is_some());
        assert!(normalize_email(&format!("{}@example.com", "a".repeat(65))).is_none());
        // 254 characters pass and 255 do not.
        let domain = format!("{0}.{0}.{0}.com", "d".repeat(61));
        let local = "a".repeat(64);
        assert_eq!(format!("{local}@{domain}").len(), 254);
        assert!(normalize_email(&format!("{local}@{domain}")).is_some());
        assert!(normalize_email(&format!("{local}@d{domain}")).is_none());
    }

    #[test]
    fn email_digests_are_domain_separated() {
        let digest = email_hash("ace@example.com");
        assert_eq!(digest.len(), 32);
        assert_ne!(digest, token_hash("ace@example.com"));
        assert_ne!(digest, name_hash("ace@example.com"));
        assert_ne!(digest, email_hash("bob@example.com"));
    }

    #[test]
    fn signup_email_is_optional_but_strict() {
        assert_eq!(signup_email(&json!({"username":"Ace"})), Ok(None));
        assert_eq!(signup_email(&json!({"email":null})), Ok(None));
        for bad in [json!(""), json!("Ace"), json!(1), json!(["a@b.co"])] {
            assert_eq!(signup_email(&json!({"email":bad})), Err(BAD_EMAIL));
        }
        assert_eq!(
            signup_email(&json!({"email":" ACE@Example.com"})),
            Ok(Some(email_hash("ace@example.com")))
        );
    }

    #[test]
    fn username_field_wins_over_email_field() {
        let email = "ace@example.com";
        assert_eq!(
            identifier(&json!({"username":" Ace ","email":email})),
            "Ace"
        );
        assert_eq!(identifier(&json!({"username":email})), email);
        assert_eq!(identifier(&json!({"email":email})), email);
        assert_eq!(identifier(&json!({"username":" ","email":email})), email);
        assert_eq!(identifier(&json!({})), "");
    }

    #[test]
    fn limiter_keys_never_contain_an_email() {
        for op in ["login", "recover"] {
            let key = |body: Value| {
                let name = body["username"].as_str().unwrap_or_default().trim();
                attempt_key(op, name, &body).into_owned()
            };
            let typed = key(json!({"username":" Ace@Example.com "}));
            assert_eq!(typed, key(json!({"email":"ace@example.com"})));
            // limits::check only counts names shaped like a username.
            assert!(valid_username(&typed));
            assert_ne!(typed, key(json!({"username":"bob@example.com"})));
            assert_eq!(key(json!({"username":"Ace"})), "Ace");
        }
    }

    #[test]
    fn export_cursors_are_typed_and_bound_to_account() {
        let uid = Uuid::new_v4().to_string();
        let after = json!({"account":"me","requests":uid,"messages":"9223372036854775807"});
        assert_eq!(
            export_cursor(&after, "me", "requests"),
            Ok(Some(uid.as_str()))
        );
        assert_eq!(
            export_cursor(&after, "me", "messages"),
            Ok(Some("9223372036854775807"))
        );
        assert_eq!(export_cursor(&after, "me", "blocks"), Ok(None));
        let pair = format!("{uid}{uid}");
        let refund_page = json!({"account":"me","refunds":pair});
        assert_eq!(
            export_cursor(&refund_page, "me", "refunds"),
            Ok(Some(pair.as_str()))
        );
        assert_eq!(export_cursor(&refund_page, "me", "payments"), Ok(None));
        assert_eq!(export_cursor(&after, "other", "requests"), Err(BAD_CURSOR));
        assert_eq!(export_cursor(&Value::Null, "me", "reports"), Ok(Some("0")));
        for bad in [
            json!("0"),
            json!("-1"),
            json!("9223372036854775808"),
            json!(3),
            json!("x"),
        ] {
            let after = json!({"account":"me","reports":bad,"blocks":bad});
            assert_eq!(export_cursor(&after, "me", "reports"), Err(BAD_CURSOR));
            assert_eq!(export_cursor(&after, "me", "blocks"), Err(BAD_CURSOR));
        }
    }

    #[test]
    fn export_seeks_after_last_included_row_only_when_more_exist() {
        let rows: Vec<_> = (1..=PAGE + 1).map(|i| (i.to_string(), json!(i))).collect();
        let mut next = Value::Null;
        export_page(rows[..PAGE].to_vec(), "messages", &mut next);
        assert!(next.is_null());
        let page = export_page(rows, "messages", &mut next);
        assert_eq!(page.as_array().unwrap().len(), PAGE);
        assert_eq!(page[PAGE - 1], PAGE);
        assert_eq!(next["messages"], PAGE.to_string());
    }

    #[test]
    fn usernames_are_validated() {
        assert!(valid_username("Ace_Player"));
        assert!(valid_username("abc"));
        assert!(valid_username(&"a".repeat(20)));
        assert!(!valid_username("ab"));
        assert!(!valid_username(&"a".repeat(21)));
        assert!(!valid_username("bad name"));
        assert!(!valid_username("bad-name"));
        assert!(!valid_username("ÄceÄ"));
    }

    #[test]
    fn token_hash_is_sha256_and_not_the_token() {
        let hashed = token_hash("some-token");
        assert_eq!(hashed.len(), 32);
        assert_ne!(hashed, b"some-token".to_vec());
        assert_eq!(hashed, token_hash("some-token"));
        assert_ne!(hashed, token_hash("other-token"));
    }

    #[test]
    fn dummy_hash_parses() {
        assert!(dummy_hash().starts_with("$argon2id$"));
        assert!(PasswordHash::new(dummy_hash()).is_ok());
    }

    #[tokio::test]
    async fn hash_and_verify_round_trip() {
        let hash = hash_password(PASSWORD).await.unwrap();
        assert!(hash.starts_with("$argon2id$") && !hash.contains(PASSWORD));
        assert!(verify_password(PASSWORD, Some(hash.clone())).await.unwrap());
        assert!(!verify_password("wrong password", Some(hash)).await.unwrap());
        assert!(!verify_password(PASSWORD, None).await.unwrap());
        assert_eq!(
            verify_password(PASSWORD, Some("garbage".into())).await,
            Err(FAILED)
        );
    }
}
