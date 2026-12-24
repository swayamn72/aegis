mod accounts;
mod claude;
mod coaches;
mod faces;
mod google;
mod limits;
mod live;
mod mail;
mod market;
mod payments;
mod player_profile;
mod profile;
mod push;
mod reports;
mod retention;
mod staff;
mod teammates;
mod training;

use hyper::{
    Body, Method, Request, Response, Server, StatusCode,
    body::HttpBody,
    header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, ETAG, IF_NONE_MATCH, SET_COOKIE},
    server::conn::AddrStream,
    service::{make_service_fn, service_fn},
};
use profile::Profile;
use sha2::{Digest, Sha256};
use std::{convert::Infallible, io, net::IpAddr, path::Path};
use tokio::fs;
use uuid::Uuid;

const JSON: &str = "application/json";
const PLAIN: &str = "text/plain; charset=utf-8";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|cmd| cmd == "payments-export") {
        return payments::export::cli(&args[1..]).await;
    }
    if args.first().is_some_and(|cmd| cmd == "payments-status") {
        if args.len() != 1 {
            return Err("Usage: aegis payments-status".into());
        }
        payments::init()?;
        println!("{}", payments::payments_mode().status());
        return Ok(());
    }
    if args.first().is_some_and(|cmd| cmd == "push-key") {
        let [_, path] = args.as_slice() else {
            return Err("Usage: aegis push-key FILE".into());
        };
        push::write_key(path)?;
        println!("Key saved. Keep it private and back it up.");
        return Ok(());
    }
    if args.is_empty() {
        payments::init()?;
        google::init()?;
        push::init()?;
        mail::init()?;
    }
    if args.first().is_some_and(|cmd| cmd == "migrate") {
        if args.len() != 1 {
            return Err("Usage: aegis migrate".into());
        }
        market::migrate().await?;
        println!("Migrations up to date.");
        return Ok(());
    }
    if args.first().is_some_and(|cmd| cmd == "purge") {
        let dry_run = retention::dry_run(&args[1..])?;
        market::init().await?;
        let db = market::pool().ok_or("Database unavailable.")?;
        let counts = retention::purge(db, dry_run).await?;
        println!("{}", serde_json::to_string_pretty(&counts)?);
        return Ok(());
    }
    market::init().await?;
    if let Some(cmd) = args.first() {
        let arg = args.get(1).map(String::as_str).unwrap_or_default();
        let data = match cmd.as_str() {
            "reports" => reports::open(market::pool().ok_or("Database unavailable.")?).await,
            "resolve" => {
                reports::resolve(market::pool().ok_or("Database unavailable.")?, arg).await
            }
            _ => market::admin(cmd, &args[1..]).await,
        }
        .map_err(|(_, msg)| msg)?;
        println!("{}", serde_json::to_string_pretty(&data)?);
        return Ok(());
    }
    fs::create_dir_all(".aegis").await?;
    let port = std::env::var("AEGIS_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(4173);
    let address = ([127, 0, 0, 1], port).into();
    let service = make_service_fn(|conn: &AddrStream| {
        let peer = conn.remote_addr().ip();
        async move { Ok::<_, Infallible>(service_fn(move |req| serve(req, peer))) }
    });
    let server = Server::try_bind(&address)?.serve(service);
    live::start();
    coaches::start_expiry_worker();
    payments::start_worker();
    push::start_worker();
    println!("Aegis is running at http://{address}");
    server.await?;
    Ok(())
}

fn content_policy(mode: payments::Mode) -> &'static str {
    match mode {
        payments::Mode::Off | payments::Mode::Fake => {
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        }
        payments::Mode::Test if payments::provider_name() == "cashfree" => concat!(
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; ",
            "script-src 'self' https://sdk.cashfree.com; ",
            "connect-src 'self' https://sandbox.cashfree.com https://sdk.cashfree.com; ",
            "frame-src 'self' https://sandbox.cashfree.com https://sdk.cashfree.com"
        ),
        payments::Mode::Test => concat!(
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; ",
            "script-src 'self' https://checkout.razorpay.com; ",
            "connect-src 'self' https://api.razorpay.com; ",
            "frame-src 'self' https://checkout.razorpay.com https://api.razorpay.com"
        ),
    }
}

fn response(status: StatusCode, mime: &str, body: impl Into<Body>) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime)
        .header(CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "strict-origin-when-cross-origin")
        .header(
            "Content-Security-Policy",
            content_policy(payments::payments_mode()),
        )
        .body(body.into())
        .unwrap()
}

async fn serve(req: Request<Body>, peer: IpAddr) -> Result<Response<Body>, Infallible> {
    if req.uri().path().starts_with("/api/")
        && let Err(seconds) = limits::api(peer, req.headers())
    {
        let mut res = response(
            StatusCode::TOO_MANY_REQUESTS,
            JSON,
            r#"{"error":"Too many requests. Please try again in a minute."}"#,
        );
        res.headers_mut()
            .insert(hyper::header::RETRY_AFTER, seconds.into());
        return Ok(res);
    }
    let result = if matches!(
        req.uri().path(),
        "/webhooks/razorpay" | "/webhooks/cashfree"
    ) && payments::payments_mode() != payments::Mode::Off
    {
        Ok(payments::webhook(req).await)
    } else if req.uri().path() == "/auth/google/callback" && req.method() == Method::GET {
        Ok(google::callback(req.uri()).await)
    } else if req.uri().path() == "/auth/google/fake" && req.method() == Method::GET {
        Ok(google::fake_page(req.uri()))
    } else if req.uri().path() == "/api/profile" {
        handle_profile(req, peer).await
    } else if req.uri().path() == "/api/market" {
        market::route(req, peer).await
    } else if req.uri().path() == "/api/photo" {
        faces::upload(req, peer).await
    } else if req.uri().path().starts_with("/photos/") && req.method() == Method::GET {
        faces::serve(req.uri().path()).await
    } else if req.uri().path() == "/api/live" {
        live::upgrade(req).await
    } else if matches!(req.uri().path(), "/api/training" | "/api/chat") {
        training::route(req).await
    } else if req.method() == Method::GET {
        let known = req.headers().get(IF_NONE_MATCH).cloned();
        serve_asset(req.uri().path()).await.map(|mut res| {
            // Unchanged pages and scripts answer 304 without a body.
            if known.is_some() && known.as_ref() == res.headers().get(ETAG) {
                *res.status_mut() = StatusCode::NOT_MODIFIED;
                *res.body_mut() = Body::empty();
            }
            res
        })
    } else {
        Ok(response(
            StatusCode::METHOD_NOT_ALLOWED,
            PLAIN,
            "Method not allowed",
        ))
    };
    Ok(result.unwrap_or_else(|err| {
        eprintln!("Request failed: {err}");
        response(
            StatusCode::INTERNAL_SERVER_ERROR,
            PLAIN,
            "Please retry in a moment.",
        )
    }))
}

async fn serve_asset(path: &str) -> io::Result<Response<Body>> {
    let name = if path == "/" {
        "index.html"
    } else {
        &path[1..]
    };
    let mime = match name {
        "index.html" | "terms.html" | "privacy.html" | "rules.html" | "refunds.html"
        | "pay.html" | "grievance.html" => "text/html; charset=utf-8",
        "app.js" | "explore.js" | "signin.js" | "account.js" | "player-profile.js"
        | "pro-profile.js" | "booking.js" | "my-bookings.js" | "storage.js" | "dashboard.js"
        | "home.js" | "planner.js" | "assistant.js" | "training.js" | "homework.js"
        | "reminders.js" | "chat.js" | "coaches.js" | "checkout.js" | "offers.js"
        | "coach-tools.js" | "session-chat.js" | "market.js" | "staff.js" | "receipt.js"
        | "pay.js" | "teammates.js" | "motion.js" | "haptics.js" | "push.js" | "alerts.js"
        | "sw.js" => "text/javascript; charset=utf-8",
        "tokens.css" | "explore.css" | "signin.css" | "player-profile.css" | "pro-profile.css"
        | "booking.css" | "my-bookings.css" | "account.css" | "style.css" | "dashboard.css"
        | "home.css" | "coaches.css" | "checkout.css" | "coach-tools.css" | "session-chat.css"
        | "teammates.css" | "staff.css" | "receipt.css" | "legal.css" | "pay.css" => {
            "text/css; charset=utf-8"
        }
        "sky.webp"
        | "logo.webp"
        | "aegi.webp"
        | "aegi-orange.webp"
        | "aegi-yellow.webp"
        | "aegi-red.webp"
        | "aegi-play.webp"
        | "aegi-sleep.webp"
        | "aegi-think.webp"
        | "aegi-cheer.webp"
        | "icon-teammates.webp"
        | "icon-coaching.webp"
        | "icon-pro.webp"
        | "icon-teach.webp"
        | "time-morning.webp"
        | "time-afternoon.webp"
        | "time-evening.webp"
        | "time-night.webp" => "image/webp",
        "dm-sans.woff2"
        | "barlow-condensed-latin-800-normal.woff2"
        | "barlow-condensed-latin-800-italic.woff2" => "font/woff2",
        "controls.ttf" => "font/ttf",
        _ => return Ok(response(StatusCode::NOT_FOUND, PLAIN, "Not found")),
    };
    let bytes = fs::read(Path::new("web").join(name)).await?;
    let tag = format!("\"{}\"", hex::encode(&Sha256::digest(&bytes)[..16]));
    let mut res = response(StatusCode::OK, mime, bytes);
    res.headers_mut().insert(ETAG, tag.parse().unwrap());
    res.headers_mut()
        .insert(CACHE_CONTROL, "no-cache".parse().unwrap());
    if matches!(mime, "image/webp" | "font/woff2" | "font/ttf") {
        res.headers_mut()
            .insert(CACHE_CONTROL, "public, max-age=86400".parse().unwrap());
    }
    Ok(res)
}

// The cookie always identifies the guest, even while an account is signed in.
fn profile_id(req: &Request<Body>) -> Option<Uuid> {
    req.headers()
        .get(COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|pair| Uuid::parse_str(pair.trim().strip_prefix("aegis_local=")?).ok())
}

async fn handle_profile(mut req: Request<Body>, peer: IpAddr) -> io::Result<Response<Body>> {
    let browser = profile_id(&req);
    let id = browser.unwrap_or_else(Uuid::new_v4);
    let path = Path::new(".aegis").join(format!("{id}.json"));
    let mut result = match *req.method() {
        Method::GET => match read_profile(browser, &path, training::account(&req).await?).await {
            // Re-serialize so profiles saved before newer fields existed get their defaults.
            Ok(bytes) => {
                let profile: Profile = serde_json::from_slice(&bytes)?;
                response(StatusCode::OK, JSON, serde_json::to_vec(&profile)?)
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                response(StatusCode::OK, JSON, "null")
            }
            Err(err) => return Err(err),
        },
        Method::PUT => {
            if req
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.split(';').next())
                != Some(JSON)
            {
                return Ok(response(
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    PLAIN,
                    "Expected JSON.",
                ));
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = req.body_mut().data().await {
                let chunk = chunk.map_err(io::Error::other)?;
                if bytes.len() + chunk.len() > 1024 {
                    return Ok(response(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        PLAIN,
                        "Profile too large.",
                    ));
                }
                bytes.extend_from_slice(&chunk);
            }
            let profile = match Profile::parse(&bytes) {
                Ok(profile) => profile,
                Err(message) => {
                    return Ok(response(StatusCode::UNPROCESSABLE_ENTITY, PLAIN, message));
                }
            };
            let data = serde_json::to_vec(&profile)?;
            if let Some(pool) = market::pool() {
                let account = training::account(&req).await?;
                let value = serde_json::to_value(&profile)?;
                // Anyone can invent a browser id, so limit how many new guest rows one address adds.
                if account.is_none() {
                    let known: bool = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM player_devices WHERE id=$1)",
                    )
                    .bind(id.to_string())
                    .fetch_one(pool)
                    .await
                    .map_err(io::Error::other)?;
                    if !known && limits::guest(peer, req.headers()).is_err() {
                        return Ok(response(
                            StatusCode::TOO_MANY_REQUESTS,
                            PLAIN,
                            "Too many new profiles. Please try again later.",
                        ));
                    }
                }
                training::device_query(pool, account.as_deref(), browser, || async {
                    let query = if let Some(account) = &account {
                        sqlx::query_scalar::<_, String>(
                            "UPDATE player_devices SET profile=$2,updated_at=now()
                             WHERE account_id=$1 RETURNING id",
                        )
                        .bind(account)
                    } else {
                        sqlx::query_scalar(
                            "INSERT INTO player_devices(id,profile) VALUES ($1,$2)
                             ON CONFLICT(id) DO UPDATE SET profile=excluded.profile,updated_at=now()
                             WHERE player_devices.account_id IS NULL RETURNING id",
                        )
                        .bind(id.to_string())
                    };
                    query.bind(&value).fetch_optional(pool).await
                })
                .await?
                .ok_or_else(|| io::Error::other("Profile unavailable"))?;
            } else {
                // Publish one complete revision even if the browser retries a save.
                let temp = path.with_extension(Uuid::new_v4().to_string());
                let write = async {
                    fs::write(&temp, &data).await?;
                    fs::rename(&temp, &path).await
                }
                .await;
                if let Err(err) = write {
                    let _ = fs::remove_file(temp).await;
                    return Err(err);
                }
            }
            response(StatusCode::OK, JSON, data)
        }
        _ => {
            return Ok(response(
                StatusCode::METHOD_NOT_ALLOWED,
                PLAIN,
                "Use GET or PUT.",
            ));
        }
    };
    let secure =
        if market::pool().is_some() && std::env::var("AEGIS_LOCAL_HTTP").as_deref() != Ok("1") {
            "; Secure"
        } else {
            ""
        };
    let cookie =
        format!("aegis_local={id}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000{secure}");
    result
        .headers_mut()
        .insert(SET_COOKIE, cookie.parse().unwrap());
    // Retire the narrower cookie from onboarding after copying its id.
    result.headers_mut().append(
        SET_COOKIE,
        "aegis_local=; Path=/api/profile; HttpOnly; SameSite=Strict; Max-Age=0"
            .parse()
            .unwrap(),
    );
    Ok(result)
}

async fn read_profile(
    browser: Option<Uuid>,
    path: &Path,
    account: Option<String>,
) -> io::Result<Vec<u8>> {
    if let Some(pool) = market::pool() {
        let account = account.as_deref();
        let profile = training::device_query(pool, account, browser, || async {
            sqlx::query_scalar::<_, Option<serde_json::Value>>(
                "SELECT profile FROM player_devices
                 WHERE account_id=$1 OR ($1 IS NULL AND id=$2 AND account_id IS NULL)",
            )
            .bind(account)
            .bind(browser.map(|id| id.to_string()))
            .fetch_optional(pool)
            .await
        })
        .await?;
        if let Some(profile) = profile.flatten() {
            return Ok(serde_json::to_vec(&profile)?);
        }
        // Migrate existing local cookies in the development environment only.
        let Some(id) = browser.filter(|_| account.is_none()) else {
            return Err(io::ErrorKind::NotFound.into());
        };
        if std::env::var("AEGIS_LOCAL_HTTP").as_deref() != Ok("1") {
            return Err(io::ErrorKind::NotFound.into());
        }
        let bytes = fs::read(path).await?;
        let profile: Profile = serde_json::from_slice(&bytes)?;
        sqlx::query("INSERT INTO player_devices(id,profile) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(id.to_string())
            .bind(serde_json::to_value(profile)?)
            .execute(pool)
            .await
            .map_err(io::Error::other)?;
        return Ok(bytes);
    }
    fs::read(path).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::body::to_bytes;

    const PEER: IpAddr = IpAddr::V4(std::net::Ipv4Addr::LOCALHOST);
    const VALID: &str = r#"{"handle":"player_1","goal":"coach","pace":"casual","time":"night"}"#;

    // Each test uses a fresh id, so it can never touch a real profile.
    fn request(
        method: Method,
        id: Uuid,
        mime: Option<&str>,
        body: impl Into<Body>,
    ) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri("/api/profile")
            .header(COOKIE, format!("theme=dark; aegis_local={id}"));
        if let Some(mime) = mime {
            builder = builder.header(CONTENT_TYPE, mime);
        }
        builder.body(body.into()).unwrap()
    }

    // True if the profile or a leftover temp file (`{id}.<uuid>`) exists for this id.
    fn written(id: Uuid) -> bool {
        let prefix = id.to_string();
        std::fs::read_dir(".aegis").is_ok_and(|entries| {
            entries
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with(&prefix))
        })
    }

    async fn assert_rejected(mime: Option<&str>, body: impl Into<Body>, status: StatusCode) {
        let id = Uuid::new_v4();
        let res = handle_profile(request(Method::PUT, id, mime, body), PEER)
            .await
            .unwrap();
        assert_eq!(res.status(), status);
        assert!(!written(id), "rejected request must not write files");
    }

    #[tokio::test]
    async fn rejects_malformed_json() {
        let status = StatusCode::UNPROCESSABLE_ENTITY;
        assert_rejected(Some(JSON), "{not json", status).await;
        assert_rejected(Some(JSON), "", status).await;
        assert_rejected(Some(JSON), "null", status).await;
    }

    #[tokio::test]
    async fn rejects_invalid_profiles() {
        let status = StatusCode::UNPROCESSABLE_ENTITY;
        let with = |key: &str, value: serde_json::Value| {
            let mut json: serde_json::Value = serde_json::from_str(VALID).unwrap();
            json[key] = value;
            json.to_string()
        };
        assert_rejected(Some(JSON), with("handle", "ab".into()), status).await;
        assert_rejected(Some(JSON), with("handle", "bad name!".into()), status).await;
        assert_rejected(Some(JSON), with("goal", "unknown".into()), status).await;
        assert_rejected(Some(JSON), with("extra", true.into()), status).await;
    }

    #[tokio::test]
    async fn rejects_wrong_content_type() {
        let status = StatusCode::UNSUPPORTED_MEDIA_TYPE;
        assert_rejected(None, VALID, status).await;
        assert_rejected(Some(PLAIN), VALID, status).await;
        assert_rejected(Some("application/jsonp"), VALID, status).await;
    }

    #[tokio::test]
    async fn rejects_oversized_body() {
        let padded = format!("{VALID}{}", " ".repeat(1024));
        assert_rejected(Some(JSON), padded, StatusCode::PAYLOAD_TOO_LARGE).await;
        assert_rejected(
            Some("application/json; charset=utf-8"),
            vec![b'x'; 4096],
            StatusCode::PAYLOAD_TOO_LARGE,
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_other_methods() {
        let id = Uuid::new_v4();
        let res = handle_profile(request(Method::DELETE, id, None, Body::empty()), PEER)
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert!(res.headers().get(SET_COOKIE).is_none());
    }

    #[tokio::test]
    async fn get_without_profile_returns_null_and_keeps_cookie() {
        let id = Uuid::new_v4();
        let res = handle_profile(request(Method::GET, id, None, Body::empty()), PEER)
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let cookie = res.headers()[SET_COOKIE].to_str().unwrap().to_owned();
        assert!(cookie.starts_with(&format!("aegis_local={id};")));
        assert!(cookie.contains("Path=/api;"));
        assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"));
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(res.into_body()).await.unwrap()).unwrap();
        assert!(body.is_null());
        assert!(!written(id));
    }

    #[test]
    fn invalid_cookie_is_ignored() {
        let req = Request::builder()
            .header(COOKIE, "aegis_local=../../etc/passwd")
            .body(Body::empty())
            .unwrap();
        assert_eq!(profile_id(&req), None);
    }

    #[test]
    fn only_test_mode_allows_the_checkout_frame() {
        use payments::Mode;
        let off = content_policy(Mode::Off);
        assert_eq!(off, content_policy(Mode::Fake));
        assert!(!off.contains("razorpay"));
        let test = content_policy(Mode::Test);
        assert!(test.contains("script-src 'self' https://checkout.razorpay.com;"));
        assert!(test.contains("connect-src 'self' https://api.razorpay.com;"));
        assert!(
            test.ends_with(
                "frame-src 'self' https://checkout.razorpay.com https://api.razorpay.com"
            )
        );
    }

    #[tokio::test]
    async fn home_assets_have_their_expected_types_and_cache_policy() {
        for (path, mime) in [
            ("/checkout.js", "text/javascript; charset=utf-8"),
            ("/checkout.css", "text/css; charset=utf-8"),
            ("/pay.html", "text/html; charset=utf-8"),
            ("/pay.js", "text/javascript; charset=utf-8"),
            ("/pay.css", "text/css; charset=utf-8"),
            ("/receipt.js", "text/javascript; charset=utf-8"),
            ("/receipt.css", "text/css; charset=utf-8"),
            ("/staff.js", "text/javascript; charset=utf-8"),
            ("/staff.css", "text/css; charset=utf-8"),
            ("/legal.css", "text/css; charset=utf-8"),
            ("/terms.html", "text/html; charset=utf-8"),
            ("/privacy.html", "text/html; charset=utf-8"),
            ("/rules.html", "text/html; charset=utf-8"),
            ("/refunds.html", "text/html; charset=utf-8"),
            ("/grievance.html", "text/html; charset=utf-8"),
            ("/home.js", "text/javascript; charset=utf-8"),
            ("/explore.js", "text/javascript; charset=utf-8"),
            ("/explore.css", "text/css; charset=utf-8"),
            ("/signin.js", "text/javascript; charset=utf-8"),
            ("/signin.css", "text/css; charset=utf-8"),
            ("/player-profile.js", "text/javascript; charset=utf-8"),
            ("/player-profile.css", "text/css; charset=utf-8"),
            ("/pro-profile.js", "text/javascript; charset=utf-8"),
            ("/pro-profile.css", "text/css; charset=utf-8"),
            ("/booking.js", "text/javascript; charset=utf-8"),
            ("/booking.css", "text/css; charset=utf-8"),
            ("/my-bookings.js", "text/javascript; charset=utf-8"),
            ("/my-bookings.css", "text/css; charset=utf-8"),
            ("/account.js", "text/javascript; charset=utf-8"),
            ("/account.css", "text/css; charset=utf-8"),
            ("/barlow-condensed-latin-800-normal.woff2", "font/woff2"),
            ("/barlow-condensed-latin-800-italic.woff2", "font/woff2"),
            ("/motion.js", "text/javascript; charset=utf-8"),
            ("/haptics.js", "text/javascript; charset=utf-8"),
            ("/push.js", "text/javascript; charset=utf-8"),
            ("/sw.js", "text/javascript; charset=utf-8"),
            ("/home.css", "text/css; charset=utf-8"),
        ] {
            let res = serve_asset(path).await.unwrap();
            assert_eq!(res.headers()[CONTENT_TYPE], mime, "{path}");
            let cache = if mime == "font/woff2" {
                "public, max-age=86400"
            } else {
                "no-cache"
            };
            assert_eq!(res.headers()[CACHE_CONTROL], cache, "{path}");
            assert!(res.headers().contains_key(ETAG), "{path}");
        }
        for path in [
            "/sky.webp",
            "/aegi-play.webp",
            "/aegi-sleep.webp",
            "/aegi-think.webp",
            "/aegi-cheer.webp",
            "/icon-teammates.webp",
            "/icon-coaching.webp",
            "/icon-pro.webp",
            "/icon-teach.webp",
            "/time-morning.webp",
            "/time-afternoon.webp",
            "/time-evening.webp",
            "/time-night.webp",
        ] {
            let res = serve_asset(path).await.unwrap();
            assert_eq!(res.headers()[CONTENT_TYPE], "image/webp", "{path}");
            assert_eq!(
                res.headers()[CACHE_CONTROL],
                "public, max-age=86400",
                "{path}"
            );
        }
    }

    #[tokio::test]
    async fn unknown_assets_are_not_served() {
        for path in [
            "/Cargo.toml",
            "/../Cargo.toml",
            "/web/index.html",
            "/.aegis",
        ] {
            let res = serve_asset(path).await.unwrap();
            assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
        }
    }
}
