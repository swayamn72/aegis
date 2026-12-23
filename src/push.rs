//! Alerts for phones and browsers while Aegis is closed.
//!
//! Database triggers (migration 0025) queue an alert in the same transaction as the booking
//! or message. One worker per instance claims due rows with a short lease and sends them:
//! Android through Firebase Cloud Messaging, iPhone through Apple's push service, and
//! browsers through Web Push, encrypted so only that browser can read it (RFC 8291).
//! Alerts name the other person but never include message text.

use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::Url;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{
    ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair, RSA_PKCS1_SHA256, RsaKeyPair,
};
use ring::{aead, agreement, hkdf};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::accounts::token_hash;
use crate::google::{b64url, b64url_decode};
use crate::market::DB_ERROR;

type Fail = (u16, &'static str);

const TOPIC: &str = "app.aegis.play";
const OFF: Fail = (404, "Alerts are not available.");
const BAD: Fail = (400, "This device could not be registered for alerts.");
const TTL: i64 = 3600;
const MAX_DEVICES: i64 = 10;
const FCM: &str = "https://fcm.googleapis.com";
const GOOGLE_TOKEN: &str = "https://oauth2.googleapis.com/token";
// The browser hands us its push URL. Only the real services are ever contacted.
const WEB_HOSTS: [&str; 2] = ["fcm.googleapis.com", "updates.push.services.mozilla.com"];
const WEB_SUFFIXES: [&str; 2] = [".push.apple.com", ".notify.windows.com"];

struct Fcm {
    email: String,
    project: String,
    key: RsaKeyPair,
    token: tokio::sync::Mutex<Option<(String, i64)>>,
}

struct Apns {
    key: EcdsaKeyPair,
    key_id: String,
    team: String,
    base: String,
    token: Mutex<Option<(String, i64)>>,
}

struct Web {
    key: EcdsaKeyPair,
    contact: String,
}

struct Config {
    // Local tests point every service at a stub on this computer.
    fake: Option<String>,
    fcm: Option<Fcm>,
    apns: Option<Apns>,
    web: Option<Web>,
    client: reqwest::Client,
}

static CONFIG: OnceLock<Option<Config>> = OnceLock::new();

fn pem(text: &str) -> Option<Vec<u8>> {
    let body: String = text
        .trim()
        .strip_prefix("-----BEGIN PRIVATE KEY-----")?
        .strip_suffix("-----END PRIVATE KEY-----")?
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '=')
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    b64url_decode(&body)
}

fn ec_key(text: &str) -> Option<EcdsaKeyPair> {
    EcdsaKeyPair::from_pkcs8(
        &ECDSA_P256_SHA256_FIXED_SIGNING,
        &pem(text)?,
        &SystemRandom::new(),
    )
    .ok()
}

fn configure(
    get: impl Fn(&str) -> Option<String>,
    read: impl Fn(&str) -> Option<String>,
) -> Result<Option<Config>, String> {
    let fake = match get("AEGIS_PUSH").as_deref().unwrap_or("off") {
        "off" => return Ok(None),
        "on" => None,
        "fake" => Some(
            get("AEGIS_PUSH_FAKE_URL")
                .filter(|url| {
                    get("AEGIS_LOCAL_HTTP").as_deref() == Some("1")
                        && url
                            .strip_prefix("http://127.0.0.1:")
                            .is_some_and(|port| port.parse::<u16>().is_ok())
                })
                .ok_or("AEGIS_PUSH=fake needs AEGIS_LOCAL_HTTP=1 and AEGIS_PUSH_FAKE_URL=http://127.0.0.1:PORT.")?,
        ),
        _ => return Err("AEGIS_PUSH must be off, fake or on.".into()),
    };
    let file = |name: &str| -> Result<Option<String>, String> {
        get(name)
            .map(|path| read(&path).ok_or(format!("{name} could not be read.")))
            .transpose()
    };
    let id = |name: &str| {
        get(name)
            .filter(|v| v.len() == 10 && v.bytes().all(|b| b.is_ascii_alphanumeric()))
            .ok_or(format!("{name} must be Apple's 10-character id."))
    };
    let fcm = file("AEGIS_PUSH_FCM_FILE")?
        .map(|text| {
            let v: Value = serde_json::from_str(&text).ok()?;
            let project = v["project_id"].as_str()?;
            if project.is_empty()
                || !project
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            {
                return None;
            }
            Some(Fcm {
                email: v["client_email"].as_str()?.into(),
                project: project.into(),
                key: RsaKeyPair::from_pkcs8(&pem(v["private_key"].as_str()?)?).ok()?,
                token: Default::default(),
            })
        })
        .map(|fcm| fcm.ok_or("AEGIS_PUSH_FCM_FILE must be a Firebase service account file."))
        .transpose()?;
    let apns = match file("AEGIS_PUSH_APNS_FILE")? {
        None => None,
        Some(text) => Some(Apns {
            key: ec_key(&text).ok_or("AEGIS_PUSH_APNS_FILE must be Apple's .p8 key.")?,
            key_id: id("AEGIS_PUSH_APNS_KEY_ID")?,
            team: id("AEGIS_PUSH_APNS_TEAM_ID")?,
            base: match (&fake, get("AEGIS_PUSH_APNS_SANDBOX").as_deref()) {
                (Some(url), _) => url.clone(),
                (None, Some("1")) => "https://api.sandbox.push.apple.com".into(),
                (None, _) => "https://api.push.apple.com".into(),
            },
            token: Mutex::default(),
        }),
    };
    let web = match file("AEGIS_PUSH_VAPID_FILE")? {
        None => None,
        Some(text) => Some(Web {
            key: ec_key(&text)
                .ok_or("AEGIS_PUSH_VAPID_FILE must be a key made with aegis push-key.")?,
            contact: get("AEGIS_PUSH_CONTACT")
                .filter(|c| {
                    c.len() <= 200 && (c.starts_with("mailto:") || c.starts_with("https://"))
                })
                .ok_or("AEGIS_PUSH_CONTACT must be a mailto: or https:// address.")?,
        }),
    };
    if fcm.is_none() && apns.is_none() && web.is_none() {
        return Err("AEGIS_PUSH needs at least one key file. See docs/NOTIFICATIONS.md.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not prepare the alert sender.")?;
    Ok(Some(Config {
        fake,
        fcm,
        apns,
        web,
        client,
    }))
}

pub fn init() -> Result<(), String> {
    let config = configure(
        |name| std::env::var(name).ok().filter(|v| !v.is_empty()),
        |path| std::fs::read_to_string(path).ok(),
    )?;
    let _ = CONFIG.set(config);
    Ok(())
}

fn config() -> Option<&'static Config> {
    CONFIG.get()?.as_ref()
}

/// `aegis push-key FILE` makes the browser alert key once. It never overwrites a key.
pub fn write_key(path: &str) -> Result<(), Box<dyn std::error::Error>> {
    use std::io::Write;
    let key = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new())
        .map_err(|_| "Could not create a key.")?;
    let mut body = b64url(key.as_ref()).replace('-', "+").replace('_', "/");
    while !body.len().is_multiple_of(4) {
        body.push('=');
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    writeln!(
        file,
        "-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----"
    )?;
    Ok(())
}

pub fn options() -> Value {
    let config = config();
    json!({
        "web": config.and_then(|c| c.web.as_ref()).map(|w| b64url(w.key.public_key().as_ref())),
        "android": config.is_some_and(|c| c.fcm.is_some()),
        "ios": config.is_some_and(|c| c.apns.is_some()),
    })
}

fn web_endpoint(url: &str, fake: Option<&str>) -> bool {
    if fake.is_some_and(|base| {
        url.strip_prefix(base)
            .is_some_and(|rest| rest.starts_with('/'))
    }) {
        return true;
    }
    Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && u.host_str().is_some_and(|host| {
                WEB_HOSTS.contains(&host) || WEB_SUFFIXES.iter().any(|s| host.ends_with(s))
            })
    })
}

fn device_ok(config: &Config, platform: &str, token: &str, p256dh: &str, auth: &str) -> bool {
    match platform {
        "web" => {
            config.web.is_some()
                && token.len() <= 1024
                && web_endpoint(token, config.fake.as_deref())
                && b64url_decode(p256dh).is_some_and(|k| k.len() == 65 && k[0] == 4)
                && b64url_decode(auth).is_some_and(|k| k.len() == 16)
        }
        "android" => {
            config.fcm.is_some()
                && (32..=1024).contains(&token.len())
                && token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
        }
        "ios" => {
            config.apns.is_some()
                && (64..=200).contains(&token.len())
                && token.bytes().all(|b| b.is_ascii_hexdigit())
        }
        _ => false,
    }
}

pub async fn handle(
    db: &PgPool,
    op: &str,
    me: &str,
    session: &str,
    body: &Value,
    now: i64,
) -> Result<Value, Fail> {
    let text = |name: &str| body[name].as_str().unwrap_or_default();
    let token = text("token");
    match op {
        "push_options" => Ok(options()),
        "push_unregister" => {
            sqlx::query("DELETE FROM push_devices WHERE account_id=$1 AND token=$2")
                .bind(me)
                .bind(token)
                .execute(db)
                .await
                .map_err(|_| DB_ERROR)?;
            Ok(json!({"registered":false}))
        }
        "push_register" => {
            let config = config().ok_or(OFF)?;
            let platform = text("platform");
            let (p256dh, auth) = (text("p256dh"), text("auth"));
            if !device_ok(config, platform, token, p256dh, auth) {
                return Err(BAD);
            }
            let web = platform == "web";
            // A shared phone or browser follows whoever signed in last.
            let saved = sqlx::query(
                "WITH mine AS (SELECT account_id,token_hash,family FROM account_sessions
                    WHERE token_hash=$1 AND account_id=$2 AND expires_at>$7
                      AND (family IS NULL)=($3='web'))
                 INSERT INTO push_devices(account_id,platform,token,p256dh,auth,session_hash,family,created,updated)
                 SELECT account_id,$3,$4,$5,$6,CASE WHEN family IS NULL THEN token_hash END,family,$7,$7 FROM mine
                 ON CONFLICT(token) DO UPDATE SET account_id=excluded.account_id,platform=excluded.platform,
                    p256dh=excluded.p256dh,auth=excluded.auth,session_hash=excluded.session_hash,
                    family=excluded.family,updated=excluded.updated",
            )
            .bind(token_hash(session))
            .bind(me)
            .bind(platform)
            .bind(token)
            .bind(web.then_some(p256dh))
            .bind(web.then_some(auth))
            .bind(now)
            .execute(db)
            .await
            .map_err(|_| DB_ERROR)?;
            if saved.rows_affected() == 0 {
                return Err(BAD);
            }
            sqlx::query(
                "DELETE FROM push_devices WHERE id IN (SELECT id FROM push_devices
                 WHERE account_id=$1 ORDER BY updated DESC,id OFFSET $2)",
            )
            .bind(me)
            .bind(MAX_DEVICES)
            .execute(db)
            .await
            .map_err(|_| DB_ERROR)?;
            Ok(json!({"registered":true}))
        }
        _ => Err(OFF),
    }
}

struct Alert {
    title: &'static str,
    body: String,
    open: &'static str,
    // A newer alert about the same thing replaces the old one.
    tag: String,
}

/// Wording for one alert, or nothing when it no longer applies.
fn compose(kind: &str, other: Option<&str>, status: &str, tag: String) -> Option<Alert> {
    let live = match kind {
        "request" => status == "pending",
        "declined" => status == "declined",
        "cancelled" => status == "cancelled",
        "team_request" => status == "pending",
        "slot_open" => true,
        _ => status == "accepted",
    };
    if !live {
        return None;
    }
    let who = other.map_or("the other player".into(), |name| format!("@{name}"));
    let (title, body) = match kind {
        "request" => (
            "New booking request",
            format!("{who} wants to book you. Accept or decline."),
        ),
        "booked" => ("New booking", format!("{who} booked you.")),
        "accepted" => (
            "Booking confirmed",
            format!("Your booking with {who} is confirmed."),
        ),
        "declined" => (
            "Booking declined",
            format!("{who} can’t take your booking this time."),
        ),
        "cancelled" => (
            "Booking cancelled",
            format!("Your booking with {who} was cancelled."),
        ),
        "proposal" => (
            "New time suggested",
            format!("{who} suggested a session time."),
        ),
        "scheduled" => (
            "Session scheduled",
            format!("Your next session with {who} has a time."),
        ),
        "unscheduled" => (
            "Session time cancelled",
            format!("Pick a new time for your session with {who}."),
        ),
        "recording" => (
            "Recording to review",
            format!("{who} shared a recording for feedback."),
        ),
        "feedback" => (
            "Feedback is ready",
            format!("{who} reviewed your recording."),
        ),
        "soon" => (
            "Session starting soon",
            format!("Your session with {who} starts in about an hour."),
        ),
        "message" | "team_message" => ("New message", format!("{who} sent you a message.")),
        "team_request" => ("New teammate request", format!("{who} wants to team up.")),
        "team_accepted" => (
            "Teammate request accepted",
            format!("You and {who} can chat now."),
        ),
        "slot_open" => ("A slot opened", format!("{who} has a free time again.")),
        _ => return None,
    };
    Some(Alert {
        title,
        body,
        open: match kind {
            "team_request" => "teammates",
            "team_accepted" | "team_message" => "team_chats",
            _ => "sessions",
        },
        tag,
    })
}

#[derive(Debug, PartialEq)]
enum Sent {
    Ok,
    // The app was removed or permission withdrawn: forget the device.
    Gone,
    Retry,
}

fn jwt_part(value: &Value) -> String {
    b64url(value.to_string().as_bytes())
}

fn es256(key: &EcdsaKeyPair, header: &Value, claims: &Value) -> Option<String> {
    let text = format!("{}.{}", jwt_part(header), jwt_part(claims));
    let sig = key.sign(&SystemRandom::new(), text.as_bytes()).ok()?;
    Some(format!("{text}.{}", b64url(sig.as_ref())))
}

impl Fcm {
    fn assertion(&self, now: i64) -> Option<String> {
        let text = format!(
            "{}.{}",
            jwt_part(&json!({"alg":"RS256","typ":"JWT"})),
            jwt_part(
                &json!({"iss":self.email,"aud":GOOGLE_TOKEN,"iat":now,"exp":now+3600,
                "scope":"https://www.googleapis.com/auth/firebase.messaging"})
            )
        );
        let mut sig = vec![0; self.key.public().modulus_len()];
        self.key
            .sign(
                &RSA_PKCS1_SHA256,
                &SystemRandom::new(),
                text.as_bytes(),
                &mut sig,
            )
            .ok()?;
        Some(format!("{text}.{}", b64url(&sig)))
    }

    async fn bearer(&self, config: &Config, now: i64) -> Option<String> {
        let mut cached = self.token.lock().await;
        if let Some((token, until)) = cached.as_ref()
            && *until > now
        {
            return Some(token.clone());
        }
        let url = config
            .fake
            .as_ref()
            .map_or(GOOGLE_TOKEN.into(), |base| format!("{base}/token"));
        let body = format!(
            "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion={}",
            self.assertion(now)?
        );
        let res = config
            .client
            .post(url)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(body)
            .send()
            .await
            .ok()?;
        if !res.status().is_success() {
            eprintln!("Alerts: Firebase sign-in failed ({})", res.status());
            return None;
        }
        let v: Value = res.json().await.ok()?;
        let token = v["access_token"].as_str()?.to_owned();
        let life = v["expires_in"].as_i64().unwrap_or(0) - 120;
        *cached = Some((token.clone(), now + life));
        Some(token)
    }

    async fn send(&self, config: &Config, token: &str, alert: &Alert, now: i64) -> Sent {
        let Some(bearer) = self.bearer(config, now).await else {
            return Sent::Retry;
        };
        let base = config.fake.as_deref().unwrap_or(FCM);
        let res = config
            .client
            .post(format!("{base}/v1/projects/{}/messages:send", self.project))
            .bearer_auth(bearer)
            .json(&json!({"message":{
                "token":token,
                "notification":{"title":alert.title,"body":alert.body},
                "data":{"open":alert.open},
                "android":{"priority":"HIGH","ttl":format!("{TTL}s"),
                    "notification":{"channel_id":"updates","tag":alert.tag}},
            }}))
            .send()
            .await;
        match res.map(|r| r.status().as_u16()) {
            Ok(200) => Sent::Ok,
            Ok(404) => Sent::Gone,
            Ok(status) => {
                if status == 401 {
                    *self.token.lock().await = None;
                }
                eprintln!("Alerts: Firebase answered {status}");
                Sent::Retry
            }
            Err(_) => Sent::Retry,
        }
    }
}

impl Apns {
    // Apple wants the same token reused for 20 to 60 minutes.
    fn bearer(&self, now: i64) -> Option<String> {
        let mut cached = self.token.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((token, until)) = cached.as_ref()
            && *until > now
        {
            return Some(token.clone());
        }
        let token = es256(
            &self.key,
            &json!({"alg":"ES256","kid":self.key_id}),
            &json!({"iss":self.team,"iat":now}),
        )?;
        *cached = Some((token.clone(), now + 40 * 60));
        Some(token)
    }

    async fn send(&self, config: &Config, token: &str, alert: &Alert, now: i64) -> Sent {
        let Some(bearer) = self.bearer(now) else {
            return Sent::Retry;
        };
        let res = config
            .client
            .post(format!("{}/3/device/{token}", self.base))
            .bearer_auth(bearer)
            .header("apns-topic", TOPIC)
            .header("apns-push-type", "alert")
            .header("apns-priority", "10")
            .header("apns-expiration", (now + TTL).to_string())
            .header("apns-collapse-id", &alert.tag)
            .json(
                &json!({"aps":{"alert":{"title":alert.title,"body":alert.body},"sound":"default"},
                "open":alert.open}),
            )
            .send()
            .await;
        let Ok(res) = res else {
            return Sent::Retry;
        };
        let status = res.status().as_u16();
        if status == 200 {
            return Sent::Ok;
        }
        let reason = res
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| v["reason"].as_str().map(str::to_owned))
            .unwrap_or_default();
        if status == 410 || reason == "BadDeviceToken" || reason == "DeviceTokenNotForTopic" {
            return Sent::Gone;
        }
        eprintln!("Alerts: Apple answered {status} {reason}");
        Sent::Retry
    }
}

struct Length(usize);
impl hkdf::KeyType for Length {
    fn len(&self) -> usize {
        self.0
    }
}

fn expand<const N: usize>(salt: &[u8], secret: &[u8], info: &[&[u8]]) -> Option<[u8; N]> {
    let mut out = [0; N];
    hkdf::Salt::new(hkdf::HKDF_SHA256, salt)
        .extract(secret)
        .expand(info, Length(N))
        .ok()?
        .fill(&mut out)
        .ok()?;
    Some(out)
}

/// RFC 8291 message encryption in one aes128gcm record (RFC 8188).
fn encrypt(p256dh: &str, auth: &str, text: &[u8]) -> Option<Vec<u8>> {
    let rng = SystemRandom::new();
    let theirs = b64url_decode(p256dh)?;
    let auth = b64url_decode(auth)?;
    let private = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).ok()?;
    let ours = private.compute_public_key().ok()?;
    let secret: [u8; 32] = agreement::agree_ephemeral(
        private,
        &agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &theirs),
        |shared| expand(&auth, shared, &[b"WebPush: info\0", &theirs, ours.as_ref()]),
    )
    .ok()??;
    let mut salt = [0; 16];
    rng.fill(&mut salt).ok()?;
    let key: [u8; 16] = expand(&salt, &secret, &[b"Content-Encoding: aes128gcm\0"])?;
    let nonce: [u8; 12] = expand(&salt, &secret, &[b"Content-Encoding: nonce\0"])?;
    let mut sealed = text.to_vec();
    sealed.push(2);
    aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).ok()?)
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut sealed,
        )
        .ok()?;
    let mut out = salt.to_vec();
    out.extend(4096u32.to_be_bytes());
    out.push(ours.as_ref().len() as u8);
    out.extend(ours.as_ref());
    out.extend(sealed);
    Some(out)
}

impl Web {
    async fn send(&self, config: &Config, device: &Device, alert: &Alert, now: i64) -> Sent {
        let (Some(p256dh), Some(auth)) = (&device.p256dh, &device.auth) else {
            return Sent::Gone;
        };
        // Checked again here, so a rule change also covers devices registered earlier.
        if !web_endpoint(&device.token, config.fake.as_deref()) {
            return Sent::Gone;
        }
        let Ok(url) = Url::parse(&device.token) else {
            return Sent::Gone;
        };
        let text = json!({"title":alert.title,"body":alert.body,"open":alert.open,"tag":alert.tag});
        let Some(body) = encrypt(p256dh, auth, text.to_string().as_bytes()) else {
            return Sent::Gone;
        };
        let Some(token) = es256(
            &self.key,
            &json!({"typ":"JWT","alg":"ES256"}),
            &json!({"aud":url.origin().ascii_serialization(),"exp":now+6*3600,"sub":self.contact}),
        ) else {
            return Sent::Retry;
        };
        let key = b64url(self.key.public_key().as_ref());
        let res = config
            .client
            .post(url)
            .header("authorization", format!("vapid t={token}, k={key}"))
            .header("ttl", TTL.to_string())
            .header("urgency", "high")
            .header("topic", &alert.tag)
            .header("content-encoding", "aes128gcm")
            .header("content-type", "application/octet-stream")
            .body(body)
            .send()
            .await;
        match res.map(|r| r.status().as_u16()) {
            Ok(200..=299) => Sent::Ok,
            Ok(404 | 410) => Sent::Gone,
            Ok(status) => {
                eprintln!("Alerts: browser push service answered {status}");
                Sent::Retry
            }
            Err(_) => Sent::Retry,
        }
    }
}

#[derive(sqlx::FromRow)]
struct Device {
    id: String,
    platform: String,
    token: String,
    p256dh: Option<String>,
    auth: Option<String>,
}

#[derive(sqlx::FromRow)]
struct Item {
    id: i64,
    account_id: String,
    kind: String,
    r#ref: String,
    slot: Option<i64>,
    attempts: i32,
    created: i64,
    due: i64,
}

async fn send(config: &Config, device: &Device, alert: &Alert, now: i64) -> Sent {
    match device.platform.as_str() {
        "android" => match &config.fcm {
            Some(fcm) => fcm.send(config, &device.token, alert, now).await,
            None => Sent::Ok,
        },
        "ios" => match &config.apns {
            Some(apns) => apns.send(config, &device.token, alert, now).await,
            None => Sent::Ok,
        },
        _ => match &config.web {
            Some(web) => web.send(config, device, alert, now).await,
            None => Sent::Ok,
        },
    }
}

async fn alert(db: &PgPool, item: &Item) -> Result<Option<Alert>, sqlx::Error> {
    let query = match item.kind.as_str() {
        "slot_open" => {
            "SELECT username,'',NULL::bigint FROM account_users
             WHERE id=$1 AND $2<>'' AND username_key IS NOT NULL AND suspended_at IS NULL"
        }
        kind if kind.starts_with("team_") => {
            "SELECT u.username,i.status,NULL::bigint FROM team_invites i
             JOIN account_users u ON u.id=CASE WHEN i.sender=$2 THEN i.recipient ELSE i.sender END
             WHERE i.id=$1 AND $2 IN (i.sender,i.recipient) AND u.suspended_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker,blocked) IN ((i.sender,i.recipient),(i.recipient,i.sender)))"
        }
        _ => {
            "SELECT CASE WHEN u.username_key IS NOT NULL THEN u.username END,r.status,r.slot FROM coach_requests r
             JOIN account_users u ON u.id=CASE WHEN r.coach_id=$2 THEN r.player_id ELSE r.coach_id END
             WHERE r.id=$1 AND $2 IN (r.coach_id,r.player_id)"
        }
    };
    let row: Option<(Option<String>, String, Option<i64>)> = sqlx::query_as(query)
        .bind(&item.r#ref)
        .bind(&item.account_id)
        .fetch_optional(db)
        .await?;
    Ok(row.and_then(|(name, status, slot)| {
        if item.kind == "soon" && slot != item.slot {
            return None;
        }
        // Push services limit this to 32 URL-safe characters.
        let tag = b64url(&Sha256::digest(format!("{}:{}", item.kind, item.r#ref))[..18]);
        compose(&item.kind, name.as_deref(), &status, tag)
    }))
}

async fn deliver(db: &PgPool, config: &Config, item: &Item, now: i64) -> Result<bool, sqlx::Error> {
    if item.attempts > 5 || item.created < now - TTL {
        return Ok(true);
    }
    let Some(alert) = alert(db, item).await? else {
        return Ok(true);
    };
    let devices: Vec<Device> = sqlx::query_as(
        "SELECT d.id,d.platform,d.token,d.p256dh,d.auth FROM push_devices d
         JOIN account_users u ON u.id=d.account_id AND u.suspended_at IS NULL
         WHERE d.account_id=$1 AND (
            EXISTS (SELECT 1 FROM account_sessions s WHERE s.token_hash=d.session_hash
                AND s.account_id=d.account_id AND s.expires_at>$2)
            OR EXISTS (SELECT 1 FROM account_refresh_tokens t WHERE t.family=d.family
                AND t.account_id=d.account_id AND t.revoked IS NULL AND t.expires>$2))",
    )
    .bind(&item.account_id)
    .bind(now)
    .fetch_all(db)
    .await?;
    let results =
        futures_util::future::join_all(devices.iter().map(|d| send(config, d, &alert, now))).await;
    let gone: Vec<&str> = devices
        .iter()
        .zip(&results)
        .filter(|(_, r)| **r == Sent::Gone)
        .map(|(d, _)| d.id.as_str())
        .collect();
    if !gone.is_empty() {
        sqlx::query("DELETE FROM push_devices WHERE id=ANY($1)")
            .bind(&gone)
            .execute(db)
            .await?;
    }
    // Trying again would buzz a phone that already got it.
    Ok(results.contains(&Sent::Ok) || !results.contains(&Sent::Retry))
}

async fn finish(db: &PgPool, config: &Config, item: Item, now: i64) -> Result<(), sqlx::Error> {
    if deliver(db, config, &item, now).await? {
        // A newer event during sending changed `due` and stays queued.
        sqlx::query("UPDATE push_queue SET pending=false,sent_at=$3 WHERE id=$1 AND due=$2")
            .bind(item.id)
            .bind(item.due)
            .bind(now)
            .execute(db)
            .await?;
    }
    Ok(())
}

/// Sends one batch. True when it was full, so more may be waiting.
async fn work(db: &PgPool, config: &Config) -> Result<bool, sqlx::Error> {
    let now: i64 = sqlx::query_scalar("SELECT floor(extract(epoch FROM now()))::bigint")
        .fetch_one(db)
        .await?;
    // The lease outlasts the slowest batch: 20 rows, 4 at a time, two 8-second calls each.
    let items: Vec<Item> = sqlx::query_as(
        "WITH ready AS (SELECT id FROM push_queue WHERE pending AND due<=$1
            ORDER BY due LIMIT 20 FOR UPDATE SKIP LOCKED)
         UPDATE push_queue q SET due=$1+90,attempts=attempts+1 FROM ready WHERE q.id=ready.id
         RETURNING q.id,q.account_id,q.kind,q.ref,q.slot,q.attempts,q.created,q.due",
    )
    .bind(now)
    .fetch_all(db)
    .await?;
    let full = items.len() == 20;
    let mut jobs = futures_util::stream::iter(items)
        .map(|item| finish(db, config, item, now))
        .buffer_unordered(4);
    let mut result = Ok(());
    while let Some(done) = jobs.next().await {
        result = result.and(done);
    }
    result.map(|()| full)
}

async fn upkeep(db: &PgPool) -> Result<(), sqlx::Error> {
    // Bookings made less than 45 minutes ahead skip the reminder: both just heard about them.
    sqlx::query(
        "INSERT INTO push_queue AS q (account_id,kind,ref,slot,created,due)
         SELECT who,'soon',r.id,r.slot,t.now,t.now
         FROM (SELECT floor(extract(epoch FROM now()))::bigint) t(now)
         JOIN coach_requests r ON r.status='accepted' AND r.slot>t.now+2700 AND r.slot<=t.now+3600
         CROSS JOIN LATERAL (VALUES (r.coach_id),(r.player_id)) people(who)
         WHERE EXISTS (SELECT 1 FROM push_devices WHERE account_id=who)
         ON CONFLICT(account_id,kind,ref) DO UPDATE SET slot=excluded.slot,created=excluded.created,
            due=excluded.due,pending=true,attempts=0 WHERE q.slot IS DISTINCT FROM excluded.slot",
    )
    .execute(db)
    .await?;
    sqlx::query(
        "DELETE FROM push_queue WHERE id IN (SELECT id FROM push_queue
         WHERE created<extract(epoch FROM now())-86400 LIMIT 1000 FOR UPDATE SKIP LOCKED)",
    )
    .execute(db)
    .await?;
    Ok(())
}

pub fn start_worker() {
    let (Some(config), Some(db)) = (config(), crate::market::pool()) else {
        return;
    };
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(3));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut tick = 0u32;
        loop {
            interval.tick().await;
            if (config.fake.is_some() || tick.is_multiple_of(20)) && upkeep(db).await.is_err() {
                eprintln!("Alert reminders failed");
            }
            for _ in 0..20 {
                match work(db, config).await {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(_) => {
                        eprintln!("Alert delivery failed");
                        break;
                    }
                }
            }
            tick = tick.wrapping_add(1);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key_text() -> String {
        let path = std::env::temp_dir().join(format!("aegis-push-{}", uuid::Uuid::new_v4()));
        let name = path.to_str().unwrap();
        write_key(name).unwrap();
        assert!(write_key(name).is_err(), "never replaces a key");
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        text
    }

    fn setup(vars: &[(&str, &str)]) -> Result<Option<Config>, String> {
        let key = key_text();
        configure(
            |name| {
                vars.iter()
                    .find(|(k, _)| *k == name)
                    .map(|(_, v)| v.to_string())
            },
            |path| (path == "key").then(|| key.clone()),
        )
    }

    #[test]
    fn stays_off_and_refuses_half_configured_setups() {
        assert!(setup(&[]).unwrap().is_none());
        for vars in [
            &[("AEGIS_PUSH", "yes")][..],
            &[("AEGIS_PUSH", "on")],
            &[("AEGIS_PUSH", "on"), ("AEGIS_PUSH_VAPID_FILE", "key")],
            &[("AEGIS_PUSH", "on"), ("AEGIS_PUSH_VAPID_FILE", "missing")],
            &[("AEGIS_PUSH", "on"), ("AEGIS_PUSH_APNS_FILE", "key")],
            &[("AEGIS_PUSH", "on"), ("AEGIS_PUSH_FCM_FILE", "key")],
            &[
                ("AEGIS_PUSH", "fake"),
                ("AEGIS_PUSH_FAKE_URL", "http://127.0.0.1:1"),
            ],
            &[
                ("AEGIS_PUSH", "fake"),
                ("AEGIS_LOCAL_HTTP", "1"),
                ("AEGIS_PUSH_FAKE_URL", "http://example.com"),
            ],
        ] {
            assert!(setup(vars).is_err(), "{vars:?}");
        }
        let config = setup(&[
            ("AEGIS_PUSH", "on"),
            ("AEGIS_PUSH_VAPID_FILE", "key"),
            ("AEGIS_PUSH_CONTACT", "mailto:a@example.com"),
        ])
        .unwrap()
        .unwrap();
        assert!(config.web.is_some() && config.fcm.is_none() && config.apns.is_none());
        assert!(!device_ok(&config, "ios", &"a".repeat(64), "", ""));
    }

    #[test]
    fn only_real_push_services_are_contacted() {
        for url in [
            "https://fcm.googleapis.com/fcm/send/abc",
            "https://updates.push.services.mozilla.com/wpush/v2/abc",
            "https://web.push.apple.com/abc",
            "https://wns2-pn1p.notify.windows.com/w/?token=abc",
        ] {
            assert!(web_endpoint(url, None), "{url}");
        }
        for url in [
            "http://fcm.googleapis.com/x",
            "https://fcm.googleapis.com:8443/x",
            "https://fcm.googleapis.com@evil.example/x",
            "https://fcm.googleapis.com.evil.example/x",
            "https://evilpush.apple.com/x",
            "https://127.0.0.1/x",
            "https://localhost/x",
            "http://127.0.0.1:5000/x",
            "nonsense",
        ] {
            assert!(!web_endpoint(url, None), "{url}");
        }
        assert!(web_endpoint(
            "http://127.0.0.1:5000/x",
            Some("http://127.0.0.1:5000")
        ));
        assert!(!web_endpoint(
            "http://127.0.0.1:50001/x",
            Some("http://127.0.0.1:5000")
        ));
    }

    #[test]
    fn wording_follows_the_current_state() {
        let text = |kind, status| compose(kind, Some("Nova"), status, String::new());
        assert!(text("request", "pending").unwrap().body.contains("@Nova"));
        assert!(text("request", "cancelled").is_none());
        assert!(text("accepted", "cancelled").is_none());
        assert!(text("soon", "cancelled").is_none());
        assert!(text("message", "completed").is_none());
        assert_eq!(text("team_request", "pending").unwrap().open, "teammates");
        for kind in ["team_accepted", "team_message"] {
            assert_eq!(text(kind, "accepted").unwrap().open, "team_chats");
        }
        assert_eq!(text("message", "accepted").unwrap().open, "sessions");
        let gone = compose("cancelled", None, "cancelled", String::new()).unwrap();
        assert!(gone.body.contains("the other player"));
        assert!(text("unknown", "accepted").is_none());
    }

    // Contacts Apple with a made-up key to prove HTTP/2 works; run with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn apple_answers_over_http2() {
        let config = setup(&[
            ("AEGIS_PUSH", "on"),
            ("AEGIS_PUSH_APNS_FILE", "key"),
            ("AEGIS_PUSH_APNS_KEY_ID", "ABCDE12345"),
            ("AEGIS_PUSH_APNS_TEAM_ID", "ABCDE12345"),
            ("AEGIS_PUSH_APNS_SANDBOX", "1"),
        ])
        .unwrap()
        .unwrap();
        let apns = config.apns.as_ref().unwrap();
        let res = config
            .client
            .post(format!("{}/3/device/{}", apns.base, "a".repeat(64)))
            .bearer_auth(apns.bearer(1).unwrap())
            .header("apns-topic", TOPIC)
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(res.version(), reqwest::Version::HTTP_2);
        assert_eq!(res.status(), 403);
    }
}
