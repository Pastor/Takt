//! Персональная палитра текущего пользователя; чужой id API не принимает.
use crate::{
    error::ApiError,
    routes::{AppState, current_user},
};
use axum::{Json, Router, extract::State, http::HeaderMap, routing::get};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Palette {
    syntax_palette: String,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/me/syntax-palette", get(read).put(write))
}

async fn read(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Palette>, ApiError> {
    let user = current_user(&state, &headers).await?;
    let client = state.pool.get().await?;
    let row = client
        .query_one(
            "SELECT syntax_palette FROM users WHERE id = $1",
            &[&user.id],
        )
        .await?;
    Ok(Json(Palette {
        syntax_palette: row.get(0),
    }))
}

async fn write(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Result<Json<Palette>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<Palette>, ApiError> {
    let user = current_user(&state, &headers).await?;
    let Json(palette) =
        body.map_err(|_| ApiError::BadRequest("ожидается syntax_palette: a, b или c".into()))?;
    if !matches!(palette.syntax_palette.as_str(), "a" | "b" | "c") {
        return Err(ApiError::BadRequest(
            "палитра должна быть a, b или c".into(),
        ));
    }
    let client = state.pool.get().await?;
    client
        .execute(
            "UPDATE users SET syntax_palette = $1 WHERE id = $2",
            &[&palette.syntax_palette, &user.id],
        )
        .await?;
    Ok(Json(palette))
}
