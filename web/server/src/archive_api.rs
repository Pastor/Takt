//! Ручки архива: выгрузка и загрузка проекта.
//!
//! # Где собирается архив
//!
//! **На сервере** - Вывод целей в архиве получен
//! исполнением **того же байт-кода**, что и в браузере ([`crate::module`]), и
//! версия модуля берётся у проекта. Отсюда следствие, ради
//! которого решение и принималось: ссылка "скачать" работает **без открытой
//! страницы**.
//!
//! # Что кладётся
//!
//! Исходники - всегда. Вывод - **выбранной цели**: одна модель под восемь целей даёт до
//! полутора мегабайт текста, и снимок "всего" стоил бы дороже самого проекта. Отказ
//! цели - нормальный ответ, и он тоже попадает в архив, словами.
//!
//! # Кому можно
//!
//! Выгрузка - с уровня `view`: текст уже виден тому, кто читает проект, и
//! запрет скачать его неисполним. Загрузка - любому, кто вошёл: она заводит
//! **свой** проект и считается против его пределов.

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::Arc;

use crate::access::Level;
use crate::archive::{self, Export, SourceFile};
use crate::db;
use crate::error::ApiError;
use crate::limits;
use crate::projects::{self, ProjectJson};
use crate::quota;
use crate::routes::{AppState, current_user, optional_user};
use crate::showcase;

/// Запрос выгрузки.
#[derive(Debug, Deserialize)]
pub struct ExportQuery {
    /// Цель генерации; пусто - архив только с исходниками.
    #[serde(default)]
    pub target: Option<String>,
    /// Ключи сборки, как у `taktc compile`; пусто - ключи проекта.
    ///
    /// Умолчание - не пустая строка: проект несёт выбор автора, и архив, собранный без
    /// его ключей, показывал бы вывод, которого автор не видел.
    #[serde(default)]
    pub args: Option<String>,
    /// Какой файл компилировать; пусто - активный.
    #[serde(default)]
    pub file: Option<String>,
}

/// Маршруты архива.
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/projects/{id}/archive", get(export))
        .route(
            "/projects/import",
            post(import).layer(axum::extract::DefaultBodyLimit::max(321 * 1024 * 1024)),
        )
}

/// Выгружает проект архивом.
async fn export(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(request): Query<ExportQuery>,
) -> Result<Response, ApiError> {
    let viewer = optional_user(&state, &headers).await?;
    let mut client = state.pool.get().await?;
    let (_, level) = projects::resolve(&client, &state.store, &id, viewer.as_ref()).await?;
    // Выгрузка - с уровня чтения: текст уже виден тому, кто читает проект.
    projects::require_level(level, Level::View)?;

    let permit = crate::media::archive_permit()?;

    // Чтение FS и двух связанных таблиц завершается до освобождения writer-lock.
    let snapshot = client.transaction().await?;
    let row = snapshot
        .query_opt(
            &format!("{} FOR UPDATE OF p", projects::SELECT_PROJECT),
            &[&id],
        )
        .await?
        .ok_or(ApiError::NotFound)?;
    let project = projects::project_of(&row);
    let owner: String = row.get("owner_id");
    let granted = if let Some(user) = viewer.as_ref() {
        snapshot
            .query_opt(
                "SELECT level FROM project_grants WHERE project_id=$1 AND user_id=$2",
                &[&id, &user.id],
            )
            .await?
            .map(|row| row.get::<_, String>(0))
    } else {
        None
    };
    let level = crate::access::effective(
        viewer.as_ref().is_some_and(|user| user.id == owner),
        &project.visibility,
        granted.as_deref().and_then(Level::grantable),
    );
    projects::require_level(level, Level::View)?;
    crate::retention::touch(
        &*snapshot,
        &state.store,
        &id,
        &owner,
        row.get("archived_at"),
        row.get("touched_at"),
    )
    .await
    .map_err(ApiError::Internal)?;
    let rows = snapshot
        .query(
            "SELECT f.name, f.kind, p.owner_id FROM project_files f
             JOIN projects p ON p.id = f.project_id
             WHERE f.project_id = $1 ORDER BY f.name",
            &[&id],
        )
        .await?;
    // Тексты живут на диске: база ведёт состав.
    let mut sources: Vec<SourceFile> = Vec::new();
    for row in &rows {
        let name: String = row.get(0);
        let owner: String = row.get(2);
        let text = state
            .store
            .read(&owner, &id, &name)
            .map_err(ApiError::Internal)?;
        sources.push(SourceFile {
            name,
            kind: row.get(1),
            text,
        });
    }

    let attachments = crate::media_archive::stored(&*snapshot, &id).await?;
    let actions = crate::actions_api::stored(&*snapshot, &id).await?.metadata;
    let resources = crate::resources::stored(&*snapshot, &id).await?;
    snapshot.commit().await?;
    drop(client);

    let (generated, refusal, target) = match request.target.as_deref().filter(|t| !t.is_empty()) {
        None => (Vec::new(), None, None),
        Some(target) => {
            let chosen = request
                .file
                .clone()
                .or_else(|| project.main_file.clone())
                .or_else(|| {
                    sources
                        .iter()
                        .find(|file| file.kind == "takt")
                        .map(|file| file.name.clone())
                });
            let Some(chosen) = chosen else {
                return Err(ApiError::BadRequest(
                    "в проекте нет файла модели: компилировать нечего".to_string(),
                ));
            };
            let Some(source) = sources.iter().find(|file| file.name == chosen) else {
                return Err(ApiError::BadRequest(format!(
                    "файла '{chosen}' в проекте нет"
                )));
            };
            // Имя файла - часть вывода: имя корневой модели берётся из него. Оно
            // передаётся модулю позиционным аргументом, ровно как в командной строке.
            let chosen_args = request
                .args
                .clone()
                .unwrap_or_else(|| project.build_args.clone());
            let args = format!("{chosen_args} {chosen}");
            let modules = state.modules.as_ref().ok_or_else(|| {
                ApiError::BadRequest(
                    "сборка с генерацией недоступна: модуля нет в статике".to_string(),
                )
            })?;
            match modules.compile(&project.takt_lang, target, args.trim(), &source.text) {
                Ok(files) => (files, None, Some(target.to_string())),
                // Отказ цели - нормальный ответ, а не ошибка сервиса: он записывается в
                // архив словами. Молча пропущенный вывод неотличим от "цель ничего не
                // печатает".
                Err(error) => (
                    Vec::new(),
                    Some(error.to_string()),
                    Some(target.to_string()),
                ),
            }
        }
    };

    let manifest = archive::manifest_of(&project, &sources, target);
    let export = Export {
        actions: None,
        action_files: Vec::new(),
        resources,
        manifest,
        sources,
        generated,
        refusal,
    };

    let bytes = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let bytes = archive::pack(&export).map_err(ApiError::Internal)?;
        crate::media_archive::append(bytes, &attachments, &actions)
    })
    .await
    .map_err(|e| ApiError::Internal(e.into()))??;
    let name = archive::file_name(&project.name);
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/zip"),
            ),
            (
                header::CONTENT_DISPOSITION,
                HeaderValue::from_str(&format!("attachment; filename=\"{name}\""))
                    .unwrap_or(HeaderValue::from_static("attachment")),
            ),
        ],
        bytes,
    )
        .into_response())
}

/// Загружает проект из архива.
///
/// Заводится **новый** проект: загрузка поверх существующего означала бы молчаливую
/// перезапись чужой (или своей вчерашней) работы - того самого, от чего бережёт
/// ревизия.
async fn import(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let user = current_user(&state, &headers).await?;
    let permit = crate::media::decode_permit()?;
    let (parsed, attachments) = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let parsed = archive::unpack(&body)?;
        let source_gifs: Vec<_> = parsed
            .sources
            .iter()
            .filter(|f| f.kind == "gif")
            .map(|f| f.name.clone())
            .collect();
        let declared_gifs: Vec<_> = parsed
            .manifest
            .files
            .iter()
            .filter(|f| f.kind == "gif")
            .map(|f| f.name.clone())
            .collect();
        let attachments = crate::media_archive::unpack(&body, &source_gifs, &declared_gifs)?;
        Ok::<_, ApiError>((parsed, attachments))
    })
    .await
    .map_err(|e| ApiError::Internal(e.into()))??;

    let scenarios: Vec<String> = parsed
        .sources
        .iter()
        .filter(|f| f.kind == "scenario")
        .map(|f| f.name.clone())
        .collect();
    let actions = attachments.metadata.unwrap_or_else(|| {
        crate::actions::Metadata::legacy(
            attachments.files.iter().map(|f| f.name.as_str()).chain(
                parsed
                    .sources
                    .iter()
                    .filter(|f| f.kind == "gif")
                    .map(|f| f.name.as_str()),
            ),
            &scenarios,
        )
    });
    actions.references(
        attachments.files.iter().map(|f| f.name.as_str()).chain(
            parsed
                .sources
                .iter()
                .filter(|f| f.kind == "gif")
                .map(|f| f.name.as_str()),
        ),
        scenarios.iter().map(String::as_str),
    )?;
    let attachments = attachments.files;

    let mut client = state.pool.get().await?;
    // Вся загрузка - Одна транзакция: предел числа проектов, вставка и файлы обязаны
    // видеть одно состояние, иначе предел обходится двумя загрузками сразу.
    let transaction = client.transaction().await?;
    let count: i64 = transaction
        .query_one(
            "SELECT count(*) FROM projects WHERE owner_id = $1",
            &[&user.id],
        )
        .await?
        .get(0);
    if count >= limits::PROJECTS_PER_USER {
        return Err(limits::exceeded(
            "число проектов у владельца",
            limits::PROJECTS_PER_USER,
            count + 1,
        ));
    }

    // Версия модуля берётся из архива, но проверяется: она попадёт в путь при сборке
    // архива и в выбор модуля страницей.
    let takt_lang = if crate::module::is_version(&parsed.manifest.takt_lang) {
        parsed.manifest.takt_lang.clone()
    } else {
        state.module_version.clone()
    };
    // Цель и ключи автора проверяются, когда есть чем: архив - чужой вход, и негодная
    // пара показала бы читателю сборку, которой нет. Не прошла проверку либо проверить
    // нечем - берутся умолчания: терять проект из-за строки ключей несоразмерно. Тот же
    // приём, что у версии модуля строкой выше.
    let (build_target, build_args) = match build_pair(&state, &takt_lang, &parsed.manifest) {
        Some(pair) => pair,
        None => (DEFAULT_TARGET.to_string(), String::new()),
    };
    // Активный файл обязан существовать среди загруженных: иначе страница откроет
    // проект, показывая пустоту.
    let main_file = parsed
        .manifest
        .main_file
        .filter(|name| parsed.sources.iter().any(|file| &file.name == name));
    // Активный сценарий (09n) судится тем же правилом и дополнительно по виду: назови
    // архив сценарием пояснение - прогон пошёл бы по тексту.
    let main_scenario = parsed.manifest.main_scenario.filter(|name| {
        parsed
            .sources
            .iter()
            .any(|file| &file.name == name && file.kind == limits::Kind::Scenario.as_str())
    });
    // Задержки прогона - тоже только у сценариев архива и только в пределе: архив
    // правят руками, а негодная задержка не стоит отказа всей загрузки.
    let run_delays: BTreeMap<String, f64> = parsed
        .manifest
        .run_delays
        .iter()
        .filter(|(name, _)| {
            parsed
                .sources
                .iter()
                .any(|file| &file.name == *name && file.kind == limits::Kind::Scenario.as_str())
        })
        .map(|(name, seconds)| (name.clone(), *seconds))
        .collect();
    let run_delays = limits::check_run_delays(&run_delays).unwrap_or_default();
    let run_delays =
        serde_json::to_string(&run_delays).map_err(|error| ApiError::Internal(error.into()))?;
    // Частоты прогона - по тому же правилу, что задержки: только у сценариев архива
    // и только в пределе.
    let run_frequencies: BTreeMap<String, f64> = parsed
        .manifest
        .run_frequencies
        .iter()
        .filter(|(name, _)| {
            parsed
                .sources
                .iter()
                .any(|file| &file.name == *name && file.kind == limits::Kind::Scenario.as_str())
        })
        .map(|(name, hz)| (name.clone(), *hz as f64))
        .collect();
    let run_frequencies = limits::check_run_frequencies(&run_frequencies).unwrap_or_default();
    let run_frequencies = serde_json::to_string(&run_frequencies)
        .map_err(|error| ApiError::Internal(error.into()))?;
    // Набор наблюдения - только у моделей архива и только в пределе, по тому же
    // правилу, что задержки: негодный набор не стоит отказа всей загрузки.
    let run_watch: BTreeMap<String, Vec<String>> = parsed
        .manifest
        .run_watch
        .iter()
        .filter(|(name, _)| {
            parsed
                .sources
                .iter()
                .any(|file| &file.name == *name && file.kind == limits::Kind::Takt.as_str())
        })
        .map(|(name, ports)| (name.clone(), ports.clone()))
        .collect();
    let run_watch = limits::check_run_watch(&run_watch).unwrap_or_default();
    let run_watch =
        serde_json::to_string(&run_watch).map_err(|error| ApiError::Internal(error.into()))?;

    let id = projects::new_id();
    let now = db::now();
    let size: i64 = parsed
        .sources
        .iter()
        .map(|file| {
            takt_project::resource::to_bytes(&file.name, &file.text).map(|bytes| bytes.len() as i64)
        })
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .sum();
    quota::check(&transaction, &user.id, size, state.config.user_bytes).await?;
    crate::media_archive::check_owner(
        &transaction,
        &user.id,
        attachments.iter().map(|f| f.data.len() as i64).sum(),
    )
    .await?;
    crate::resources::check_owner(
        &transaction,
        &user.id,
        parsed
            .resources
            .iter()
            .map(|(_, data)| data.len() as i64)
            .sum(),
    )
    .await?;
    transaction
        .execute(
            "INSERT INTO projects(id, owner_id, name, description, visibility,
                                  takt_lang, language_version, main_file, main_scenario,
                                  build_target, build_args, run_delays, run_frequencies,
                                  run_watch, revision, size_bytes, created_at, updated_at,
                                  touched_at)
             VALUES ($1, $2, $3, $4, 'private', $5, $6, $7, $8, $9, $10, $11, $12, $13, 1, $14,
                     $15, $15, $15)",
            &[
                &id,
                &user.id,
                &parsed.manifest.name,
                &parsed.manifest.description,
                &takt_lang,
                &state.language_version,
                &main_file,
                &main_scenario,
                &build_target,
                &build_args,
                &run_delays,
                &run_frequencies,
                &run_watch,
                &size,
                &now,
            ],
        )
        .await?;
    for file in &parsed.sources {
        transaction
            .execute(
                "INSERT INTO project_files(project_id, name, kind, size_bytes)
                 VALUES ($1, $2, $3, $4)",
                &[
                    &id,
                    &file.name,
                    &file.kind,
                    &(takt_project::resource::to_bytes(&file.name, &file.text)?.len() as i64),
                ],
            )
            .await?;
        state
            .store
            .write(&user.id, &id, &file.name, &file.text)
            .map_err(ApiError::Internal)?;
    }
    let body = projects::body_of(&*transaction, &id, &state.store, &user.id).await?;
    showcase::refresh(&transaction, &id, &body).await?;
    let row = transaction
        .query_one(projects::SELECT_PROJECT, &[&id])
        .await?;
    let created: ProjectJson = projects::project_of(&row);
    crate::media_archive::insert(&transaction, &id, &user.id, &attachments).await?;
    crate::resources::insert(&transaction, &id, &user.id, &parsed.resources).await?;
    if !actions.examples.is_empty() {
        crate::actions_api::store(&*transaction, &id, &actions).await?;
    }
    transaction.commit().await?;
    Ok((StatusCode::CREATED, Json(created)).into_response())
}

/// Цель по умолчанию: ею открывается проект, у которого выбора нет.
///
/// Значение то же, что в схеме (`build_target ... DEFAULT 'c'`), и это сознательное
/// повторение одной величины в двух видах: база отвечает за строку, уже лежащую в ней,
/// а эта константа - за строку, которую сервер подставляет сам. Тест - проверка
/// загрузки архива без пары.
const DEFAULT_TARGET: &str = "c";

/// Цель и ключи из архива, если они прошли проверку.
///
/// `None` - пары в архиве нет (прежняя версия формата), она не прошла разбор либо
/// проверить её нечем.
fn build_pair(
    state: &Arc<AppState>,
    version: &str,
    manifest: &archive::Manifest,
) -> Option<(String, String)> {
    if manifest.build_target.is_empty() {
        return None;
    }
    if limits::check_build_args(&manifest.build_args).is_err() {
        return None;
    }
    let modules = state.modules.as_ref()?;
    modules
        .check_flags(version, &manifest.build_target, &manifest.build_args)
        .ok()?;
    Some((manifest.build_target.clone(), manifest.build_args.clone()))
}
