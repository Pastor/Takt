mod common;
use axum::http::StatusCode;
use common::{Stand, skipped};
use serde_json::json;

#[tokio::test]
async fn palette_is_authenticated_validated_and_personal() {
    let Some(stand) = Stand::open("palette772").await else {
        return skipped("палитра пользователя");
    };
    let path = "/api/me/syntax-palette";
    assert_eq!(stand.get(path).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        stand
            .put_as(path, "bad", json!({"syntax_palette":"a"}))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let mut tokens = Vec::new();
    for login in ["palette_one", "palette_two"] {
        let (status, body) = stand
            .post(
                "/api/register",
                json!({"login":login,"password":"palette-test-password"}),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        tokens.push(body["access_token"].as_str().unwrap().to_string());
    }
    for token in &tokens {
        let (status, body) = stand.get_as(path, token).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body, json!({"syntax_palette":"c"}));
    }
    for value in [json!("d"), json!("C"), json!(null), json!(1), json!({})] {
        let (status, _) = stand
            .put_as(path, &tokens[0], json!({"syntax_palette":value}))
            .await;
        assert!(status.is_client_error());
    }
    assert!(
        stand
            .put_as(path, &tokens[0], json!({}))
            .await
            .0
            .is_client_error()
    );
    assert!(
        stand
            .put_as(
                path,
                &tokens[0],
                json!({"syntax_palette":"a","user_id":"other"})
            )
            .await
            .0
            .is_client_error()
    );
    for value in ["a", "b", "c", "a"] {
        let (status, body) = stand
            .put_as(path, &tokens[0], json!({"syntax_palette":value}))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            stand.get_as(path, &tokens[0]).await.1["syntax_palette"],
            value
        );
        assert_eq!(
            stand.get_as(path, &tokens[1]).await.1["syntax_palette"],
            "c"
        );
    }
    // Новая сессия читает account-значение, а не браузерный кеш.
    let (_, pair) = stand.post("/api/token", json!({"grant_type":"password","login":"palette_one","password":"palette-test-password"})).await;
    assert_eq!(
        stand
            .get_as(path, pair["access_token"].as_str().unwrap())
            .await
            .1["syntax_palette"],
        "a"
    );
    stand.drop_schema().await;
}

#[tokio::test]
async fn upgrade_keeps_existing_users_and_gives_them_c() {
    let Some(stand) = Stand::open("palette772_upgrade").await else {
        return skipped("миграция палитры");
    };
    let (_, body) = stand
        .post(
            "/api/register",
            json!({"login":"old_user","password":"palette-test-password"}),
        )
        .await;
    let token = body["access_token"].as_str().unwrap();
    let pool = takt_web_server::db::pool(&stand.scoped()).unwrap();
    let mut client = pool.get().await.unwrap();
    client
        .batch_execute(
            "ALTER TABLE users DROP COLUMN syntax_palette; UPDATE schema_version SET version = 11;",
        )
        .await
        .unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    takt_web_server::db::prepare(&mut client).await.unwrap();
    assert_eq!(
        stand.get_as("/api/me/syntax-palette", token).await.1["syntax_palette"],
        "c"
    );
    assert!(
        client
            .execute("UPDATE users SET syntax_palette = 'invalid'", &[])
            .await
            .is_err()
    );
    stand.drop_schema().await;
}
