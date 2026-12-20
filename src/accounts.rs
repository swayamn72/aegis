use crate::market::ActionError;
use std::sync::OnceLock;

use argon2::Argon2;
use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::task::spawn_blocking;
use uuid::Uuid;

type Outcome = Result<Value, (u16, &'static str)>;

const SESSION_SECS: i64 = 30 * 86_400;
const MAX_FAILURES: i32 = 5;
const COOLDOWN_SECS: i64 = 15 * 60;

const FAILED: (u16, &str) = (500, "Something went wrong. Please try again.");
const WRONG_LOGIN: (u16, &str) = (401, "Wrong username or password.");
const SIGN_IN: (u16, &str) = (401, "Sign in to continue.");
const BAD_BIRTH_DATE: (u16, &str) = (400, "Enter a valid date of birth.");
const UNDERAGE: (u16, &str) = (403, "Aegis accounts are for players 18 and older.");

#[derive(serde::Serialize)]
pub struct User {
    pub username: String,
    verified: bool,
    pub adult: bool,
}

fn user_info(username: String, verified: bool, adult: bool) -> User {
    User {
        username,
        verified,
        adult,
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

fn require_adult(birth: &str, now: i64) -> Result<(), (u16, &'static str)> {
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

pub async fn register(
    db: &PgPool,
    username: &str,
    password: &str,
    birth: &str,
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
        "INSERT INTO account_users (id, username, username_key, password_hash, created_at, adult_confirmed_at)
         VALUES ($1, $2, $3, $4, $5, $5) ON CONFLICT (username_key) DO NOTHING",
    )
    .bind(&id)
    .bind(username)
    .bind(username.to_ascii_lowercase())
    .bind(&hash)
    .bind(now)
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
    tx.commit().await.map_err(|_| FAILED)?;
    let user = user_info(username.to_owned(), false, true);
    session(db, id, user, now).await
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

pub async fn login(
    db: &PgPool,
    username: &str,
    password: &str,
    now: i64,
) -> Result<Value, ActionError> {
    let username = username.trim();
    if !valid_username(username) || password.chars().count() > 128 {
        return Err(WRONG_LOGIN.into());
    }
    let key = username.to_ascii_lowercase();
    // Charge the attempt before hashing so parallel guesses cannot slip past the lock.
    check_attempt(db, &key, now).await?;

    let account: Option<(String, String, String, bool, bool)> = sqlx::query_as(
        "SELECT id, username, password_hash, verified, adult_confirmed_at IS NOT NULL
         FROM account_users WHERE username_key = $1",
    )
    .bind(&key)
    .fetch_optional(db)
    .await
    .map_err(|_| FAILED)?;
    let (account, stored) = match account {
        Some((id, name, hash, verified, adult)) => {
            (Some((id, user_info(name, verified, adult))), Some(hash))
        }
        None => (None, None),
    };
    // Unknown usernames still pay for a verify so timing does not reveal which accounts exist.
    let verified = verify_password(password, stored).await?;

    match account {
        Some((id, user)) if verified => {
            sqlx::query("DELETE FROM account_login_failures WHERE username_key = $1")
                .bind(&key)
                .execute(db)
                .await
                .map_err(|_| FAILED)?;
            Ok(session(db, id, user, now).await?)
        }
        _ => {
            prune_failures(db, now).await?;
            Err(WRONG_LOGIN.into())
        }
    }
}

pub async fn resolve(
    db: &PgPool,
    token: &str,
    now: i64,
) -> Result<Option<(String, User)>, sqlx::Error> {
    let row: Option<(String, String, bool, bool)> = sqlx::query_as(
        "SELECT u.id, u.username, u.verified, u.adult_confirmed_at IS NOT NULL FROM account_sessions s
         JOIN account_users u ON u.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > $2",
    )
    .bind(token_hash(token))
    .bind(now)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(id, name, verified, adult)| (id, user_info(name, verified, adult))))
}

pub async fn logout(db: &PgPool, token: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM account_sessions WHERE token_hash = $1")
        .bind(token_hash(token))
        .execute(db)
        .await?;
    Ok(())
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
        Uuid::parse_str(s).is_ok_and(|u| u.to_string() == s)
    };
    valid.then_some(Some(s)).ok_or(BAD_CURSOR)
}

fn export_page(mut rows: Vec<(String, Value)>, field: &str, next: &mut Value) -> Value {
    if rows.len() > PAGE {
        rows.truncate(PAGE);
        next[field] = Value::String(rows[PAGE - 1].0.clone());
    }
    Value::Array(rows.into_iter().map(|(_, data)| data).collect())
}

pub async fn export(db: &PgPool, id: &str, body: &Value) -> Outcome {
    let after = &body["after"];
    let mut data = sqlx::query_scalar::<_, Value>(
        "SELECT jsonb_build_object(
            'account', jsonb_build_object('id',u.id,'username',u.username,'verified',u.verified,'created_at',u.created_at),
            'coach', (SELECT to_jsonb(p) FROM coach_profiles p WHERE p.account_id=u.id),
            'player_card', (SELECT to_jsonb(c) - 'account_id' FROM player_cards c WHERE c.account_id=u.id),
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
        ("requests",
         "SELECT r.id, jsonb_build_object('id',r.id,'coach',c.username,'player',p.username,
                 'slot',r.slot,'kind',r.kind,'price',r.price,'status',r.status,'created',r.created)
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
         "SELECT r.id::text, jsonb_build_object('id',r.id::text,'target',u.username,'request_id',r.request_id,
                 'reason',r.reason,'note',r.note,'created',r.created,'status',r.status)
          FROM reports r JOIN account_users u ON u.id=r.target
          WHERE r.reporter=$1 AND r.id>$2::text::bigint ORDER BY r.id LIMIT $3"),
        ("reviews",
         "SELECT r.request_id, jsonb_build_object('request_id',r.request_id,'coach',u.username,
                 'rating',r.rating,'text',r.text,'created',r.created)
          FROM reviews r JOIN account_users u ON u.id=r.coach
          WHERE r.player=$1 AND r.request_id>$2 ORDER BY r.request_id LIMIT $3"),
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

pub async fn delete_account(
    db: &PgPool,
    id: &str,
    username: &str,
    token: &str,
    body: &Value,
    now: i64,
) -> Result<Value, ActionError> {
    let pass = deletion_password(body, username)?;
    let key = username.to_ascii_lowercase();
    check_attempt(db, &key, now).await?;
    // Don't occupy a connection or hold row locks while hashing.
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM account_users WHERE id=$1")
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(|_| FAILED)?
        .ok_or(SIGN_IN)?;
    if !verify_password(pass, Some(hash.clone())).await? {
        return Err((403, "Incorrect current password.").into());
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

async fn session(db: &PgPool, account: String, user: User, now: i64) -> Outcome {
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query("DELETE FROM account_sessions WHERE expires_at <= $1")
        .bind(now)
        .execute(db)
        .await
        .map_err(|_| FAILED)?;
    sqlx::query(
        "INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)",
    )
    .bind(token_hash(&token))
    .bind(&account)
    .bind(now + SESSION_SECS)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    let mut data = json!(user);
    data["token"] = Value::String(token);
    Ok(data)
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
        "DELETE FROM account_login_failures WHERE locked_until <= $1 AND updated_at <= $1 - $2",
    )
    .bind(now)
    .bind(COOLDOWN_SECS)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    Ok(())
}

async fn hash_password(password: &str) -> Result<String, (u16, &'static str)> {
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

fn token_hash(token: &str) -> Vec<u8> {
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
