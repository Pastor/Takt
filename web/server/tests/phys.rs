//! Physical descriptions remain ordinary private project sources through upgrade.
mod common;
use axum::http::StatusCode;
use common::Stand;

#[tokio::test]
async fn upgrade17_preserves_sources_and_accepts_phys_without_weakening_access() {
    let stand = Stand::open("phys_upgrade17")
        .await
        .expect("TAKT_WEB_TEST_DB required");
    let (_, user) = stand
        .post(
            "/api/register",
            serde_json::json!({"login":"phys_owner", "password":"phys-test-password"}),
        )
        .await;
    let token = user["access_token"].as_str().unwrap();
    let (_, project) = stand
        .post_as(
            "/api/projects",
            token,
            serde_json::json!({"name":"Physical"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    let model = format!("/api/projects/{id}/files/controller.takt");
    assert_eq!(
        stand
            .put_as(&model, token, serde_json::json!({"text":"start Run {}"}))
            .await
            .0,
        StatusCode::OK
    );
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    client.batch_execute("ALTER TABLE project_files DROP CONSTRAINT project_files_kind_check;
      ALTER TABLE project_files ADD CONSTRAINT project_files_kind_check CHECK(kind IN ('takt','scenario','markdown','layout','address_map','gif'));
      UPDATE schema_version SET version=17;").await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    let version: i64 = client
        .query_one("SELECT version FROM schema_version", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(version, takt_web_server::db::SCHEMA_VERSION);
    assert_eq!(stand.get_as(&model, token).await.1["text"], "start Run {}");
    let path = format!("/api/projects/{id}/files/controller.takt-phys");
    let text = "{\"format\":\"takt-phys\",\"version\":1}";
    let (status, saved) = stand
        .put_as(&path, token, serde_json::json!({"text":text}))
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let (_, loaded) = stand.get_as(&format!("/api/projects/{id}"), token).await;
    assert!(
        loaded["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|file| file["name"] == "controller.takt-phys" && file["kind"] == "phys")
    );
    assert_eq!(stand.get_as(&path, token).await.1["text"], text);
    assert_eq!(stand.get(&path).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        stand
            .put_as(&path, "invalid", serde_json::json!({"text":text}))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    stand.drop_schema().await;
}
