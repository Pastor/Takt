//! Предсжатые варианты статики; путь и HTTP-условия обрабатывает ServeDir.
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::{body::Body, extract::Request, response::Response};
use std::{convert::Infallible, path::Path};
use tower::{ServiceExt, util::BoxCloneSyncService};
use tower_http::services::ServeDir;

type Files = BoxCloneSyncService<Request, Response, Infallible>;

pub(crate) fn service(root: &Path, fallback: Files) -> Files {
    let probe = ServeDir::new(root)
        .append_index_html_on_directories(false)
        .precompressed_br()
        .precompressed_gzip();
    let files = probe.clone().fallback(fallback);
    BoxCloneSyncService::new(tower::service_fn(move |mut request: Request| {
        let files = files.clone();
        let probe = probe.clone();
        async move {
            let selection = Selection::from_headers(request.headers());
            request
                .headers_mut()
                .insert(header::ACCEPT_ENCODING, selection.header.clone());
            // Не меняем приоритет 405; файловый сервис сам отклонит такой метод.
            if matches!(*request.method(), Method::GET | Method::HEAD) && !selection.identity {
                // HEAD без условий проверяет наличие приемлемого варианта тем же
                // файловым сервисом. Собственного разбора путей здесь нет.
                // У пробы нет page fallback: он вызывается только настоящим запросом.
                let mut head = Request::new(Body::empty());
                *head.method_mut() = Method::HEAD;
                *head.uri_mut() = request.uri().clone();
                head.headers_mut()
                    .insert(header::ACCEPT_ENCODING, selection.header);
                let available = probe.oneshot(head).await?;
                if available.status().is_success()
                    && !available.headers().contains_key(header::CONTENT_ENCODING)
                {
                    return Ok(not_acceptable());
                }
            }
            let mut response = files.oneshot(request).await?.map(Body::new);
            // Защищает и от исчезновения сжатого файла между пробой и чтением.
            if response.status().is_success()
                && !selection.identity
                && !response.headers().contains_key(header::CONTENT_ENCODING)
            {
                response = not_acceptable();
            }
            vary(response.headers_mut());
            Ok(response)
        }
    }))
}

fn not_acceptable() -> Response {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = StatusCode::NOT_ACCEPTABLE;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    vary(response.headers_mut());
    response
}

fn vary(headers: &mut HeaderMap) {
    let present = headers.get_all(header::VARY).iter().any(|value| {
        value.to_str().is_ok_and(|value| {
            value.split(',').any(|name| {
                name.trim() == "*" || name.trim().eq_ignore_ascii_case("accept-encoding")
            })
        })
    });
    if !present {
        headers.append(header::VARY, HeaderValue::from_static("accept-encoding"));
    }
}

struct Selection {
    header: HeaderValue,
    identity: bool,
}

impl Selection {
    fn from_headers(headers: &HeaderMap) -> Self {
        // Веса целочисленные: грамматика HTTP допускает ровно три знака дроби.
        let (mut br, mut gzip, mut identity, mut star) = (None, None, None, None);
        for value in headers.get_all(header::ACCEPT_ENCODING) {
            let Ok(value) = value.to_str() else { continue };
            for item in value.split(',') {
                let mut fields = item.split(';');
                let name = fields.next().unwrap_or("").trim();
                let q = match fields.next() {
                    None => 1000,
                    Some(param) if fields.next().is_none() => quality(param.trim()).unwrap_or(0),
                    Some(_) => 0,
                };
                let slot = if name.eq_ignore_ascii_case("br") {
                    &mut br
                } else if name.eq_ignore_ascii_case("gzip") || name.eq_ignore_ascii_case("x-gzip") {
                    &mut gzip
                } else if name.eq_ignore_ascii_case("identity") {
                    &mut identity
                } else if name == "*" {
                    &mut star
                } else {
                    continue;
                };
                // При противоречивом повторе запрет нельзя обойти второй записью.
                *slot = Some(slot.map_or(q, |old: u16| old.min(q)));
            }
        }
        let allowed = identity.map_or(star != Some(0), |q| q > 0);
        let mut normalized = format!(
            "br;q={:.3},gzip;q={:.3}",
            f64::from(br.or(star).unwrap_or(0)) / 1000.0,
            f64::from(gzip.or(star).unwrap_or(0)) / 1000.0
        );
        if let Some(q) = identity {
            normalized.push_str(&format!(",identity;q={:.3}", f64::from(q) / 1000.0));
        }
        Self {
            header: HeaderValue::from_str(&normalized).expect("fixed ASCII coding weights"),
            identity: allowed,
        }
    }
}

fn quality(value: &str) -> Option<u16> {
    let (name, value) = value.split_once('=')?;
    if !name.eq_ignore_ascii_case("q") {
        return None;
    }
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    if !matches!(whole, "0" | "1")
        || fraction.len() > 3
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let mut q = if whole == "1" { 1000 } else { 0 };
    let mut factor = 100;
    for b in fraction.bytes() {
        q += u16::from(b - b'0') * factor;
        factor /= 10;
    }
    (q <= 1000).then_some(q)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vary_preserves_other_fields_and_does_not_duplicate() {
        let mut headers = HeaderMap::new();
        headers.append(header::VARY, HeaderValue::from_static("origin"));
        vary(&mut headers);
        vary(&mut headers);
        assert_eq!(headers.get_all(header::VARY).iter().count(), 2);
        assert_eq!(headers[header::VARY], "origin");
        headers.insert(header::VARY, HeaderValue::from_static("*"));
        vary(&mut headers);
        assert_eq!(headers.get_all(header::VARY).iter().count(), 1);
    }
}
