//! Profile photos and the Aegi people choose. Both are public, like the username beside them.

use hyper::{Body, Method, Request, Response, StatusCode, header::CACHE_CONTROL};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use std::{io, net::IpAddr, time::SystemTime};

use crate::market::{DB_ERROR, problem, session_token};
use crate::{JSON, accounts, limits, response};

type Fail = (u16, &'static str);
const BAD: Fail = (400, "Choose a JPEG photo.");
const SIGN_IN: Fail = (401, "Sign in to continue.");
const MAX_BYTES: usize = 300_000;
const MAX_NAMES: usize = 50;

/// Keeps only what is needed to draw a baseline or progressive JPEG. Location, camera details,
/// comments and anything hidden after the picture are dropped.
fn clean(data: &[u8]) -> Option<Vec<u8>> {
    if data.get(..2)? != [0xff, 0xd8] {
        return None;
    }
    let mut out = vec![0xff, 0xd8];
    let (mut at, mut sized, mut drawn) = (2, false, false);
    loop {
        if *data.get(at)? != 0xff {
            return None;
        }
        let marker = *data.get(at + 1)?;
        if marker == 0xff {
            at += 1;
            continue;
        }
        if marker == 0xd9 {
            out.extend([0xff, 0xd9]);
            return drawn.then_some(out);
        }
        let len = u16::from_be_bytes([*data.get(at + 2)?, *data.get(at + 3)?]) as usize;
        let part = data
            .get(at..at + 2 + len)
            .filter(|p| len >= 2 && p.len() >= 4)?;
        at += part.len();
        match marker {
            0xc0..=0xc2 if !sized => {
                let side = |i: usize| Some(u16::from_be_bytes([*part.get(i)?, *part.get(i + 1)?]));
                let (height, width) = (side(5)?, side(7)?);
                if height != width || !(64..=1024).contains(&width) {
                    return None;
                }
                sized = true;
                out.extend(part);
            }
            0xc4 | 0xdb | 0xdd => out.extend(part),
            0xe0..=0xef | 0xfe => {}
            0xda if sized => {
                out.extend(part);
                let start = at;
                while *data.get(at)? != 0xff || matches!(*data.get(at + 1)?, 0 | 0xd0..=0xd7) {
                    at += 1;
                }
                out.extend(&data[start..at]);
                drawn = true;
            }
            _ => return None,
        }
    }
}

pub(crate) fn decode(text: &str) -> Option<Vec<u8>> {
    let url: String = text
        .trim_end_matches('=')
        .chars()
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    crate::google::b64url_decode(&url)
}

async fn save(db: &PgPool, id: &str, text: &str, now: i64) -> Result<Value, Fail> {
    let image = decode(text)
        .and_then(|b| clean(&b))
        .filter(|b| (100..=MAX_BYTES).contains(&b.len()))
        .ok_or(BAD)?;
    let photo = uuid::Uuid::new_v4().simple().to_string();
    let saved = sqlx::query(
        "INSERT INTO account_photos (account_id,id,image,created)
         SELECT id,$2,$3,$4 FROM account_users WHERE id=$1 AND suspended_at IS NULL
         ON CONFLICT (account_id) DO UPDATE SET id=excluded.id,image=excluded.image,created=excluded.created",
    )
    .bind(id)
    .bind(&photo)
    .bind(image)
    .bind(now)
    .execute(db)
    .await
    .map_err(|_| DB_ERROR)?;
    if saved.rows_affected() == 0 {
        return Err(SIGN_IN);
    }
    Ok(json!({"photo":photo}))
}

pub async fn remove(db: &PgPool, id: &str) -> Result<Value, Fail> {
    sqlx::query("DELETE FROM account_photos WHERE account_id=$1")
        .bind(id)
        .execute(db)
        .await
        .map_err(|_| DB_ERROR)?;
    Ok(json!({"photo":null}))
}

pub async fn choose(db: &PgPool, id: &str, input: &Value) -> Result<Value, Fail> {
    let mascot = crate::player_profile::mascot(input)?;
    sqlx::query(
        "INSERT INTO player_profiles (account_id,mascot,games)
         SELECT id,$2,'[]' FROM account_users WHERE id=$1 AND suspended_at IS NULL
         ON CONFLICT (account_id) DO UPDATE SET mascot=excluded.mascot",
    )
    .bind(id)
    .bind(mascot)
    .execute(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(json!({"mascot":mascot}))
}

/// The faces for a screenful of usernames. People without a choice are left out.
pub async fn faces(db: &PgPool, input: &Value) -> Result<Value, Fail> {
    let names: Vec<String> = input["names"]
        .as_array()
        .filter(|n| n.len() <= MAX_NAMES)
        .and_then(|n| {
            n.iter()
                .map(|v| {
                    v.as_str()
                        .filter(|s| s.len() <= 40)
                        .map(str::to_ascii_lowercase)
                })
                .collect()
        })
        .ok_or((400, "Choose up to 50 people."))?;
    let rows: Vec<(String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT u.username_key,p.mascot,f.id FROM account_users u
         LEFT JOIN player_profiles p ON p.account_id=u.id
         LEFT JOIN account_photos f ON f.account_id=u.id
         WHERE u.username_key=ANY($1) AND u.suspended_at IS NULL
         AND (p.mascot IS NOT NULL OR f.id IS NOT NULL)",
    )
    .bind(names)
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    let faces: Map<String, Value> = rows
        .into_iter()
        .map(|(name, mascot, photo)| (name, json!({"mascot":mascot,"photo":photo})))
        .collect();
    Ok(json!({"faces":faces}))
}

/// POST /api/photo takes a bigger body than the other actions.
pub async fn upload(mut req: Request<Body>, peer: IpAddr) -> io::Result<Response<Body>> {
    if req.method() != Method::POST {
        return Ok(problem(405, "Use POST."));
    }
    let Some(db) = crate::market::pool() else {
        return Ok(problem(503, "Photos need a connected database."));
    };
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_secs() as i64;
    // Know who is asking before reading a large body.
    let token = session_token(req.headers()).to_owned();
    if limits::check("post", peer, req.headers(), "", &token).is_err() {
        return Ok(problem(429, "Too many requests. Please try again later."));
    }
    let id = match accounts::resolve(db, &token, now).await {
        Ok(Some((id, user))) if user.adult => id,
        Ok(_) => return Ok(problem(SIGN_IN.0, SIGN_IN.1)),
        Err(_) => return Ok(problem(DB_ERROR.0, DB_ERROR.1)),
    };
    let body = match crate::training::read_body(&mut req, MAX_BYTES * 4 / 3 + 100).await {
        Ok(b) => b,
        Err(StatusCode::PAYLOAD_TOO_LARGE) => return Ok(problem(413, "Choose a smaller photo.")),
        Err(s) => return Ok(problem(s.as_u16(), "Invalid request.")),
    };
    Ok(
        match save(db, &id, body["image"].as_str().unwrap_or_default(), now).await {
            Ok(v) => response(StatusCode::OK, JSON, serde_json::to_vec(&v)?),
            Err((status, text)) => problem(status, text),
        },
    )
}

/// GET /photos/ID.jpg
pub async fn serve(path: &str) -> io::Result<Response<Body>> {
    let id = path
        .strip_prefix("/photos/")
        .and_then(|p| p.strip_suffix(".jpg"))
        .filter(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()));
    let (Some(id), Some(db)) = (id, crate::market::pool()) else {
        return Ok(problem(404, "Photo not found."));
    };
    let image: Result<Option<Vec<u8>>, _> = sqlx::query_scalar(
        "SELECT f.image FROM account_photos f JOIN account_users u ON u.id=f.account_id
         WHERE f.id=$1 AND u.suspended_at IS NULL",
    )
    .bind(id)
    .fetch_optional(db)
    .await;
    Ok(match image {
        Ok(Some(bytes)) => {
            let mut res = response(StatusCode::OK, "image/jpeg", bytes);
            // A day, so a removed photo does not linger on other phones.
            res.headers_mut()
                .insert(CACHE_CONTROL, "public, max-age=86400".parse().unwrap());
            res
        }
        Ok(None) => problem(404, "Photo not found."),
        Err(_) => problem(DB_ERROR.0, DB_ERROR.1),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn photo(width: u8, height: u8) -> Vec<u8> {
        let mut data = vec![0xff, 0xd8];
        data.extend(b"\xff\xe1\x00\x0aGPS 12.9");
        data.extend(b"\xff\xdb\x00\x04\x01\x02");
        data.extend([0xff, 0xc0, 0, 11, 8, 0, height, 0, width, 1, 1, 0x11, 0]);
        data.extend(b"\xff\xfe\x00\x06note");
        data.extend(b"\xff\xda\x00\x03\x01ab\xff\x00c\xff\xd0d");
        data.extend(b"\xff\xd9<script>");
        data
    }

    #[test]
    fn photos_lose_hidden_details() {
        let out = clean(&photo(200, 200)).unwrap();
        let has = |text: &[u8]| out.windows(text.len()).any(|w| w == text);
        assert!(!has(b"GPS") && !has(b"note") && !has(b"script"));
        assert!(has(b"ab\xff\x00c\xff\xd0d") && out.ends_with(&[0xff, 0xd9]));
        assert_eq!(clean(&out).as_deref(), Some(&out[..]));
    }

    #[test]
    fn only_whole_square_jpegs_pass() {
        assert!(clean(&photo(200, 100)).is_none());
        assert!(clean(&photo(20, 20)).is_none());
        let whole = photo(200, 200);
        for end in 0..whole.len() - 10 {
            assert!(clean(&whole[..end]).is_none(), "{end}");
        }
        assert!(clean(b"\x89PNG\r\n\x1a\n").is_none());
        assert!(clean(b"<svg onload=alert(1)>").is_none());
    }

    #[test]
    fn standard_base64_decodes() {
        assert_eq!(decode("+/8="), Some(vec![0xfb, 0xff]));
    }
}
