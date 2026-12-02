mod common;
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use common::{Stand, skipped};
use http_body_util::BodyExt as _;
use serde_json::{Value, json};
use tower::ServiceExt as _;
// Archive capture uses a process-wide memory permit; independent fixtures serialize exports.
static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
const GIF: &[u8] = include_bytes!("fixtures/media.gif");
async fn binary(
    s: &Stand,
    method: &str,
    path: &str,
    token: &str,
    bytes: &[u8],
) -> (StatusCode, Vec<u8>) {
    let response = s
        .app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header("authorization", format!("Bearer {token}"))
                .body(Body::from(bytes.to_vec()))
                .unwrap(),
        )
        .await
        .unwrap();
    (
        response.status(),
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}
async fn metadata(s: &Stand, id: &str, token: &str) -> Value {
    s.get_as(&format!("/api/projects/{id}/actions"), token)
        .await
        .1
}
async fn export(s: &Stand, id: &str, token: &str) -> Vec<u8> {
    let (status, bytes) =
        binary(s, "GET", &format!("/api/projects/{id}/archive"), token, &[]).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&bytes)
    );
    bytes
}
#[tokio::test]
async fn metadata_permissions_versions_both_gif_paths_and_archive_roundtrip() {
    let _serial = SERIAL.lock().await;
    let Some(s) = Stand::open("actions_roundtrip").await else {
        return skipped("actions");
    };
    let (_, login) = s
        .post(
            "/api/register",
            json!({"login":"actions-owner","password":"пароль-пароль"}),
        )
        .await;
    let token = login["access_token"].as_str().unwrap();
    let (_, login) = s
        .post(
            "/api/register",
            json!({"login":"actions-other","password":"пароль-пароль"}),
        )
        .await;
    let other = login["access_token"].as_str().unwrap();
    let (_, project) = s
        .post_as("/api/projects", token, json!({"name":"Примеры"}))
        .await;
    let id = project["id"].as_str().unwrap();
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/model.takt"),
            token,
            json!({"text":"model A { start Idle {} }"})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/run.json"),
            token,
            json!({"text":"[]"})
        )
        .await
        .0,
        StatusCode::OK
    );
    let media = format!("/api/projects/{id}/media/neutral.gif");
    assert_eq!(
        binary(&s, "PUT", &media, token, GIF).await.0,
        StatusCode::OK
    );
    let encoded = takt_project::resource::from_bytes("file.gif", GIF.to_vec()).unwrap();
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/file.gif"),
            token,
            json!({"text":encoded,"encoding":"base64"})
        )
        .await
        .0,
        StatusCode::OK
    );
    // Namespace collisions are refused under the same project lock, both ways.
    assert_eq!(
        binary(
            &s,
            "PUT",
            &format!("/api/projects/{id}/media/file.gif"),
            token,
            GIF
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/neutral.gif"),
            token,
            json!({"text":encoded,"encoding":"base64"})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let manifest = json!({"version":1,"examples":[{"name":"Без видео","scenario":"run.json","views":[]},{"name":"Любое имя","views":[{"name":"Вид А","file":"neutral.gif"},{"name":"Вид Б","file":"file.gif"}]}]});
    let version = metadata(&s, id, token).await["version"].as_i64().unwrap();
    let path = format!("/api/projects/{id}/actions?version={version}");
    assert_eq!(
        s.put_as(&path, other, manifest.clone()).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        s.put_as(&path, token, manifest.clone()).await.0,
        StatusCode::OK
    );
    assert_eq!(
        s.put_as(&path, token, manifest.clone()).await.0,
        StatusCode::CONFLICT
    );
    let bytes = export(&s, id, token).await;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    for name in [
        "actions/metadata.json",
        "actions/neutral.gif",
        "actions/file.gif",
    ] {
        assert!(zip.by_name(name).is_ok(), "{name}");
    }
    assert!(zip.by_name("src/file.gif").is_err());
    assert!(zip.by_name("media/neutral.gif").is_err());
    let (status, copy) = s.upload("/api/projects/import", token, &bytes).await;
    assert_eq!(status, StatusCode::CREATED, "{copy}");
    let copy = copy["id"].as_str().unwrap();
    assert_eq!(metadata(&s, copy, token).await["metadata"], manifest);
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/grants/actions-other"),
            token,
            json!({"level":"fork"})
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, fork) = s
        .post_as(&format!("/api/projects/{id}/fork"), other, json!({}))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{fork}");
    assert_eq!(
        metadata(&s, fork["id"].as_str().unwrap(), other).await["metadata"],
        manifest
    );
    assert_eq!(
        s.post_as(
            &format!("/api/projects/{id}/files/file.gif/rename"),
            token,
            json!({"to":"renamed.gif"})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        metadata(&s, id, token).await["metadata"]["examples"][1]["views"][1]["file"],
        "renamed.gif"
    );
    assert_eq!(
        s.post_as(
            &format!("/api/projects/{id}/files/run.json/rename"),
            token,
            json!({"to":"renamed.json"})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        metadata(&s, id, token).await["metadata"]["examples"][0]["scenario"],
        "renamed.json"
    );
    assert_eq!(
        binary(
            &s,
            "DELETE",
            &format!("/api/projects/{id}/files/renamed.json"),
            token,
            &[]
        )
        .await
        .0,
        StatusCode::OK
    );
    assert!(
        metadata(&s, id, token).await["metadata"]["examples"][0]
            .get("scenario")
            .is_none()
    );
    let legacy=takt_project::pack_files(&[("takt-project.json".into(),json!({"format":6,"name":"Legacy collision","files":[{"name":"file.gif","kind":"gif"}]}).to_string().into_bytes()),("src/file.gif".into(),GIF.to_vec()),("media/file.gif".into(),GIF.to_vec())]).unwrap();
    let before = s
        .get_as("/api/projects", token)
        .await
        .1
        .as_array()
        .unwrap()
        .len();
    assert_eq!(
        s.upload("/api/projects/import", token, &legacy).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        s.get_as("/api/projects", token)
            .await
            .1
            .as_array()
            .unwrap()
            .len(),
        before
    );
    let mixed = takt_project::pack_files(&[("takt-project.json".into(),json!({"format":7,"name":"Mixed collision","files":[{"name":"model.takt","kind":"takt"}]}).to_string().into_bytes()),("src/model.takt".into(),b"model A { start Idle {} }".to_vec()),("src/file.gif".into(),GIF.to_vec()),("actions/file.gif".into(),GIF.to_vec()),("actions/metadata.json".into(),br#"{"version":1,"examples":[]}"#.to_vec())]).unwrap();
    assert_eq!(
        s.upload("/api/projects/import", token, &mixed).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        s.get_as("/api/projects", token)
            .await
            .1
            .as_array()
            .unwrap()
            .len(),
        before
    );
    // A valid empty manifest plus only a file-backed GIF must round-trip too.
    let v = metadata(&s, id, token).await["version"].as_i64().unwrap();
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/actions?version={v}"),
            token,
            json!({"version":1,"examples":[]})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        binary(&s, "DELETE", &format!("{media}?version=1"), token, &[])
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let bytes = export(&s, id, token).await;
    let (status, copy) = s.upload("/api/projects/import", token, &bytes).await;
    assert_eq!(status, StatusCode::CREATED, "{copy}");
    assert_eq!(
        metadata(&s, copy["id"].as_str().unwrap(), token).await["metadata"]["examples"],
        json!([])
    );
    let full = json!({"version":1,"examples":(0..256).map(|n|json!({"name":format!("Example{n}"),"views":[]})).collect::<Vec<_>>()});
    let v = metadata(&s, id, token).await["version"].as_i64().unwrap();
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/actions?version={v}"),
            token,
            full
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/rejected.gif"),
            token,
            json!({"text":encoded,"encoding":"base64"})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let pool = takt_web_server::db::pool(&s.scoped()).unwrap();
    let client = pool.get().await.unwrap();
    let owner: String = client
        .query_one("SELECT owner_id FROM projects WHERE id=$1", &[&id])
        .await
        .unwrap()
        .get(0);
    assert!(s.store.read(&owner, id, "rejected.gif").is_err());
    assert_eq!(
        s.get_as(&format!("/api/projects/{id}/files/rejected.gif"), token)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    s.drop_schema().await;
}

#[test]
fn metadata_validation_and_legacy_import_collision() {
    use takt_web_server::{actions::Metadata, media_archive};
    assert!(Metadata::parse(br#"{"version":1,"examples":[{"name":"x","views":[]}]}"#).is_ok());
    for bad in [
        json!({"version":2,"examples":[]}),
        json!({"version":1,"examples":[{"name":"x","views":[{"name":"v","file":"../x.gif"}]}]}),
        json!({"version":1,"examples":[{"name":"x","views":[]},{"name":"x","views":[]}]}),
    ] {
        assert!(Metadata::parse(&serde_json::to_vec(&bad).unwrap()).is_err());
    }
    let meta=Metadata::parse(br#"{"version":1,"examples":[{"name":"x","scenario":"run.json","views":[{"name":"v","file":"x.gif"}]}]}"#).unwrap();
    assert!(meta.references(["x.gif"], ["run.json"]).is_ok());
    assert!(meta.references([], ["run.json"]).is_err());
    assert!(meta.references(["x.gif"], []).is_err());
    let names: Vec<String> = (0..160).map(|n| format!("file{n}.gif")).collect();
    assert!(
        Metadata::legacy(names.iter().map(String::as_str), &[])
            .validate()
            .is_ok()
    );
    let legacy = takt_project::pack_files(&[("media/movie.gif".into(), GIF.to_vec())]).unwrap();
    assert!(media_archive::unpack(&legacy, &["movie.gif".into()], &[]).is_err());
    let actions = takt_project::pack_files(&[("actions/movie.gif".into(), GIF.to_vec())]).unwrap();
    assert!(media_archive::unpack(&actions, &[], &[]).is_err());
    let legacy = media_archive::unpack(&legacy, &[], &[]).unwrap();
    assert_eq!(legacy.files.len(), 1);
    assert!(legacy.metadata.is_none());
}

#[tokio::test]
async fn migration14_preserves_mixed_legacy_resources_and_persists_explicit_names() {
    let _serial = SERIAL.lock().await;
    let Some(s) = Stand::open("actions_migrate").await else {
        return skipped("actions migration");
    };
    let (_, login) = s
        .post(
            "/api/register",
            json!({"login":"migration-owner","password":"пароль-пароль"}),
        )
        .await;
    let token = login["access_token"].as_str().unwrap();
    let (_, project) = s
        .post_as("/api/projects", token, json!({"name":"Legacy"}))
        .await;
    let id = project["id"].as_str().unwrap();
    let pool = takt_web_server::db::pool(&s.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    client.execute("INSERT INTO project_media(project_id,name,data,width,height,frames) SELECT $1,'neutral_'||n||'.gif',$2,2,2,2 FROM generate_series(1,128) n",&[&id,&GIF]).await.unwrap();
    client.execute("INSERT INTO project_files(project_id,name,kind,size_bytes) SELECT $1,'file_'||n||'.gif','gif',1 FROM generate_series(1,32) n",&[&id]).await.unwrap();
    client.execute("UPDATE project_media SET name='gostXXfoo.gif' WHERE project_id=$1 AND name='neutral_1.gif'", &[&id]).await.unwrap();
    client.execute("UPDATE project_media SET name='gost__.gif' WHERE project_id=$1 AND name='neutral_2.gif'", &[&id]).await.unwrap();
    client
        .batch_execute("DROP TABLE project_actions; UPDATE schema_version SET version=14;")
        .await
        .unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    let entry = metadata(&s, id, token).await;
    assert_eq!(entry["metadata"]["examples"].as_array().unwrap().len(), 160);
    assert_eq!(
        client
            .query_one(
                "SELECT count(*) FROM project_media WHERE project_id=$1",
                &[&id]
            )
            .await
            .unwrap()
            .get::<_, i64>(0),
        128
    );
    for name in ["gostXXfoo.gif", "gost__.gif"] {
        let example = entry["metadata"]["examples"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["name"] == name)
            .unwrap();
        assert_eq!(example["views"][0]["name"], "GIF");
    }
    let json = entry["metadata"].to_string();
    client
        .batch_execute("UPDATE schema_version SET version=15;")
        .await
        .unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    assert_eq!(metadata(&s, id, token).await["metadata"].to_string(), json);
    s.drop_schema().await;
}

#[tokio::test]
async fn export_waits_for_atomic_resource_metadata_write_before_capture() {
    let _serial = SERIAL.lock().await;
    let Some(s) = Stand::open("actions_capture").await else {
        return skipped("actions snapshot");
    };
    let (_, login) = s
        .post(
            "/api/register",
            json!({"login":"capture-owner","password":"пароль-пароль"}),
        )
        .await;
    let token = login["access_token"].as_str().unwrap();
    let (_, project) = s
        .post_as("/api/projects", token, json!({"name":"Capture"}))
        .await;
    let id = project["id"].as_str().unwrap();
    assert_eq!(
        s.put_as(
            &format!("/api/projects/{id}/files/model.takt"),
            token,
            json!({"text":"model A { start Idle {} }"})
        )
        .await
        .0,
        StatusCode::OK
    );
    let pool = takt_web_server::db::pool(&s.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    let writer = client.transaction().await.unwrap();
    writer
        .query_one("SELECT id FROM projects WHERE id=$1 FOR UPDATE", &[&id])
        .await
        .unwrap();
    writer.execute("INSERT INTO project_media(project_id,name,data,width,height,frames) VALUES($1,'new.gif',$2,2,2,2)",&[&id,&GIF]).await.unwrap();
    let actions = takt_web_server::actions::Metadata::parse(
        br#"{"version":1,"examples":[{"name":"New","views":[{"name":"View","file":"new.gif"}]}]}"#,
    )
    .unwrap();
    takt_web_server::actions_api::store(&*writer, id, &actions)
        .await
        .unwrap();
    let app = s.app.clone();
    let request = Request::builder()
        .uri(format!("/api/projects/{id}/archive"))
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let export = tokio::spawn(async move {
        let response = app.oneshot(request).await.unwrap();
        (
            response.status(),
            response
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
    });
    tokio::time::sleep(std::time::Duration::from_millis(75)).await;
    assert!(
        !export.is_finished(),
        "export must wait for the writer's project lock"
    );
    writer.commit().await.unwrap();
    let (status, bytes) = export.await.unwrap();
    assert_eq!(
        status,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&bytes)
    );
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    assert!(zip.by_name("actions/new.gif").is_ok());
    let (status, copy) = s.upload("/api/projects/import", token, &bytes).await;
    assert_eq!(status, StatusCode::CREATED, "{copy}");
    assert_eq!(
        metadata(&s, copy["id"].as_str().unwrap(), token).await["metadata"],
        serde_json::to_value(actions).unwrap()
    );
    s.drop_schema().await;
}
