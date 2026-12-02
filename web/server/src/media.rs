//! Бинарные GIF-вложения проекта. Отдельная квота и версия вложения:
//! загрузка изображения не делает редактор исходников устаревшим.
use crate::{
    access::Level,
    error::ApiError,
    projects,
    routes::{AppState, current_user, optional_user},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
#[path = "media_validate.rs"]
pub mod validate;

static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
static ARCHIVES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

pub(crate) fn archive_permit() -> Result<tokio::sync::SemaphorePermit<'static>, ApiError> {
    ARCHIVES
        .try_acquire()
        .map_err(|_| ApiError::TooManyRequests { after_secs: 1 })
}

pub(crate) fn decode_permit() -> Result<tokio::sync::SemaphorePermit<'static>, ApiError> {
    DECODERS
        .try_acquire()
        .map_err(|_| ApiError::TooManyRequests { after_secs: 1 })
}

#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub size_bytes: i64,
    pub width: i32,
    pub height: i32,
    pub frames: i32,
    pub version: i64,
}
#[derive(Deserialize)]
pub struct Version {
    pub version: Option<i64>,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/projects/{id}/media", get(list))
        .route(
            "/projects/{id}/media/{name}",
            get(read).put(write).delete(remove),
        )
}

fn entry(row: &tokio_postgres::Row) -> Entry {
    Entry {
        name: row.get("name"),
        size_bytes: row.get("size_bytes"),
        width: row.get("width"),
        height: row.get("height"),
        frames: row.get("frames"),
        version: row.get("version"),
    }
}

async fn list(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Vec<Entry>>, ApiError> {
    let viewer = optional_user(&state, &headers).await?;
    let client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, viewer.as_ref()).await?;
    projects::require_level(level, Level::View)?;
    let rows = client.query("SELECT name, octet_length(data)::bigint AS size_bytes, width, height, frames, version FROM project_media WHERE project_id=$1 ORDER BY name", &[&id]).await?;
    Ok(Json(rows.iter().map(entry).collect()))
}

async fn read(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, name)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let viewer = optional_user(&state, &headers).await?;
    let client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, viewer.as_ref()).await?;
    projects::require_level(level, Level::View)?;
    validate::name(&name)?;
    let row = client
        .query_opt(
            "SELECT data FROM project_media WHERE project_id=$1 AND name=$2",
            &[&id, &name],
        )
        .await?
        .ok_or(ApiError::NotFound)?;
    let data: Vec<u8> = row.get(0);
    Ok((
        [
            (header::CONTENT_TYPE, "image/gif"),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        data,
    )
        .into_response())
}

async fn write(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, name)): Path<(String, String)>,
    Query(request): Query<Version>,
    bytes: Bytes,
) -> Result<Json<Entry>, ApiError> {
    let user = current_user(&state, &headers).await?;
    validate::name(&name)?;
    // Права проверяются до тяжёлого декодирования и ещё раз под замком.
    let client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, Some(&user)).await?;
    projects::require_level(level, Level::Edit)?;
    drop(client);
    let permit = decode_permit()?;
    let data = bytes.to_vec();
    let (data, (width, height, frames)) = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let info = validate::image(&data)?;
        Ok::<_, ApiError>((data, info))
    })
    .await
    .map_err(|e| ApiError::Internal(e.into()))??;
    let mut client = state.pool.get().await?;
    let tx = client.transaction().await?;
    let (_, level) = projects::locked(&tx, &state.store, &id, &user).await?;
    projects::require_level(level, Level::Edit)?;
    let owner: String = tx
        .query_one("SELECT owner_id FROM projects WHERE id=$1", &[&id])
        .await?
        .get(0);
    tx.query_one("SELECT id FROM users WHERE id=$1 FOR UPDATE", &[&owner])
        .await?;
    crate::actions_api::check_gif_collision(&*tx, &id, &name, true).await?;
    let old = tx.query_opt("SELECT version, octet_length(data)::bigint FROM project_media WHERE project_id=$1 AND name=$2", &[&id,&name]).await?;
    let actual = old.as_ref().map_or(0, |r| r.get::<_, i64>(0));
    check_version(request.version, actual)?;
    let old_size = old.as_ref().map_or(0, |r| r.get::<_, i64>(1));
    let counts = tx.query_one("SELECT count(*), coalesce(sum(octet_length(data)),0)::bigint FROM project_media WHERE project_id=$1", &[&id]).await?;
    let count: i64 = counts.get(0);
    let total: i64 = counts.get(1);
    let size = data.len() as i64;
    if old.is_none() && count >= validate::FILE_COUNT {
        return Err(crate::limits::exceeded(
            "число GIF проекта",
            validate::FILE_COUNT,
            count + 1,
        ));
    }
    if total - old_size + size > validate::PROJECT_BYTES {
        return Err(crate::limits::exceeded(
            "объём GIF проекта",
            validate::PROJECT_BYTES,
            total - old_size + size,
        ));
    }
    let owned: i64 = tx.query_one("SELECT coalesce(sum(octet_length(m.data)),0)::bigint FROM project_media m JOIN projects p ON p.id=m.project_id WHERE p.owner_id=$1", &[&owner]).await?.get(0);
    if owned - old_size + size > validate::USER_BYTES {
        return Err(crate::limits::exceeded(
            "объём GIF владельца",
            validate::USER_BYTES,
            owned - old_size + size,
        ));
    }
    let row = tx.query_one("INSERT INTO project_media(project_id,name,data,width,height,frames) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id,name) DO UPDATE SET data=excluded.data,width=excluded.width,height=excluded.height,frames=excluded.frames,version=project_media.version+1 RETURNING name,octet_length(data)::bigint AS size_bytes,width,height,frames,version", &[&id,&name,&data,&width,&height,&frames]).await?;
    tx.execute(
        "UPDATE projects SET updated_at=$2 WHERE id=$1",
        &[&id, &crate::db::now()],
    )
    .await?;
    if old.is_none() {
        crate::actions_api::add_gif(&*tx, &id, &name).await?;
    }
    tx.commit().await?;
    Ok(Json(entry(&row)))
}

fn check_version(seen: Option<i64>, actual: i64) -> Result<(), ApiError> {
    if seen.unwrap_or(0) != actual {
        return Err(ApiError::Conflict {
            message: "GIF изменился: перечитайте список".into(),
            seen,
            actual,
        });
    }
    Ok(())
}

async fn remove(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, name)): Path<(String, String)>,
    Query(request): Query<Version>,
) -> Result<StatusCode, ApiError> {
    let user = current_user(&state, &headers).await?;
    let mut client = state.pool.get().await?;
    let tx = client.transaction().await?;
    let (_, level) = projects::locked(&tx, &state.store, &id, &user).await?;
    projects::require_level(level, Level::Edit)?;
    let row = tx
        .query_opt(
            "SELECT version FROM project_media WHERE project_id=$1 AND name=$2",
            &[&id, &name],
        )
        .await?
        .ok_or(ApiError::NotFound)?;
    check_version(request.version, row.get(0))?;
    tx.execute(
        "DELETE FROM project_media WHERE project_id=$1 AND name=$2",
        &[&id, &name],
    )
    .await?;
    tx.execute(
        "UPDATE projects SET updated_at=$2 WHERE id=$1",
        &[&id, &crate::db::now()],
    )
    .await?;
    crate::actions_api::remove_gif(&*tx, &id, &name).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
