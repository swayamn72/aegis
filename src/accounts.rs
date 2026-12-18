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

pub async fn register(db: &PgPool, username: &str, password: &str, now: i64) -> Outcome {
    let username = username.trim();
    if !valid_username(username) {
        return Err((400, "Usernames are 3-20 letters, numbers or underscores."));
    }
    if !(10..=128).contains(&password.chars().count()) {
        return Err((400, "Passwords need 10-128 characters."));
    }
    let hash = hash_password(password).await?;
    let id = Uuid::new_v4().to_string();
    let added = sqlx::query(
        "INSERT INTO account_users (id, username, username_key, password_hash, created_at)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username_key) DO NOTHING",
    )
    .bind(&id)
    .bind(username)
    .bind(username.to_ascii_lowercase())
    .bind(&hash)
    .bind(now)
    .execute(db)
    .await
    .map_err(|_| FAILED)?
    .rows_affected();
    if added == 0 {
        return Err((409, "That username is taken."));
    }
    session(db, id, username.to_owned(), now).await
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
    let until = charge_attempt(db, &key, now).await?;
    if until > now {
        return Err(ActionError::Limited(
            (until - now) as u64,
            "Too many attempts. Try again in a few minutes.",
        ));
    }

    let account: Option<(String, String, String)> = sqlx::query_as(
        "SELECT id, username, password_hash FROM account_users WHERE username_key = $1",
    )
    .bind(&key)
    .fetch_optional(db)
    .await
    .map_err(|_| FAILED)?;
    let (account, stored) = match account {
        Some((id, name, hash)) => (Some((id, name)), Some(hash)),
        None => (None, None),
    };
    // Unknown usernames still pay for a verify so timing does not reveal which accounts exist.
    let verified = verify_password(password, stored).await?;

    match account {
        Some((id, name)) if verified => {
            sqlx::query("DELETE FROM account_login_failures WHERE username_key = $1")
                .bind(&key)
                .execute(db)
                .await
                .map_err(|_| FAILED)?;
            Ok(session(db, id, name, now).await?)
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
) -> Result<Option<(String, String)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT u.id, u.username FROM account_sessions s
         JOIN account_users u ON u.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > $2",
    )
    .bind(token_hash(token))
    .bind(now)
    .fetch_optional(db)
    .await
}

pub async fn logout(db: &PgPool, token: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM account_sessions WHERE token_hash = $1")
        .bind(token_hash(token))
        .execute(db)
        .await?;
    Ok(())
}

async fn session(db: &PgPool, account: String, username: String, now: i64) -> Outcome {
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
    Ok(json!({ "account": account, "username": username, "token": token }))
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
