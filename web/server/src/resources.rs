//! Static images: separate binary quota, project ACL and per-resource CAS.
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

pub const USER_BYTES: i64 = 256 * 1024 * 1024;
#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub size_bytes: i64,
    pub version: i64,
}
#[derive(Deserialize)]
pub struct Version {
    pub version: Option<i64>,
}
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/projects/{id}/resources", get(list))
        .route(
            "/projects/{id}/resources/{name}",
            get(read).put(write).delete(remove),
        )
}
fn entry(row: &tokio_postgres::Row) -> Entry {
    Entry {
        name: row.get(0),
        size_bytes: row.get(1),
        version: row.get(2),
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
    let rows=client.query("SELECT name,octet_length(data)::bigint,version FROM project_resources WHERE project_id=$1 ORDER BY name",&[&id]).await?;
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
    let mime = takt_project::images::mime(&name)?;
    let row = client
        .query_opt(
            "SELECT data FROM project_resources WHERE project_id=$1 AND name=$2",
            &[&id, &name],
        )
        .await?
        .ok_or(ApiError::NotFound)?;
    let data: Vec<u8> = row.get(0);
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'none'",
            ),
        ],
        data,
    )
        .into_response())
}
fn version(seen: Option<i64>, actual: i64) -> Result<(), ApiError> {
    if seen.unwrap_or(0) != actual {
        return Err(ApiError::Conflict {
            message: "Ресурс изменился: перечитайте список".into(),
            seen,
            actual,
        });
    }
    Ok(())
}
async fn write(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, name)): Path<(String, String)>,
    Query(request): Query<Version>,
    bytes: Bytes,
) -> Result<Json<Entry>, ApiError> {
    let user = current_user(&state, &headers).await?;
    let client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, Some(&user)).await?;
    projects::require_level(level, Level::Edit)?;
    drop(client);
    let permit = crate::media::decode_permit()?;
    let data = bytes.to_vec();
    let checked_name = name.clone();
    let data = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        takt_project::images::validate(&checked_name, &data)?;
        Ok::<_, ApiError>(data)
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
    let old=tx.query_opt("SELECT version,octet_length(data)::bigint FROM project_resources WHERE project_id=$1 AND name=$2",&[&id,&name]).await?;
    version(request.version, old.as_ref().map_or(0, |r| r.get(0)))?;
    let old_size: i64 = old.as_ref().map_or(0, |r| r.get(1));
    let counts=tx.query_one("SELECT count(*),coalesce(sum(octet_length(data)),0)::bigint FROM project_resources WHERE project_id=$1",&[&id]).await?;
    let count: i64 = counts.get(0);
    let total: i64 = counts.get(1);
    let size = data.len() as i64;
    if old.is_none() && count >= takt_project::images::FILE_COUNT as i64 {
        return Err(crate::limits::exceeded(
            "число ресурсов проекта",
            takt_project::images::FILE_COUNT,
            count + 1,
        ));
    }
    if total - old_size + size > takt_project::images::PROJECT_BYTES as i64 {
        return Err(crate::limits::exceeded(
            "объём ресурсов проекта",
            takt_project::images::PROJECT_BYTES,
            total - old_size + size,
        ));
    }
    check_owner(&tx, &owner, size - old_size).await?;
    let row=tx.query_one("INSERT INTO project_resources(project_id,name,data) VALUES($1,$2,$3) ON CONFLICT(project_id,name) DO UPDATE SET data=excluded.data,version=project_resources.version+1 RETURNING name,octet_length(data)::bigint,version",&[&id,&name,&data]).await?;
    tx.execute(
        "UPDATE projects SET updated_at=$2 WHERE id=$1",
        &[&id, &crate::db::now()],
    )
    .await?;
    tx.commit().await?;
    Ok(Json(entry(&row)))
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
    let old = tx
        .query_opt(
            "SELECT version FROM project_resources WHERE project_id=$1 AND name=$2",
            &[&id, &name],
        )
        .await?
        .ok_or(ApiError::NotFound)?;
    version(request.version, old.get(0))?;
    tx.execute(
        "DELETE FROM project_resources WHERE project_id=$1 AND name=$2",
        &[&id, &name],
    )
    .await?;
    tx.execute(
        "UPDATE projects SET updated_at=$2 WHERE id=$1",
        &[&id, &crate::db::now()],
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn check_owner(
    tx: &tokio_postgres::Transaction<'_>,
    owner: &str,
    extra: i64,
) -> Result<(), ApiError> {
    tx.query_one("SELECT id FROM users WHERE id=$1 FOR UPDATE", &[&owner])
        .await?;
    let used:i64=tx.query_one("SELECT coalesce(sum(octet_length(r.data)),0)::bigint FROM project_resources r JOIN projects p ON p.id=r.project_id WHERE p.owner_id=$1",&[&owner]).await?.get(0);
    if used + extra > USER_BYTES {
        return Err(crate::limits::exceeded(
            "объём ресурсов владельца",
            USER_BYTES,
            used + extra,
        ));
    }
    Ok(())
}
pub async fn stored(
    client: &impl tokio_postgres::GenericClient,
    id: &str,
) -> Result<Vec<(String, Vec<u8>)>, ApiError> {
    Ok(client
        .query(
            "SELECT name,data FROM project_resources WHERE project_id=$1 ORDER BY name",
            &[&id],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect())
}
pub async fn insert(
    tx: &tokio_postgres::Transaction<'_>,
    id: &str,
    owner: &str,
    files: &[(String, Vec<u8>)],
) -> Result<(), ApiError> {
    check_owner(tx, owner, files.iter().map(|(_, d)| d.len() as i64).sum()).await?;
    for (name, data) in files {
        tx.execute(
            "INSERT INTO project_resources(project_id,name,data) VALUES($1,$2,$3)",
            &[&id, &name, &data],
        )
        .await?;
    }
    Ok(())
}
