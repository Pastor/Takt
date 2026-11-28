//! Настоящий HTTP: сервер отдаёт подготовленные варианты, не пересжимая модуль.
use axum::http::{HeaderMap, StatusCode, header};
use std::{path::PathBuf, sync::Arc};
use takt_web_server::{
    config::Config,
    db,
    rate::Window,
    routes::{self, AppState},
    store::Store,
};

const RAW: &[u8] = include_bytes!("data/compression/module.wasm");
const BR: &[u8] = include_bytes!("data/compression/module.wasm.br");
const GZIP: &[u8] = include_bytes!("data/compression/module.wasm.gz");

struct StaticServer {
    dir: PathBuf,
    url: String,
    task: tokio::task::JoinHandle<()>,
    client: reqwest::Client,
}

impl StaticServer {
    async fn open(br: bool, gzip: bool) -> Self {
        let dir = std::env::temp_dir().join(format!("takt-static-{}", uuid::Uuid::new_v4()));
        let modules = dir.join("wasm/0.63.0");
        std::fs::create_dir_all(&modules).unwrap();
        for name in ["takt.wasm", "takt-export.wasm"] {
            std::fs::write(modules.join(name), RAW).unwrap();
            if br {
                std::fs::write(modules.join(format!("{name}.br")), BR).unwrap();
            }
            if gzip {
                std::fs::write(modules.join(format!("{name}.gz")), GZIP).unwrap();
            }
        }
        std::fs::write(dir.join("index.html"), "<base href=\"/\">test").unwrap();
        let mut config = Config::from_env().unwrap();
        config.static_dir = dir.clone();
        config.base_path = "/takt".into();
        let state = Arc::new(AppState {
            pool: db::pool("host=127.0.0.1 port=1 user=unused dbname=unused").unwrap(),
            rate: Window::new(config.rate_window, config.rate_limit),
            config,
            module_version: "0.63.0".into(),
            language_version: "0.19.0".into(),
            modules: None,
            store: Arc::new(Store::new(dir.join("projects")).unwrap()),
            http: reqwest::Client::new(),
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, routes::router(state)).await.unwrap();
        });
        Self {
            dir,
            url,
            task,
            client: reqwest::Client::new(),
        }
    }

    async fn get(&self, path: &str, encoding: Option<&str>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let mut request = self.client.get(format!("{}{path}", self.url));
        if let Some(value) = encoding {
            request = request.header(header::ACCEPT_ENCODING, value);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        (status, headers, response.bytes().await.unwrap().to_vec())
    }
}

impl Drop for StaticServer {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[tokio::test]
async fn prepared_brotli_is_served_for_both_versioned_modules() {
    let server = StaticServer::open(true, true).await;
    for name in ["takt.wasm", "takt-export.wasm"] {
        let (status, headers, bytes) = server
            .get(
                &format!("/takt/wasm/0.63.0/{name}?hash=fixture"),
                Some("gzip, deflate, br, zstd"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers
                .get(header::CONTENT_ENCODING)
                .and_then(|v| v.to_str().ok()),
            Some("br")
        );
        assert_eq!(headers[header::CONTENT_TYPE], "application/wasm");
        assert_eq!(
            headers[header::CACHE_CONTROL],
            "public, max-age=31536000, immutable"
        );
        assert!(headers.get_all(header::VARY).iter().any(|v| {
            v.to_str()
                .unwrap()
                .split(',')
                .any(|v| v.trim().eq_ignore_ascii_case("accept-encoding"))
        }));
        assert_eq!(bytes, BR);
    }
}

#[tokio::test]
async fn encoding_preferences_include_wildcards_exclusions_and_identity() {
    let server = StaticServer::open(true, true).await;
    for (accept, expected) in [
        (None, Some("identity")),
        (Some(""), Some("identity")),
        (Some("br"), Some("br")),
        (Some("gzip"), Some("gzip")),
        (Some("br;q=0.4, gzip;q=0.8"), Some("gzip")),
        (Some("br;q=0, *;q=1"), Some("gzip")),
        (Some("gzip;q=0, *;q=1"), Some("br")),
        (Some("*"), Some("br")),
        (Some("*;q=0"), None),
        (Some("br;q=0,gzip;q=0"), Some("identity")),
        (Some("br;q=0,gzip;q=0,identity;q=0"), None),
        (Some("identity;q=1,br;q=0.5"), Some("identity")),
        (Some("br;q=0.5,identity;q=0"), Some("br")),
        (Some("BR;Q=1"), Some("br")),
        (Some("br;q=2,gzip"), Some("gzip")),
        (Some("br;q=0.1234,gzip"), Some("gzip")),
        (Some("br;q=1.001,gzip"), Some("gzip")),
        (Some("br;q=.5,gzip"), Some("gzip")),
        (Some("br;unknown,gzip"), Some("gzip")),
        (Some("br;q=1;unknown,gzip"), Some("gzip")),
        (Some("br;q=0,br;q=1,gzip"), Some("gzip")),
        (Some("*;q=0,br;q=1"), Some("br")),
    ] {
        let (status, headers, bytes) = server.get("/takt/wasm/0.63.0/takt.wasm", accept).await;
        let Some(expected) = expected else {
            assert_eq!(status, StatusCode::NOT_ACCEPTABLE, "{accept:?}");
            assert_eq!(headers[header::CACHE_CONTROL], "no-store");
            continue;
        };
        assert_eq!(status, StatusCode::OK, "{accept:?}");
        let actual = headers
            .get(header::CONTENT_ENCODING)
            .map(|v| v.to_str().unwrap())
            .unwrap_or("identity");
        assert_eq!(actual, expected, "{accept:?}");
        assert_eq!(
            bytes,
            match expected {
                "br" => BR,
                "gzip" => GZIP,
                _ => RAW,
            },
            "{accept:?}"
        );
    }
}

#[tokio::test]
async fn unavailable_variants_fall_back_only_to_acceptable_representations() {
    for (br, gzip, accept, expected) in [
        (false, true, "br,gzip", Some("gzip")),
        (false, true, "br;q=1,gzip;q=0.4,identity;q=0", Some("gzip")),
        (false, true, "br,identity;q=0", None),
        (false, false, "br,gzip", Some("identity")),
        (false, false, "br,gzip,identity;q=0", None),
    ] {
        let server = StaticServer::open(br, gzip).await;
        let (status, headers, _) = server
            .get("/takt/wasm/0.63.0/takt.wasm", Some(accept))
            .await;
        if let Some(expected) = expected {
            assert_eq!(status, StatusCode::OK);
            assert_eq!(
                headers
                    .get(header::CONTENT_ENCODING)
                    .map(|v| v.to_str().unwrap())
                    .unwrap_or("identity"),
                expected
            );
        } else {
            assert_eq!(status, StatusCode::NOT_ACCEPTABLE, "{br}/{gzip}/{accept}");
        }
    }
}

#[tokio::test]
async fn head_ranges_and_conditional_requests_use_the_selected_representation() {
    let server = StaticServer::open(true, true).await;
    let url = format!("{}/takt/wasm/0.63.0/takt.wasm", server.url);
    let response = server
        .client
        .head(&url)
        .header(header::ACCEPT_ENCODING, "br,identity;q=0")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_ENCODING], "br");
    assert_eq!(
        response.headers()[header::CONTENT_LENGTH],
        BR.len().to_string()
    );
    assert!(response.bytes().await.unwrap().is_empty());

    let (_, headers, _) = server.get("/takt/wasm/0.63.0/takt.wasm", Some("br")).await;
    let response = server
        .client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "br,identity;q=0")
        .header(
            header::IF_MODIFIED_SINCE,
            headers[header::LAST_MODIFIED].clone(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
    assert!(
        response
            .headers()
            .get_all(header::VARY)
            .iter()
            .any(|v| v.to_str().unwrap().contains("accept-encoding"))
    );
    assert!(response.bytes().await.unwrap().is_empty());

    let response = server
        .client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "br")
        .header(header::RANGE, "bytes=0-7")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.headers()[header::CONTENT_ENCODING], "br");
    assert_eq!(
        response.headers()[header::CONTENT_RANGE],
        format!("bytes 0-7/{}", BR.len())
    );
    assert_eq!(response.bytes().await.unwrap().as_ref(), &BR[..8]);
}

#[tokio::test]
async fn encoding_does_not_replace_missing_method_or_api_errors() {
    let server = StaticServer::open(false, false).await;
    let (status, _, _) = server
        .get("/takt/wasm/0.63.0/missing.wasm", Some("identity;q=0"))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let response = server
        .client
        .post(format!("{}/takt/wasm/0.63.0/takt.wasm", server.url))
        .header(header::ACCEPT_ENCODING, "identity;q=0")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    let (status, headers, _) = server.get("/takt/api/me", Some("identity;q=0")).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(!headers.contains_key(header::CONTENT_ENCODING));
    assert!(!headers.contains_key(header::VARY));
}

#[tokio::test]
async fn refusing_identity_cannot_be_bypassed_by_a_conditional_request() {
    let server = StaticServer::open(false, false).await;
    for method in [reqwest::Method::GET, reqwest::Method::HEAD] {
        let response = server
            .client
            .request(method, format!("{}/takt/wasm/0.63.0/takt.wasm", server.url))
            .header(header::ACCEPT_ENCODING, "br,identity;q=0")
            .header(header::IF_MODIFIED_SINCE, "Wed, 01 Jan 2098 00:00:00 GMT")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_ACCEPTABLE);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert!(response.bytes().await.unwrap().is_empty());
    }
}

#[tokio::test]
async fn multiple_encoding_fields_keep_explicit_exclusions() {
    let server = StaticServer::open(true, true).await;
    let response = server
        .client
        .get(format!("{}/takt/wasm/0.63.0/takt.wasm", server.url))
        .header(header::ACCEPT_ENCODING, "*")
        .header(header::ACCEPT_ENCODING, "br;q=0")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_ENCODING], "gzip");
    assert_eq!(response.bytes().await.unwrap().as_ref(), GZIP);
}
