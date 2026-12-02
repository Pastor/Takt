//! Явное описание примеров: подписи интерфейса не выводятся из имён GIF.
use crate::{error::ApiError, media::validate};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const METADATA_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Metadata {
    pub version: u32,
    pub examples: Vec<Example>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Example {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    #[serde(default)]
    pub views: Vec<View>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct View {
    pub name: String,
    pub file: String,
}
impl Default for Metadata {
    fn default() -> Self {
        Self {
            version: 1,
            examples: Vec::new(),
        }
    }
}
fn invalid(message: &str) -> ApiError {
    ApiError::BadRequest(format!("actions/metadata.json: {message}"))
}
fn label(name: &str) -> bool {
    !name.trim().is_empty() && name.chars().count() <= 200 && !name.chars().any(char::is_control)
}
impl Metadata {
    pub fn parse(bytes: &[u8]) -> Result<Self, ApiError> {
        if bytes.len() > METADATA_BYTES {
            return Err(invalid("размер больше 64 КиБ"));
        }
        let metadata: Self =
            serde_json::from_slice(bytes).map_err(|_| invalid("неверный JSON или поля"))?;
        metadata.validate()?;
        Ok(metadata)
    }
    pub fn json(&self) -> Result<String, ApiError> {
        serde_json::to_string(self).map_err(|e| ApiError::Internal(e.into()))
    }
    pub fn validate(&self) -> Result<(), ApiError> {
        if self.version != 1 || self.examples.len() > 256 {
            return Err(invalid("версия или число примеров"));
        }
        let mut names = BTreeSet::new();
        let mut total = 0;
        for example in &self.examples {
            if !label(&example.name) || !names.insert(&example.name) {
                return Err(invalid("пустое, длинное или повторное имя примера"));
            }
            if let Some(scenario) = &example.scenario {
                if takt_project::check_file_name(scenario).ok()
                    != Some(takt_project::Kind::Scenario)
                {
                    return Err(invalid("неверный файл сценария"));
                }
            }
            let mut views = BTreeSet::new();
            let mut files = BTreeSet::new();
            for view in &example.views {
                total += 1;
                if !label(&view.name)
                    || !views.insert(&view.name)
                    || !files.insert(&view.file)
                    || total > 512
                {
                    return Err(invalid("пустое, длинное или повторное представление"));
                }
                validate::name(&view.file)?;
            }
        }
        if self.json()?.len() > METADATA_BYTES {
            return Err(invalid("размер больше 64 КиБ"));
        }
        Ok(())
    }
    pub fn references<'a>(
        &self,
        gifs: impl IntoIterator<Item = &'a str>,
        scenarios: impl IntoIterator<Item = &'a str>,
    ) -> Result<(), ApiError> {
        let gifs: BTreeSet<_> = gifs.into_iter().collect();
        let scenarios: BTreeSet<_> = scenarios.into_iter().collect();
        for example in &self.examples {
            if example
                .scenario
                .as_deref()
                .is_some_and(|s| !scenarios.contains(s))
            {
                return Err(invalid("файл сценария отсутствует"));
            }
            if example
                .views
                .iter()
                .any(|v| !gifs.contains(v.file.as_str()))
            {
                return Err(invalid("GIF представления отсутствует"));
            }
        }
        Ok(())
    }
    /// Одноразовый адаптер прежнего media/ при импорте, а не контракт нового UI.
    pub fn legacy<'a>(gifs: impl IntoIterator<Item = &'a str>, scenarios: &[String]) -> Self {
        let mut examples: BTreeMap<String, Example> = BTreeMap::new();
        for file in gifs {
            let stem = file.strip_suffix(".gif").unwrap_or(file);
            let (name, view) = match stem.split_once("__") {
                Some(("operational", name)) if !name.is_empty() => (name, "Операционный план"),
                Some(("gost", name)) if !name.is_empty() => (name, "Чертёж ЕСКД"),
                Some(("diagnostic", name)) if !name.is_empty() => (name, "Диагностический вид"),
                _ => (file, "GIF"),
            };
            let example = examples.entry(name.into()).or_insert_with(|| Example {
                name: name.into(),
                scenario: [format!("{name}.json"), format!("stacker_{name}.json")]
                    .into_iter()
                    .find(|n| scenarios.contains(n)),
                views: Vec::new(),
            });
            example.views.push(View {
                name: view.into(),
                file: file.into(),
            });
        }
        Self {
            version: 1,
            examples: examples.into_values().collect(),
        }
    }
}
