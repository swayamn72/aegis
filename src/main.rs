mod profile;

use hyper::{
    Body, Method, Request, Response, Server, StatusCode,
    body::HttpBody,
    header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, SET_COOKIE},
    service::{make_service_fn, service_fn},
};
use profile::Profile;
use std::{convert::Infallible, io, path::Path};
use tokio::fs;
use uuid::Uuid;

const JSON: &str = "application/json";
const PLAIN: &str = "text/plain; charset=utf-8";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    fs::create_dir_all(".aegis").await?;
    let address = ([127, 0, 0, 1], 4173).into();
    let service = make_service_fn(|_| async { Ok::<_, Infallible>(service_fn(serve)) });
    let server = Server::try_bind(&address)?.serve(service);
    println!("Aegis is running at http://{address}");
    server.await?;
    Ok(())
}

fn response(status: StatusCode, mime: &str, body: impl Into<Body>) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime)
        .header(CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(
            "Content-Security-Policy",
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        )
        .body(body.into())
        .unwrap()
}

async fn serve(req: Request<Body>) -> Result<Response<Body>, Infallible> {
    let result = if req.uri().path() == "/api/profile" {
        handle_profile(req).await
    } else if req.method() == Method::GET {
        serve_asset(req.uri().path()).await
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
        "index.html" => "text/html; charset=utf-8",
        "app.js" | "storage.js" => "text/javascript; charset=utf-8",
        "style.css" => "text/css; charset=utf-8",
        "logo.png" | "aegi.png" | "aegi-orange.png" | "aegi-yellow.png" | "aegi-red.png" => {
            "image/png"
        }
        "dm-sans.woff2" => "font/woff2",
        "controls.ttf" => "font/ttf",
        _ => return Ok(response(StatusCode::NOT_FOUND, PLAIN, "Not found")),
    };
    let bytes = fs::read(Path::new("web").join(name)).await?;
    Ok(response(StatusCode::OK, mime, bytes))
}

// A browser gets its own local profile. The handle is a display preference, never a lookup key.
fn profile_id(req: &Request<Body>) -> Option<Uuid> {
    req.headers()
        .get(COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|pair| Uuid::parse_str(pair.trim().strip_prefix("aegis_local=")?).ok())
}

async fn handle_profile(mut req: Request<Body>) -> io::Result<Response<Body>> {
    let id = profile_id(&req).unwrap_or_else(Uuid::new_v4);
    let path = Path::new(".aegis").join(format!("{id}.json"));
    let mut result = match *req.method() {
        Method::GET => match fs::read(&path).await {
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
    let cookie =
        format!("aegis_local={id}; Path=/api/profile; HttpOnly; SameSite=Strict; Max-Age=31536000");
    result
        .headers_mut()
        .insert(SET_COOKIE, cookie.parse().unwrap());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::body::to_bytes;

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
        let res = handle_profile(request(Method::PUT, id, mime, body))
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
        let res = handle_profile(request(Method::DELETE, id, None, Body::empty()))
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert!(res.headers().get(SET_COOKIE).is_none());
    }

    #[tokio::test]
    async fn get_without_profile_returns_null_and_keeps_cookie() {
        let id = Uuid::new_v4();
        let res = handle_profile(request(Method::GET, id, None, Body::empty()))
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let cookie = res.headers()[SET_COOKIE].to_str().unwrap().to_owned();
        assert!(cookie.starts_with(&format!("aegis_local={id};")));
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
