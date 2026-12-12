mod common;
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use common::Stand;
use http_body_util::BodyExt as _;
use tower::ServiceExt as _;

const SVG: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><path id="glyph" d="M0 0L10 10"/></defs><use href="#glyph"/></svg>"##;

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
async fn resources_acl_cas_archive_and_fork_are_lossless() {
    let _scenario = common::archive_scenario().await;
    let stand = Stand::open("resources_roundtrip")
        .await
        .expect("TAKT_WEB_TEST_DB required");
    let token = owner(&stand, "resource-owner").await;
    let other = owner(&stand, "resource-other").await;
    let (_, project) = stand
        .post_as(
            "/api/projects",
            &token,
            serde_json::json!({"name":"Resources"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    let (_, file) = stand
        .put_as(
            &format!("/api/projects/{id}/files/TASK.md"),
            &token,
            serde_json::json!({"text":"![Plan](resources/plan.svg)"}),
        )
        .await;
    let path = format!("/api/projects/{id}/resources/plan.svg");
    assert_eq!(
        binary(&stand, "PUT", &path, None, SVG).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        binary(&stand, "GET", &path, None, &[]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&other), SVG).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), b"<html/>")
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), SVG).await.0,
        StatusCode::OK
    );
    let (status, bytes, headers) = binary(&stand, "GET", &path, Some(&token), &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bytes, SVG);
    assert_eq!(headers["content-type"], "image/svg+xml");
    assert_eq!(headers["x-content-type-options"], "nosniff");
    assert!(
        headers["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("sandbox")
    );
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), SVG).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &(path.clone() + "?version=1"),
            Some(&token),
            SVG
        )
        .await
        .0,
        StatusCode::OK
    );
    let (_, read) = stand.get_as(&format!("/api/projects/{id}"), &token).await;
    assert_eq!(read["size_bytes"], "![Plan](resources/plan.svg)".len());
    assert_eq!(read["revision"], file["revision"]);
    let (_, archive, _) = binary(
        &stand,
        "GET",
        &format!("/api/projects/{id}/archive"),
        Some(&token),
        &[],
    )
    .await;
    let imported = takt_project::unpack(&archive, takt_project::Limits::NONE).unwrap();
    assert_eq!(imported.resources, vec![("plan.svg".into(), SVG.to_vec())]);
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
        "/api/projects/{}/resources/plan.svg",
        copy["id"].as_str().unwrap()
    );
    assert_eq!(
        binary(&stand, "GET", &copy_path, Some(&token), &[]).await.1,
        SVG
    );
    stand
        .put_as(
            &format!("/api/projects/{id}/grants/resource-other"),
            &token,
            serde_json::json!({"level":"view"}),
        )
        .await;
    assert_eq!(
        binary(&stand, "GET", &path, Some(&other), &[]).await.0,
        StatusCode::OK
    );
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &(path.clone() + "?version=2"),
            Some(&other),
            SVG
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    stand
        .put_as(
            &format!("/api/projects/{id}/grants/resource-other"),
            &token,
            serde_json::json!({"level":"fork"}),
        )
        .await;
    let (status, fork) = stand
        .post_as(
            &format!("/api/projects/{id}/fork"),
            &other,
            serde_json::json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{fork}");
    let fork_path = format!(
        "/api/projects/{}/resources/plan.svg",
        fork["id"].as_str().unwrap()
    );
    assert_eq!(
        binary(&stand, "GET", &fork_path, Some(&other), &[]).await.1,
        SVG
    );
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
    stand.drop_schema().await;
}

#[tokio::test]
async fn resources_quotas_and_active_payloads_are_refused() {
    let stand = Stand::open("resources_limits")
        .await
        .expect("TAKT_WEB_TEST_DB required");
    let token = owner(&stand, "res-limit-owner").await;
    let (_, project) = stand
        .post_as(
            "/api/projects",
            &token,
            serde_json::json!({"name":"Limits"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    let path = format!("/api/projects/{id}/resources/plan.svg");
    for body in [b"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><script>alert(1)</script></svg>".as_slice(),b"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><use href='https://example.com/x'/></svg>".as_slice()] {assert_eq!(binary(&stand,"PUT",&path,Some(&token),body).await.0,StatusCode::BAD_REQUEST);}
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &format!("/api/projects/{id}/resources/a%2Fb.svg"),
            Some(&token),
            SVG
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &path,
            Some(&token),
            &vec![b'x'; takt_project::images::FILE_BYTES + 1]
        )
        .await
        .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let client = pool.get().await.unwrap();
    for index in 0..128 {
        client
            .execute(
                "INSERT INTO project_resources(project_id,name,data) VALUES($1,$2,$3)",
                &[&id, &format!("f{index}.svg"), &SVG],
            )
            .await
            .unwrap();
    }
    let (status, _, _) = binary(&stand, "PUT", &path, Some(&token), SVG).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    client
        .execute("DELETE FROM project_resources WHERE project_id=$1", &[&id])
        .await
        .unwrap();
    // Data sizes in the fixture hit the project quota without creating 128 HTTP requests.
    for index in 0..7 {
        let size = if index == 6 {
            4 * 1024 * 1024
        } else {
            10 * 1024 * 1024
        };
        client
            .execute(
                "INSERT INTO project_resources(project_id,name,data) VALUES($1,$2,$3)",
                &[&id, &format!("q{index}.svg"), &vec![0u8; size]],
            )
            .await
            .unwrap();
    }
    assert_eq!(
        binary(&stand, "PUT", &path, Some(&token), SVG).await.0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    stand.drop_schema().await;
}

#[tokio::test]
async fn owner_resource_quota_refuses_fork_and_import_before_filesystem_writes() {
    let _scenario = common::archive_scenario().await;
    let stand = Stand::open("resources_owner_quota")
        .await
        .expect("TAKT_WEB_TEST_DB required");
    let source_owner = owner(&stand, "quota-source").await;
    let recipient = owner(&stand, "quota-recipient").await;
    let (_, source) = stand
        .post_as(
            "/api/projects",
            &source_owner,
            serde_json::json!({"name":"Source"}),
        )
        .await;
    let source_id = source["id"].as_str().unwrap();
    stand
        .put_as(
            &format!("/api/projects/{source_id}/files/TASK.md"),
            &source_owner,
            serde_json::json!({"text":"![Plan](resources/plan.svg)"}),
        )
        .await;
    assert_eq!(
        binary(
            &stand,
            "PUT",
            &format!("/api/projects/{source_id}/resources/plan.svg"),
            Some(&source_owner),
            SVG
        )
        .await
        .0,
        StatusCode::OK
    );
    stand
        .put_as(
            &format!("/api/projects/{source_id}/grants/quota-recipient"),
            &source_owner,
            serde_json::json!({"level":"fork"}),
        )
        .await;
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let client = pool.get().await.unwrap();
    for index in 0..4 {
        let (_, project) = stand
            .post_as(
                "/api/projects",
                &recipient,
                serde_json::json!({"name":format!("Quota {index}")}),
            )
            .await;
        let id = project["id"].as_str().unwrap();
        client.execute("INSERT INTO project_resources(project_id,name,data) SELECT $1,'q'||n||'.svg',repeat('x',8388608)::bytea FROM generate_series(1,8) n",&[&id]).await.unwrap();
    }
    let recipient_id: String = client
        .query_one("SELECT id FROM users WHERE login='quota-recipient'", &[])
        .await
        .unwrap()
        .get(0);
    assert!(stand.store.projects_of(&recipient_id).unwrap().is_empty());
    let (status, _) = stand
        .post_as(
            &format!("/api/projects/{source_id}/fork"),
            &recipient,
            serde_json::json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(
        stand.store.projects_of(&recipient_id).unwrap().is_empty(),
        "refused fork wrote orphan source files"
    );
    let (_, archive, _) = binary(
        &stand,
        "GET",
        &format!("/api/projects/{source_id}/archive"),
        Some(&source_owner),
        &[],
    )
    .await;
    assert_eq!(
        binary(
            &stand,
            "POST",
            "/api/projects/import",
            Some(&recipient),
            &archive
        )
        .await
        .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert!(
        stand.store.projects_of(&recipient_id).unwrap().is_empty(),
        "refused import wrote orphan source files"
    );
    stand.drop_schema().await;
}

#[tokio::test]
async fn schema_16_upgrade_adds_resources_without_changing_existing_sources() {
    let stand = Stand::open("resources_migration")
        .await
        .expect("TAKT_WEB_TEST_DB required");
    let token = owner(&stand, "migration-owner").await;
    let (_, project) = stand
        .post_as(
            "/api/projects",
            &token,
            serde_json::json!({"name":"Existing"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    stand
        .put_as(
            &format!("/api/projects/{id}/files/TASK.md"),
            &token,
            serde_json::json!({"text":"existing text"}),
        )
        .await;
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    client
        .batch_execute("DROP TABLE project_resources; UPDATE schema_version SET version=16;")
        .await
        .unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    assert_eq!(
        client
            .query_one("SELECT version FROM schema_version", &[])
            .await
            .unwrap()
            .get::<_, i64>(0),
        takt_web_server::db::SCHEMA_VERSION
    );
    assert_eq!(
        client
            .query_one("SELECT count(*) FROM project_resources", &[])
            .await
            .unwrap()
            .get::<_, i64>(0),
        0
    );
    let (status, file) = stand
        .get_as(&format!("/api/projects/{id}/files/TASK.md"), &token)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["text"], "existing text");
    stand.drop_schema().await;
}
