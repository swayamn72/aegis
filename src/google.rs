//! Google sign-in with the OpenID Connect authorization code flow, PKCE, state and nonce.
//!
//! The server talks to Google directly; no Google script runs in the page. The ID token
//! comes straight from Google's token endpoint over TLS, so its signature is not checked
//! (OpenID Connect Core 3.1.3.7); issuer, audience, expiry and nonce are.
//!
//! The client that starts a sign-in sends a secret `binding` (only its hash is stored).
//! The callback hands a fresh one-time `ticket` to whichever browser finished the Google
//! step. Finishing needs both, so neither a forwarded Google link nor a leaked ticket
//! signs anyone in. Aegis stores only a SHA-256 of Google's account id.

use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use argon2::password_hash::rand_core::{OsRng, RngCore};
use hyper::header::{CACHE_CONTROL, CONTENT_TYPE, LOCATION};
use hyper::{Body, Response, StatusCode};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::accounts::{self, FAILED, NEED_TERMS, SIGN_IN, SUSPENDED};
use crate::market::ActionError;

const LIFETIME: i64 = 10 * 60;
const AUTHORIZE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const ISSUERS: [&str; 2] = ["https://accounts.google.com", "accounts.google.com"];
const APP_RETURN: &str = "app.aegis.play://google";
const UNAVAILABLE: (u16, &str) = (404, "Google sign-in is not available.");
const EXPIRED: (u16, &str) = (400, "That Google sign-in expired. Please try again.");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Off,
    Fake,
    On,
}

#[derive(Debug)]
struct Config {
    mode: Mode,
    client_id: String,
    client_secret: String,
    public_url: String,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

pub(crate) fn origin_ok(url: &str, local: bool) -> bool {
    let rest = if let Some(rest) = url.strip_prefix("https://") {
        rest
    } else if local {
        // Google accepts plain http only for localhost redirect URIs.
        match url.strip_prefix("http://") {
            Some(rest) if rest == "localhost" || rest.starts_with("localhost:") => rest,
            _ => return false,
        }
    } else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 200
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-.:".contains(&b))
}

fn configure(get: impl Fn(&str) -> Option<String>) -> Result<Config, String> {
    let local = get("AEGIS_LOCAL_HTTP").as_deref() == Some("1");
    let config = |mode, client_id: String, client_secret: String, public_url: String| Config {
        mode,
        client_id,
        client_secret,
        public_url,
    };
    match get("AEGIS_GOOGLE").as_deref().unwrap_or("off") {
        "off" => Ok(config(
            Mode::Off,
            String::new(),
            String::new(),
            String::new(),
        )),
        "fake" if local => Ok(config(
            Mode::Fake,
            "fake".into(),
            String::new(),
            String::new(),
        )),
        "fake" => {
            Err("AEGIS_GOOGLE=fake is for local testing and needs AEGIS_LOCAL_HTTP=1.".into())
        }
        "on" => {
            let id = get("AEGIS_GOOGLE_CLIENT_ID")
                .filter(|v| {
                    v.len() <= 200
                        && v.ends_with(".apps.googleusercontent.com")
                        && v.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
                })
                .ok_or("AEGIS_GOOGLE_CLIENT_ID must be a Google OAuth web client id.")?;
            let secret = get("AEGIS_GOOGLE_CLIENT_SECRET")
                .filter(|v| {
                    !v.is_empty() && v.len() <= 200 && v.bytes().all(|b| b.is_ascii_graphic())
                })
                .ok_or("AEGIS_GOOGLE_CLIENT_SECRET is missing.")?;
            let url = get("AEGIS_PUBLIC_URL")
                .filter(|v| origin_ok(v, local))
                .ok_or(
                    "AEGIS_PUBLIC_URL must be the site's https origin, without a trailing slash.",
                )?;
            Ok(config(Mode::On, id, secret, url))
        }
        _ => Err("AEGIS_GOOGLE must be off, fake or on.".into()),
    }
}

pub fn init() -> Result<(), String> {
    let config = configure(|name| std::env::var(name).ok())?;
    let _ = CONFIG.set(config);
    Ok(())
}

pub fn mode() -> Mode {
    CONFIG.get().map_or(Mode::Off, |c| c.mode)
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub(crate) fn b64url(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (u32::from(*b) << (16 - 8 * i)));
        for i in 0..=chunk.len() {
            out.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

pub(crate) fn b64url_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut bits, mut count) = (0u32, 0);
    for c in text.bytes() {
        let v = B64.iter().position(|&b| b == c)? as u32;
        bits = bits << 6 | v;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
            bits &= (1 << count) - 1;
        }
    }
    // A lone trailing character (6 bits) is never valid base64.
    (text.len() % 4 != 1).then_some(out)
}

fn random(bytes: usize) -> String {
    let mut buf = vec![0; bytes];
    OsRng.fill_bytes(&mut buf);
    b64url(&buf)
}

fn digest(text: &str) -> Vec<u8> {
    Sha256::digest(text.as_bytes()).to_vec()
}

fn secret_ok(text: &str) -> bool {
    (32..=128).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn query(uri: &hyper::Uri, name: &str) -> Option<String> {
    uri.query()?
        .split('&')
        .find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
        .and_then(decode)
        .filter(|v| v.len() <= 2048)
}

/// The account id ("sub") from a token response's ID token, after checking its claims.
fn checked_sub(id_token: &str, client_id: &str, nonce: &str, now: i64) -> Option<String> {
    let payload = id_token.split('.').nth(1)?;
    let claims: Value = serde_json::from_slice(&b64url_decode(payload)?).ok()?;
    let sub = claims["sub"].as_str()?;
    let ok = ISSUERS.contains(&claims["iss"].as_str()?)
        && claims["aud"].as_str()? == client_id
        && claims["exp"].as_i64()? > now
        && claims["iat"].as_i64().is_none_or(|iat| iat <= now + 300)
        && claims["nonce"].as_str()? == nonce
        && (1..=255).contains(&sub.len());
    ok.then(|| sub.to_owned())
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("HTTP client")
    })
}

async fn exchange(code: &str, verifier: &str, nonce: &str, now: i64) -> Option<String> {
    let config = CONFIG.get()?;
    if config.mode == Mode::Fake {
        let sub = code.strip_prefix("fake.")?;
        return (!sub.is_empty()
            && sub.len() <= 64
            && sub
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
        .then(|| sub.to_owned());
    }
    let body = format!(
        "grant_type=authorization_code&code={}&client_id={}&client_secret={}&redirect_uri={}&code_verifier={}",
        encode(code),
        encode(&config.client_id),
        encode(&config.client_secret),
        encode(&format!("{}/auth/google/callback", config.public_url)),
        encode(verifier),
    );
    let res = client()
        .post(TOKEN)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        eprintln!("Google token exchange refused: {}", res.status());
        return None;
    }
    let data: Value = res.json().await.ok()?;
    let sub = checked_sub(data["id_token"].as_str()?, &config.client_id, nonce, now);
    if sub.is_none() {
        eprintln!("Google ID token failed its checks.");
    }
    sub
}

pub fn options() -> Value {
    json!({"google": mode() != Mode::Off})
}

/// Begin a sign-in, a link to the signed-in account, or a confirmation for a sensitive step.
pub async fn start(
    db: &PgPool,
    body: &Value,
    actor: Option<(&str, &str, &str)>,
    native: bool,
    now: i64,
) -> Result<Value, ActionError> {
    let config = CONFIG
        .get()
        .filter(|c| c.mode != Mode::Off)
        .ok_or(UNAVAILABLE)?;
    let purpose = match body["purpose"].as_str() {
        Some(p @ ("signin" | "link" | "confirm")) => p,
        _ => return Err((400, "Choose how to use Google sign-in.").into()),
    };
    let binding = body["binding"]
        .as_str()
        .filter(|b| secret_ok(b))
        .ok_or((400, "Please reload and try again."))?;
    let (account, session) = if purpose == "signin" {
        (None, None)
    } else {
        let (id, username, token) = actor.ok_or(SIGN_IN)?;
        let linked: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM account_google WHERE account_id=$1)")
                .bind(id)
                .fetch_one(db)
                .await
                .map_err(|_| FAILED)?;
        if purpose == "link" {
            if linked {
                return Err((409, "Google sign-in is already linked.").into());
            }
            accounts::confirm_password(db, id, username, body, now).await?;
        } else if !linked {
            return Err((409, "Link Google sign-in first.").into());
        }
        (Some(id), Some(accounts::token_hash(token)))
    };
    // Clear a few abandoned attempts; the daily retention run removes the rest.
    sqlx::query(
        "DELETE FROM google_logins WHERE state_hash IN
         (SELECT state_hash FROM google_logins WHERE expires<=$1 LIMIT 32 FOR UPDATE SKIP LOCKED)",
    )
    .bind(now)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    let (state, verifier, nonce) = (random(32), random(32), random(24));
    sqlx::query(
        "INSERT INTO google_logins (state_hash, binding_hash, verifier, nonce, purpose, account_id,
             session_hash, native, created, expires)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    )
    .bind(digest(&state))
    .bind(digest(binding))
    .bind(&verifier)
    .bind(&nonce)
    .bind(purpose)
    .bind(account)
    .bind(session)
    .bind(native)
    .bind(now)
    .bind(now + LIFETIME)
    .execute(db)
    .await
    .map_err(|_| FAILED)?;
    let url = if config.mode == Mode::Fake {
        format!("/auth/google/fake?state={state}")
    } else {
        let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
        format!(
            "{AUTHORIZE}?client_id={}&redirect_uri={}&response_type=code&scope=openid&state={state}\
             &nonce={nonce}&code_challenge={challenge}&code_challenge_method=S256&prompt=select_account",
            encode(&config.client_id),
            encode(&format!("{}/auth/google/callback", config.public_url)),
        )
    };
    Ok(json!({"url":url}))
}

fn redirect(to: &str) -> Response<Body> {
    Response::builder()
        .status(StatusCode::SEE_OTHER)
        .header(LOCATION, to)
        .header(CACHE_CONTROL, "no-store")
        .header("Referrer-Policy", "no-referrer")
        .body(Body::empty())
        .unwrap()
}

fn page(status: StatusCode, html: String) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "text/html; charset=utf-8")
        .header(CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .header(
            "Content-Security-Policy",
            "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        )
        .body(html.into())
        .unwrap()
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

/// Google returns here. Record the account id and send the ticket to the browser or app.
pub async fn callback(uri: &hyper::Uri) -> Response<Body> {
    let failed = |native: bool| {
        redirect(if native {
            "app.aegis.play://google?failed=1"
        } else {
            "/?google=failed"
        })
    };
    if mode() == Mode::Off {
        return page(StatusCode::NOT_FOUND, "Not found".into());
    }
    // Attempts are limited when they start. An unknown state costs one indexed lookup and
    // never reaches Google.
    let (Some(db), Some(state)) = (crate::market::pool(), query(uri, "state")) else {
        return failed(false);
    };
    let now = now();
    let ticket = random(32);
    let claimed: Option<(String, String, bool)> = sqlx::query_as(
        "UPDATE google_logins SET ticket_hash=$2
         WHERE state_hash=$1 AND ticket_hash IS NULL AND expires>$3
         RETURNING verifier, nonce, native",
    )
    .bind(digest(&state))
    .bind(digest(&ticket))
    .bind(now)
    .fetch_optional(db)
    .await
    .unwrap_or(None);
    let Some((verifier, nonce, native)) = claimed else {
        return failed(false);
    };
    let sub = match query(uri, "code") {
        Some(code) if query(uri, "error").is_none() => {
            exchange(&code, &verifier, &nonce, now).await
        }
        _ => None,
    };
    let Some(sub) = sub else {
        return failed(native);
    };
    let saved = sqlx::query("UPDATE google_logins SET sub_hash=$2, expires=$3 WHERE state_hash=$1")
        .bind(digest(&state))
        .bind(digest(&sub))
        .bind(now + LIFETIME)
        .execute(db)
        .await;
    if saved.is_err() {
        return failed(native);
    }
    if native {
        redirect(&format!("{APP_RETURN}?ticket={ticket}"))
    } else {
        redirect(&format!("/?google={ticket}"))
    }
}

/// Local test stand-in for Google's consent screen. Only with AEGIS_GOOGLE=fake.
pub fn fake_page(uri: &hyper::Uri) -> Response<Body> {
    if mode() != Mode::Fake {
        return page(StatusCode::NOT_FOUND, "Not found".into());
    }
    let Some(state) = query(uri, "state").filter(|s| secret_ok(s)) else {
        return page(StatusCode::BAD_REQUEST, "Missing sign-in state.".into());
    };
    if query(uri, "cancel").is_some() {
        return redirect(&format!(
            "/auth/google/callback?state={state}&error=access_denied"
        ));
    }
    if let Some(sub) = query(uri, "fake_sub").filter(|s| {
        (1..=64).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    }) {
        return redirect(&format!(
            "/auth/google/callback?state={state}&code=fake.{sub}"
        ));
    }
    page(
        StatusCode::OK,
        format!(
            "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content=\"width=device-width\">\
             <title>Test Google sign-in</title><h1>Test Google sign-in</h1>\
             <p>Local test mode. No real Google account is used.</p>\
             <form method=get action=/auth/google/fake><input type=hidden name=state value=\"{state}\">\
             <label>Test Google account id <input name=fake_sub required pattern=\"[A-Za-z0-9_\\-]{{1,64}}\"></label> \
             <button>Continue</button></form>\
             <form method=get action=/auth/google/fake><input type=hidden name=state value=\"{state}\">\
             <input type=hidden name=cancel value=1><button>Cancel</button></form>"
        ),
    )
}

type PendingRow = (String, Option<String>, Option<Vec<u8>>, Vec<u8>);

struct Pending {
    purpose: String,
    account: Option<String>,
    session: Option<Vec<u8>>,
    sub: Vec<u8>,
}

async fn pending(db: &PgPool, body: &Value, now: i64) -> Result<(Vec<u8>, Pending), ActionError> {
    let (Some(ticket), Some(binding)) = (
        body["ticket"].as_str().filter(|t| secret_ok(t)),
        body["binding"].as_str().filter(|b| secret_ok(b)),
    ) else {
        return Err(EXPIRED.into());
    };
    let ticket = digest(ticket);
    let row: Option<PendingRow> = sqlx::query_as(
        "SELECT purpose, account_id, session_hash, sub_hash FROM google_logins
         WHERE ticket_hash=$1 AND binding_hash=$2 AND expires>$3 AND sub_hash IS NOT NULL",
    )
    .bind(&ticket)
    .bind(digest(binding))
    .bind(now)
    .fetch_optional(db)
    .await
    .map_err(|_| FAILED)?;
    let (purpose, account, session, sub) = row.ok_or(EXPIRED)?;
    Ok((
        ticket,
        Pending {
            purpose,
            account,
            session,
            sub,
        },
    ))
}

/// Complete the step the ticket was issued for.
pub async fn finish(
    db: &PgPool,
    body: &Value,
    actor: Option<(&str, &str)>,
    native: bool,
    now: i64,
) -> Result<Value, ActionError> {
    if mode() == Mode::Off {
        return Err(UNAVAILABLE.into());
    }
    let (ticket, p) = pending(db, body, now).await?;
    let mut tx = db.begin().await.map_err(|_| FAILED)?;
    if p.purpose == "signin" {
        let account: Option<(String, String, bool, bool, bool)> = sqlx::query_as(
            "SELECT u.id, u.username, u.verified, u.adult_confirmed_at IS NOT NULL, u.suspended_at IS NOT NULL
             FROM account_google g JOIN account_users u ON u.id=g.account_id
             WHERE g.sub_hash=$1 FOR UPDATE OF u",
        )
        .bind(&p.sub)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|_| FAILED)?;
        let Some((id, name, verified, adult, suspended)) = account else {
            // Keep the ticket for google_register.
            return Ok(json!({"needsAccount":true}));
        };
        if suspended {
            return Err(SUSPENDED.into());
        }
        consume(&mut tx, &ticket).await?;
        let user = accounts::user_info(name, verified, adult);
        let data =
            accounts::session(&mut tx, &id, user, accounts::device(native, body, now), now).await?;
        tx.commit().await.map_err(|_| FAILED)?;
        return Ok(data);
    }
    // Linking and confirming belong to the session that started them.
    let (id, token) = actor.ok_or(SIGN_IN)?;
    if p.account.as_deref() != Some(id) || p.session != Some(accounts::token_hash(token)) {
        return Err(SIGN_IN.into());
    }
    consume(&mut tx, &ticket).await?;
    if p.purpose == "link" {
        let added = sqlx::query(
            "INSERT INTO account_google (account_id, sub_hash, linked_at) VALUES ($1,$2,$3)
             ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(&p.sub)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|_| FAILED)?
        .rows_affected();
        if added == 0 {
            return Err((
                409,
                "That Google account is already linked to an Aegis account.",
            )
                .into());
        }
        tx.commit().await.map_err(|_| FAILED)?;
        return Ok(json!({"linked":true}));
    }
    let confirmed = sqlx::query(
        "UPDATE account_sessions s SET google_confirmed_at=$4
         FROM account_google g
         WHERE s.token_hash=$1 AND s.account_id=$2 AND g.account_id=$2 AND g.sub_hash=$3 AND s.expires_at>$4",
    )
    .bind(accounts::token_hash(token))
    .bind(id)
    .bind(&p.sub)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| FAILED)?
    .rows_affected();
    if confirmed == 0 {
        return Err((403, "Use the Google account linked to this Aegis account.").into());
    }
    tx.commit().await.map_err(|_| FAILED)?;
    Ok(json!({"confirmed":true}))
}

async fn consume(db: &mut sqlx::PgConnection, ticket: &[u8]) -> Result<(), ActionError> {
    let used = sqlx::query("DELETE FROM google_logins WHERE ticket_hash=$1")
        .bind(ticket)
        .execute(db)
        .await
        .map_err(|_| FAILED)?
        .rows_affected();
    if used == 1 {
        Ok(())
    } else {
        Err(EXPIRED.into())
    }
}

/// Create an Aegis account for a first Google sign-in. The usual username, age and terms rules apply.
pub async fn register(
    db: &PgPool,
    body: &Value,
    native: bool,
    now: i64,
) -> Result<Value, ActionError> {
    if mode() == Mode::Off {
        return Err(UNAVAILABLE.into());
    }
    if body["acceptTerms"] != Value::Bool(true) {
        return Err(NEED_TERMS.into());
    }
    let (ticket, p) = pending(db, body, now).await?;
    if p.purpose != "signin" {
        return Err(EXPIRED.into());
    }
    let username = body["username"].as_str().unwrap_or_default();
    let birth = body["birthDate"].as_str().unwrap_or_default();
    // Nobody knows this password. The owner can set one later with a recovery code.
    let unusable = accounts::new_token();
    let device = accounts::device(native, body, now);
    let data =
        accounts::register(db, username, &unusable, birth, device, Some(&p.sub), now).await?;
    // The account exists now; a failure here only leaves an attempt that expires.
    let _ = sqlx::query("DELETE FROM google_logins WHERE ticket_hash=$1")
        .bind(ticket)
        .execute(db)
        .await;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| ((*k).into(), (*v).into()))
            .collect();
        move |name| {
            pairs
                .iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.clone())
        }
    }

    #[test]
    fn off_by_default_and_fake_only_locally() {
        assert_eq!(configure(env(&[])).unwrap().mode, Mode::Off);
        assert!(configure(env(&[("AEGIS_GOOGLE", "fake")])).is_err());
        let fake = configure(env(&[("AEGIS_GOOGLE", "fake"), ("AEGIS_LOCAL_HTTP", "1")]));
        assert_eq!(fake.unwrap().mode, Mode::Fake);
        assert!(configure(env(&[("AEGIS_GOOGLE", "yes")])).is_err());
    }

    #[test]
    fn on_needs_a_web_client_secret_and_https_origin() {
        let id = "123-abc.apps.googleusercontent.com";
        let base = [
            ("AEGIS_GOOGLE", "on"),
            ("AEGIS_GOOGLE_CLIENT_ID", id),
            ("AEGIS_GOOGLE_CLIENT_SECRET", "GOCSPX-test"),
        ];
        let with = |url: &str, local: bool| {
            let mut pairs = base.to_vec();
            pairs.push(("AEGIS_PUBLIC_URL", url));
            if local {
                pairs.push(("AEGIS_LOCAL_HTTP", "1"));
            }
            configure(env(&pairs))
        };
        assert_eq!(with("https://aegis.example", false).unwrap().mode, Mode::On);
        assert!(with("https://aegis.example/", false).is_err());
        assert!(with("https://aegis.example/path", false).is_err());
        assert!(with("http://aegis.example", true).is_err());
        assert!(with("http://localhost:4173", false).is_err());
        assert!(with("http://localhost:4173", true).is_ok());
        assert!(configure(env(&base[..2])).is_err());
        assert!(
            configure(env(&[
                ("AEGIS_GOOGLE", "on"),
                ("AEGIS_GOOGLE_CLIENT_ID", "nope")
            ]))
            .is_err()
        );
    }

    #[test]
    fn base64url_round_trips_without_padding() {
        for len in 0..40 {
            let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + 11) as u8).collect();
            let text = b64url(&bytes);
            assert!(!text.contains('='));
            assert_eq!(b64url_decode(&text).unwrap(), bytes);
        }
        // RFC 7636 appendix B.
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            b64url(&Sha256::digest(verifier.as_bytes())),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert!(b64url_decode("abc=").is_none());
        assert!(b64url_decode("a").is_none());
    }

    #[test]
    fn percent_encoding_round_trips() {
        let code = "4/0Ab_cD+ef/gh=";
        assert_eq!(encode(code), "4%2F0Ab_cD%2Bef%2Fgh%3D");
        assert_eq!(decode(&encode(code)).unwrap(), code);
        assert!(decode("%zz").is_none());
        let uri: hyper::Uri = "/auth/google/callback?state=abc&code=4%2F0A"
            .parse()
            .unwrap();
        assert_eq!(query(&uri, "code").unwrap(), "4/0A");
        assert!(query(&uri, "error").is_none());
    }

    fn token(claims: Value) -> String {
        format!("e30.{}.sig", b64url(claims.to_string().as_bytes()))
    }

    #[test]
    fn id_token_claims_are_checked() {
        let good = json!({"iss":"https://accounts.google.com","aud":"client","exp":2000,"iat":900,
            "nonce":"n0nce","sub":"1234567890"});
        assert_eq!(
            checked_sub(&token(good.clone()), "client", "n0nce", 1000).unwrap(),
            "1234567890"
        );
        let mut legacy = good.clone();
        legacy["iss"] = json!("accounts.google.com");
        assert!(checked_sub(&token(legacy), "client", "n0nce", 1000).is_some());
        for (key, bad) in [
            ("iss", json!("https://evil.example")),
            ("aud", json!("other")),
            ("exp", json!(999)),
            ("iat", json!(2000)),
            ("nonce", json!("replayed")),
            ("sub", json!("")),
        ] {
            let mut claims = good.clone();
            claims[key] = bad;
            assert!(
                checked_sub(&token(claims), "client", "n0nce", 1000).is_none(),
                "{key}"
            );
        }
        let mut missing = good.clone();
        missing.as_object_mut().unwrap().remove("nonce");
        assert!(checked_sub(&token(missing), "client", "n0nce", 1000).is_none());
        assert!(checked_sub("not-a-token", "client", "n0nce", 1000).is_none());
    }

    #[test]
    fn secrets_are_url_safe_and_long() {
        assert!(secret_ok(&random(32)));
        assert!(!secret_ok("short"));
        assert!(!secret_ok(&"a".repeat(129)));
        assert!(!secret_ok(&format!("{}<", "a".repeat(40))));
    }
}
