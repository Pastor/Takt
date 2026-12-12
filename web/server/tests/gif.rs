//! Binary GIF resource regression; uses only an isolated local test schema.
mod common;
use axum::http::StatusCode;
use base64::Engine as _;
use common::{Stand, skipped};

#[tokio::test]
async fn gif_file_round_trip_permissions_sizes_archive_and_retention() {
    let _scenario = common::archive_scenario().await;
    let Some(stand) = Stand::open_with("gif_resource", |c| c.user_bytes = 256 * 1024 * 1024).await
    else {
        return skipped("GIF resources");
    };
    let (status, user) = stand
        .post(
            "/api/register",
            serde_json::json!({"login":"gif_owner","password":"gif-test-password"}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = user["access_token"].as_str().unwrap();
    let (_, project) = stand
        .post_as(
            "/api/projects",
            token,
            serde_json::json!({"name":"GifExample"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    let path = format!("/api/projects/{id}/files/movie.gif");
    // Bigger than the former 1 MiB JSON body cap, without changing text budgets.
    let small = include_bytes!("../../tests/data/gif/disposal.gif");
    let mut bytes = small[..small.len() - 1].to_vec();
    // Valid GIF comment extension blocks; decoded pixels remain unchanged.
    for _ in 0..5000 {
        bytes.extend_from_slice(&[0x21, 0xfe, 255]);
        bytes.extend_from_slice(&[65; 255]);
        bytes.push(0);
    }
    bytes.push(0x3b);
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let body = serde_json::json!({"text":encoded,"encoding":"base64"});
    assert_eq!(
        stand.put_as(&path, "invalid", body.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        stand
            .put_as(&path, token, serde_json::json!({"text":encoded}))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let (status, written) = stand.put_as(&path, token, body).await;
    assert_eq!(status, StatusCode::OK, "{written}");
    assert_eq!(written["size_bytes"], bytes.len());
    assert_eq!(stand.get(&path).await.0, StatusCode::NOT_FOUND);
    let (_, read) = stand.get_as(&path, token).await;
    assert_eq!(read["encoding"], "base64");
    assert_eq!(read["text"], encoded);
    assert_eq!(read["size_bytes"], bytes.len());
    let revision = read["revision"].as_i64().unwrap();
    let (status, _) = stand
        .put_as(
            &path,
            token,
            serde_json::json!({"text":"garbage","encoding":"base64","revision":revision}),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let text_path = format!("/api/projects/{id}/files/model.takt");
    assert_eq!(
        stand
            .put_as(
                &text_path,
                token,
                serde_json::json!({"text":"x".repeat(65537)})
            )
            .await
            .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let (status, archive) = stand
        .bytes(&format!("/api/projects/{id}/archive"), Some(token))
        .await;
    assert_eq!(status, StatusCode::OK);
    let parsed = takt_web_server::archive::unpack(&archive).unwrap();
    assert_eq!(parsed.sources[0].text, encoded);
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&archive)).unwrap();
    let mut actual = Vec::new();
    std::io::Read::read_to_end(&mut zip.by_name("actions/movie.gif").unwrap(), &mut actual)
        .unwrap();
    assert_eq!(actual, bytes);
    let (status, imported) = stand.upload("/api/projects/import", token, &archive).await;
    assert_eq!(status, StatusCode::CREATED, "{imported}");
    let copy = imported["id"].as_str().unwrap();
    assert_eq!(
        stand
            .get_as(&format!("/api/projects/{copy}/files/movie.gif"), token)
            .await
            .1["text"],
        encoded
    );
    // Retention stores binary files as binary entries, and unfolds them losslessly.
    let owner_dir = stand
        .store
        .owners()
        .unwrap()
        .into_iter()
        .find(|held| stand.store.root().join(&held.name).join(id).is_dir())
        .unwrap()
        .name;
    assert_eq!(
        std::fs::read(
            stand
                .store
                .root()
                .join(&owner_dir)
                .join(id)
                .join("movie.gif")
        )
        .unwrap(),
        bytes
    );
    stand
        .store
        .pack(&owner_dir, id, &["movie.gif".into()])
        .unwrap();
    stand.store.unpack(&owner_dir, id).unwrap();
    assert_eq!(
        stand.store.read(&owner_dir, id, "movie.gif").unwrap(),
        encoded
    );
    stand.drop_schema().await;
}

#[tokio::test]
async fn gif_upgrade_from_12_is_idempotent() {
    let Some(stand) = Stand::open("gif_upgrade").await else {
        return skipped("GIF migration");
    };
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    client.batch_execute("ALTER TABLE project_files DROP CONSTRAINT project_files_kind_check;
      ALTER TABLE project_files ADD CONSTRAINT project_files_kind_check CHECK (kind IN ('takt','scenario','markdown','layout','address_map'));
      UPDATE schema_version SET version=12;").await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    let version: i64 = client
        .query_one("SELECT version FROM schema_version", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(version, takt_web_server::db::SCHEMA_VERSION);
    let check:String=client.query_one("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='project_files'::regclass AND conname='project_files_kind_check'",&[]).await.unwrap().get(0);
    assert!(check.contains("gif"));
    stand.drop_schema().await;
}

#[tokio::test]
async fn full_source_project_accepts_resources_and_enforces_each_count() {
    let _scenario = common::archive_scenario().await;
    let Some(stand) = Stand::open("gif_independent_counts").await else {
        return skipped("GIF independent counts");
    };
    let (status, user) = stand
        .post(
            "/api/register",
            serde_json::json!({"login":"gif_count_owner","password":"gif-test-password"}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = user["access_token"].as_str().unwrap();
    let (_, project) = stand
        .post_as(
            "/api/projects",
            token,
            serde_json::json!({"name":"FullSourceProject"}),
        )
        .await;
    let id = project["id"].as_str().unwrap();
    for index in 0..takt_web_server::limits::FILES_PER_PROJECT {
        let path = format!("/api/projects/{id}/files/note{index}.md");
        let (status, body) = stand
            .put_as(&path, token, serde_json::json!({"text":"note"}))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    assert_eq!(
        stand
            .put_as(
                &format!("/api/projects/{id}/files/extra.md"),
                token,
                serde_json::json!({"text":"note"})
            )
            .await
            .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    // Общий предел включает GIF: освобождаем их долю, сохраняя заполненный проект.
    for index in 0..takt_web_server::limits::GIF_FILES_PER_PROJECT {
        let (status, body) = stand
            .delete_as(&format!("/api/projects/{id}/files/note{index}.md"), token)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let bytes = include_bytes!("../../tests/data/gif/disposal.gif");
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    let path = format!("/api/projects/{id}/files/movie0.gif");
    let (status, body) = stand
        .put_as(
            &path,
            token,
            serde_json::json!({"text":encoded,"encoding":"base64"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for index in 1..takt_web_server::limits::GIF_FILES_PER_PROJECT {
        let path = format!("/api/projects/{id}/files/movie{index}.gif");
        let (status, body) = stand
            .put_as(
                &path,
                token,
                serde_json::json!({"text":encoded,"encoding":"base64"}),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (status, archive) = stand
        .bytes(&format!("/api/projects/{id}/archive"), Some(token))
        .await;
    assert_eq!(status, StatusCode::OK);
    let parsed = takt_web_server::archive::unpack(&archive).unwrap();
    assert_eq!(
        parsed.sources.len(),
        takt_web_server::limits::FILES_PER_PROJECT as usize
    );
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&archive)).unwrap();
    let mut actual = Vec::new();
    std::io::Read::read_to_end(&mut zip.by_name("actions/movie0.gif").unwrap(), &mut actual)
        .unwrap();
    assert_eq!(actual, bytes);
    let (status, imported) = stand.upload("/api/projects/import", token, &archive).await;
    assert_eq!(status, StatusCode::CREATED, "{imported}");
    let copy = imported["id"].as_str().unwrap();
    assert_eq!(
        stand
            .get_as(&format!("/api/projects/{copy}/files/movie0.gif"), token)
            .await
            .1["text"],
        encoded
    );
    // Слот свободен: следующий отказ проверяет отдельный предел GIF.
    let text_index = takt_web_server::limits::GIF_FILES_PER_PROJECT;
    let (status, body) = stand
        .delete_as(
            &format!("/api/projects/{id}/files/note{text_index}.md"),
            token,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = stand
        .put_as(
            &format!("/api/projects/{id}/files/extra.gif"),
            token,
            serde_json::json!({"text":encoded,"encoding":"base64"}),
        )
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    assert_eq!(body["error"], "limit_exceeded");
    assert_eq!(
        body["message"],
        format!(
            "число ресурсов в проекте: предел {}, получено {}",
            takt_web_server::limits::GIF_FILES_PER_PROJECT,
            takt_web_server::limits::GIF_FILES_PER_PROJECT + 1
        )
    );
    let (_, read) = stand.get_as(&path, token).await;
    assert_eq!(
        stand
            .put_as(
                &path,
                token,
                serde_json::json!({"text":encoded,"encoding":"base64","revision":read["revision"]})
            )
            .await
            .0,
        StatusCode::OK
    );
    stand.drop_schema().await;
}
