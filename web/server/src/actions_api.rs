//! Версионированные метаданные примеров, с теми же правами, что у проекта.
use crate::{
    access::Level,
    actions::{Example, Metadata, View},
    error::ApiError,
    media::Version,
    projects,
    routes::{AppState, current_user, optional_user},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::get,
};
use serde::Serialize;
use std::sync::Arc;
use tokio_postgres::GenericClient;

#[derive(Serialize)]
pub struct Entry {
    pub metadata: Metadata,
    pub version: i64,
}
pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/projects/{id}/actions", get(read).put(write))
}
pub async fn stored(client: &impl GenericClient, id: &str) -> Result<Entry, ApiError> {
    let row = client
        .query_opt(
            "SELECT metadata,version FROM project_actions WHERE project_id=$1",
            &[&id],
        )
        .await?;
    match row {
        Some(row) => Ok(Entry {
            metadata: Metadata::parse(row.get::<_, String>(0).as_bytes())?,
            version: row.get(1),
        }),
        None => Ok(Entry {
            metadata: Metadata::default(),
            version: 0,
        }),
    }
}
pub async fn store(
    client: &impl GenericClient,
    id: &str,
    metadata: &Metadata,
) -> Result<i64, ApiError> {
    metadata.validate()?;
    let json = metadata.json()?;
    Ok(client.query_one("INSERT INTO project_actions(project_id,metadata) VALUES($1,$2) ON CONFLICT(project_id) DO UPDATE SET metadata=excluded.metadata,version=project_actions.version+1 RETURNING version", &[&id,&json]).await?.get(0))
}
async fn read(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Entry>, ApiError> {
    let user = optional_user(&state, &headers).await?;
    let client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, user.as_ref()).await?;
    projects::require_level(level, Level::View)?;
    Ok(Json(stored(&**client, &id).await?))
}
async fn write(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(request): Query<Version>,
    bytes: Bytes,
) -> Result<Json<Entry>, ApiError> {
    let user = current_user(&state, &headers).await?;
    let metadata = Metadata::parse(&bytes)?;
    let mut client = state.pool.get().await?;
    let tx = client.transaction().await?;
    let (_, level) = projects::locked(&tx, &state.store, &id, &user).await?;
    projects::require_level(level, Level::Edit)?;
    let actual = stored(&*tx, &id).await?.version;
    if request.version.unwrap_or(0) != actual {
        return Err(ApiError::Conflict {
            message: "описание примеров изменилось: перечитайте его".into(),
            seen: request.version,
            actual,
        });
    }
    let gifs: Vec<String> = tx.query("SELECT name FROM project_media WHERE project_id=$1 UNION SELECT name FROM project_files WHERE project_id=$1 AND kind='gif'", &[&id]).await?.iter().map(|r| r.get(0)).collect();
    let scenarios: Vec<String> = tx
        .query(
            "SELECT name FROM project_files WHERE project_id=$1 AND kind='scenario'",
            &[&id],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    metadata.references(
        gifs.iter().map(String::as_str),
        scenarios.iter().map(String::as_str),
    )?;
    let version = store(&*tx, &id, &metadata).await?;
    tx.execute(
        "UPDATE projects SET updated_at=$2 WHERE id=$1",
        &[&id, &crate::db::now()],
    )
    .await?;
    tx.commit().await?;
    Ok(Json(Entry { metadata, version }))
}
/// Новое вложение получает явную запись. Последующий manifest вправе задать другие подписи.
pub async fn add_gif(client: &impl GenericClient, id: &str, file: &str) -> Result<(), ApiError> {
    let mut entry = stored(client, id).await?;
    if !entry
        .metadata
        .examples
        .iter()
        .flat_map(|e| &e.views)
        .any(|v| v.file == file)
    {
        let mut name = file.trim_end_matches(".gif").to_owned();
        while entry.metadata.examples.iter().any(|e| e.name == name) {
            name.push('_');
        }
        entry.metadata.examples.push(Example {
            name,
            scenario: None,
            views: vec![View {
                name: "GIF".into(),
                file: file.into(),
            }],
        });
        entry.metadata.validate()?;
        store(client, id, &entry.metadata).await?;
    }
    Ok(())
}
pub async fn remove_gif(client: &impl GenericClient, id: &str, file: &str) -> Result<(), ApiError> {
    let mut entry = stored(client, id).await?;
    if entry.version == 0 {
        return Ok(());
    }
    for example in &mut entry.metadata.examples {
        example.views.retain(|v| v.file != file);
    }
    store(client, id, &entry.metadata).await?;
    Ok(())
}
/// Ссылка необязательна: удаление сценария не удаляет ни пример, ни его GIF.
pub async fn scenario_changed(
    client: &impl GenericClient,
    id: &str,
    from: &str,
    to: Option<&str>,
) -> Result<(), ApiError> {
    let mut entry = stored(client, id).await?;
    let mut changed = false;
    for example in &mut entry.metadata.examples {
        if example.scenario.as_deref() == Some(from) {
            example.scenario = to.map(str::to_owned);
            changed = true;
        }
    }
    if changed {
        store(client, id, &entry.metadata).await?;
    }
    Ok(())
}

/// Переименование файлового GIF сохраняет подпись представления.
pub async fn rename_gif(
    client: &impl GenericClient,
    id: &str,
    from: &str,
    to: &str,
) -> Result<(), ApiError> {
    let mut entry = stored(client, id).await?;
    let mut changed = false;
    for example in &mut entry.metadata.examples {
        for view in &mut example.views {
            if view.file == from {
                view.file = to.into();
                changed = true;
            }
        }
    }
    if changed {
        store(client, id, &entry.metadata).await?;
    }
    Ok(())
}

/// Оба прежних хранилища экспортируются в один namespace actions/.
pub async fn check_gif_collision(
    client: &impl GenericClient,
    id: &str,
    name: &str,
    binary: bool,
) -> Result<(), ApiError> {
    let query = if binary {
        "SELECT 1 FROM project_files WHERE project_id=$1 AND name=$2"
    } else {
        "SELECT 1 FROM project_media WHERE project_id=$1 AND name=$2"
    };
    if client.query_opt(query, &[&id, &name]).await?.is_some() {
        return Err(ApiError::BadRequest(
            "GIF с таким именем уже есть в другом хранилище проекта".into(),
        ));
    }
    Ok(())
}
