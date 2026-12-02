mod common;
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use common::{Stand, skipped};
use http_body_util::BodyExt as _;
use tower::ServiceExt as _;

const GIF: &[u8] = include_bytes!("fixtures/media.gif");

async fn owner(stand: &Stand, login: &str) -> String {
    let (status, body) = stand
        .post(
            "/api/register",
            serde_json::json!({"login":login,"password":"пароль-пароль"}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["access_token"].as_str().unwrap().into()
}
async fn binary(
    stand: &Stand,
    method: &str,
    path: &str,
    token: Option<&str>,
    data: &[u8],
) -> (StatusCode, Vec<u8>, axum::http::HeaderMap) {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    let response = stand
        .app
        .clone()
        .oneshot(builder.body(Body::from(data.to_vec())).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, bytes, headers)
}

#[tokio::test]
async fn media_permissions_versions_and_archive_roundtrip() {
    let Some(stand) = Stand::open("media_roundtrip").await else {
        return skipped("GIF");
    };
    let token = owner(&stand, "media-owner").await;
    let stranger = owner(&stand, "media-other").await;
    let (_, project) = stand
        .post_as("/api/projects", &token, serde_json::json!({"name":"GIF"}))
        .await;
    let id = project["id"].as_str().unwrap();
    let (status, _) = stand
        .put_as(
            &format!("/api/projects/{id}/files/model.takt"),
            &token,
            serde_json::json!({"text":"model A { start Idle {} }"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let path = format!("/api/projects/{id}/media/operational__01.gif");
    assert_eq!(
        binary(&stand, "PUT", &path, None, GIF).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        binary(&stand, "GET", &path, None, &[]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&stranger), GIF).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), b"<svg/>")
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let (status, data, _) = binary(&stand, "PUT", &path, Some(&token), GIF).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&data));
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&data).unwrap()["frames"],
        2
    );
    let (status, data, headers) = binary(&stand, "GET", &path, Some(&token), &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(data, GIF);
    assert_eq!(headers["content-type"], "image/gif");
    assert_eq!(headers["cache-control"], "private, no-store");
    assert_eq!(
        binary(&stand, "GET", &path, Some(&stranger), &[]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), GIF).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &(path.clone() + "?version=1"),
            Some(&token),
            GIF
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, archive, _) = binary(
        &stand,
        "GET",
        &format!("/api/projects/{id}/archive"),
        Some(&token),
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, copy, _) = binary(
        &stand,
        "POST",
        "/api/projects/import",
        Some(&token),
        &archive,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "{}",
        String::from_utf8_lossy(&copy)
    );
    let copy: serde_json::Value = serde_json::from_slice(&copy).unwrap();
    let copy_path = format!(
        "/api/projects/{}/media/operational__01.gif",
        copy["id"].as_str().unwrap()
    );
    assert_eq!(
        binary(&stand, "GET", &copy_path, Some(&token), &[]).await.1,
        GIF
    );
    let (status, _) = stand
        .put_as(
            &format!("/api/projects/{id}/grants/media-other"),
            &token,
            serde_json::json!({"level":"view"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        binary(&stand, "GET", &path, Some(&stranger), &[]).await.0,
        StatusCode::OK
    );
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &(path.clone() + "?version=2"),
            Some(&stranger),
            GIF
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    stand
        .put_as(
            &format!("/api/projects/{id}/grants/media-other"),
            &token,
            serde_json::json!({"level":"fork"}),
        )
        .await;
    let (status, fork) = stand
        .post_as(
            &format!("/api/projects/{id}/fork"),
            &stranger,
            serde_json::json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{fork}");
    let fork_path = format!(
        "/api/projects/{}/media/operational__01.gif",
        fork["id"].as_str().unwrap()
    );
    assert_eq!(
        binary(&stand, "GET", &fork_path, Some(&stranger), &[])
            .await
            .1,
        GIF
    );
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let db = pool.get().await.unwrap();
    db.execute("INSERT INTO project_media(project_id,name,data,width,height,frames) SELECT $1, 'f'||g||'.gif', $2, 2,2,2 FROM generate_series(1,127) g", &[&id,&GIF]).await.unwrap();
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &format!("/api/projects/{id}/media/overflow.gif"),
            Some(&token),
            GIF
        )
        .await
        .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    db.execute(
        "DELETE FROM project_media WHERE project_id=$1 AND name LIKE 'f%.gif'",
        &[&id],
    )
    .await
    .unwrap();
    assert_eq!(
        binary(
            &stand,
            "DELETE",
            &(path.clone() + "?version=1"),
            Some(&token),
            &[]
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        binary(
            &stand,
            "DELETE",
            &(path.clone() + "?version=2"),
            Some(&token),
            &[]
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        binary(&stand, "GET", &path, Some(&token), &[]).await.0,
        StatusCode::NOT_FOUND
    );
    stand.drop_schema().await;
}

#[tokio::test]
async fn both_deployed_schema_13_variants_upgrade_without_losing_gifs() {
    use base64::Engine as _;
    let Some(stand) = Stand::open("media_schema14").await else {
        return skipped("schema14");
    };
    let token = owner(&stand, "schema-owner").await;
    let (_, p) = stand
        .post_as(
            "/api/projects",
            &token,
            serde_json::json!({"name":"migration"}),
        )
        .await;
    let id = p["id"].as_str().unwrap();
    let path = format!("/api/projects/{id}/media/operational__01.gif");
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), GIF).await.0,
        StatusCode::OK
    );
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    // Live 13: BYTEA exists, but gif was not yet added to project_files.
    client.batch_execute("ALTER TABLE project_files DROP CONSTRAINT project_files_kind_check; ALTER TABLE project_files ADD CONSTRAINT project_files_kind_check CHECK(kind IN ('takt','scenario','markdown','layout','address_map')); UPDATE schema_version SET version=13;").await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    assert_eq!(binary(&stand, "GET", &path, Some(&token), &[]).await.1, GIF);
    let native = format!("/api/projects/{id}/files/native.gif");
    let encoded = base64::engine::general_purpose::STANDARD.encode(GIF);
    assert_eq!(
        stand
            .put_as(
                &native,
                &token,
                serde_json::json!({"text":encoded,"encoding":"base64"})
            )
            .await
            .0,
        StatusCode::OK
    );
    // Published v2 13: native GIF resources exist, BYTEA table does not.
    client
        .batch_execute("DROP TABLE project_media; UPDATE schema_version SET version=13;")
        .await
        .unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    let (status, file) = stand.get_as(&native, &token).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["text"], encoded);
    let version: i64 = client
        .query_one("SELECT version FROM schema_version", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(version, takt_web_server::db::SCHEMA_VERSION);
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), GIF).await.0,
        StatusCode::OK
    );
    stand.drop_schema().await;
}
