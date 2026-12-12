//! Проект с диска: каталог с манифестом, архив либо одна модель.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::archive::{Limits, SourceFile, parse_manifest, unpack};
use crate::belongs::scenarios_of;
use crate::error::Error;
use crate::kind::{Kind, check_file_name, stem_of};
use crate::manifest::{MANIFEST, Manifest};

/// Форма, в которой проект пришёл.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    /// Каталог, где рядом с файлами лежит манифест.
    Directory,
    /// Архив `.zip` с манифестом и исходниками в `src/`.
    Archive,
    /// Одна модель и файлы рядом с ней по соглашению имён.
    Model,
}

/// Проект: состав и выбор автора.
#[derive(Debug, Clone)]
pub struct Project {
    /// Явные метаданные actions из архива или каталога.
    pub actions: Option<String>,
    pub action_files: Vec<(String, Vec<u8>)>,
    pub resources: Vec<(String, Vec<u8>)>,
    /// Как проект пришёл.
    pub form: Form,
    /// Каталог проекта: у каталога - он сам, у модели - её каталог, у архива - его
    /// каталог. Туда же по умолчанию кладётся вывод.
    pub root: PathBuf,
    /// Метаданные. У одной модели манифеста нет, и поля собраны соглашением: имя -
    /// основа модели, активный файл - она сама, активный сценарий - единственный
    /// подходящий.
    pub manifest: Manifest,
    /// Файлы проекта, по имени.
    pub files: Vec<SourceFile>,
}

impl Project {
    /// Файл проекта по имени.
    pub fn file(&self, name: &str) -> Option<&SourceFile> {
        self.files.iter().find(|file| file.name == name)
    }

    /// Файлы рода, по имени.
    pub fn of_kind(&self, kind: Kind) -> impl Iterator<Item = &SourceFile> {
        self.files
            .iter()
            .filter(move |file| file.kind == kind.as_str())
    }

    /// Состав проекта для компилятора: имя модели -> текст.
    ///
    /// Импорт в проекте разрешается по составу, а не по диску: так же, как у
    /// страницы, - иначе проект собирался бы у одного и не собирался у другого.
    pub fn models(&self) -> BTreeMap<String, String> {
        self.of_kind(Kind::Takt)
            .map(|file| (file.name.clone(), file.text.clone()))
            .collect()
    }

    /// Раскладка модели (`<модель>.takt-ui`); `None` - её в проекте нет.
    pub fn layout_of(&self, model: &str) -> Option<&SourceFile> {
        let (stem, _) = stem_of(model)?;
        self.file(&format!("{stem}{}", Kind::Layout.extension()))
    }

    /// Сценарии модели по правилу принадлежности.
    pub fn scenarios_of(&self, model: &str) -> Vec<String> {
        let Some((stem, _)) = stem_of(model) else {
            return Vec::new();
        };
        let stems: Vec<&str> = self
            .of_kind(Kind::Takt)
            .filter_map(|file| stem_of(&file.name).map(|(stem, _)| stem))
            .collect();
        scenarios_of(
            stem,
            self.of_kind(Kind::Scenario).map(|f| f.name.as_str()),
            &stems,
        )
    }
}

/// Читает проект: каталог с манифестом, архив `.zip` либо файл модели `.takt`.
///
/// # Ошибки
/// Путь не читается; у каталога нет манифеста; манифест называет файл, которого
/// нет; имя файла негодно; архив не разбирается.
pub fn load(path: &Path) -> Result<Project, Error> {
    if path.is_dir() {
        return load_directory(path);
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if name.ends_with(".zip") {
        let bytes = read_bytes(path)?;
        let import = unpack(&bytes, Limits::NONE)?;
        return Ok(Project {
            actions: import.actions,
            action_files: import.action_files,
            resources: import.resources,
            form: Form::Archive,
            root: parent_of(path),
            manifest: import.manifest,
            files: import.sources,
        });
    }
    if matches!(stem_of(name), Some((_, Kind::Takt))) {
        return load_model(path);
    }
    Err(Error::Invalid(format!(
        "'{}': проект - каталог с '{MANIFEST}', архив '.zip' либо модель '.takt'",
        path.display()
    )))
}

fn load_directory(dir: &Path) -> Result<Project, Error> {
    let manifest_path = dir.join(MANIFEST);
    if !manifest_path.is_file() {
        return Err(Error::Invalid(format!(
            "в каталоге '{}' нет '{MANIFEST}': укажите модель '.takt' либо заведите манифест",
            dir.display()
        )));
    }
    let manifest = parse_manifest(&read_text(&manifest_path)?)?;
    // Состав называет манифест: файл рядом, которого в нём нет, в проект не входит,
    // а названный и отсутствующий - отказ, иначе проект собрался бы наполовину.
    // Пустой состав - все файлы каталога известных родов.
    let names: Vec<String> = if manifest.files.is_empty() {
        known_files(dir)?
    } else {
        manifest.files.iter().map(|f| f.name.clone()).collect()
    };
    let mut files = Vec::new();
    for name in names {
        let kind = check_file_name(&name)?;
        let path = if kind == Kind::Gif && manifest.format >= 7 {
            dir.join("actions").join(&name)
        } else {
            dir.join(&name)
        };
        if !path.is_file() {
            return Err(Error::Invalid(format!(
                "'{MANIFEST}' называет файл '{name}', а его в каталоге нет"
            )));
        }
        files.push(SourceFile {
            text: crate::resource::from_bytes(&name, read_bytes(&path)?)?,
            name,
            kind: kind.as_str().to_string(),
        });
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Project {
        actions: if dir.join("actions/metadata.json").is_file() {
            if std::fs::metadata(dir.join("actions/metadata.json"))
                .map_err(|e| Error::Io(e.to_string()))?
                .len()
                > 65536
            {
                return Err(Error::Invalid("actions/metadata.json больше 64 КиБ".into()));
            }
            let json = read_text(&dir.join("actions/metadata.json"))?;
            crate::archive::validate_actions_json(&json)?;
            Some(json)
        } else {
            None
        },
        action_files: action_files_of(dir, &files)?,
        resources: resources_of(dir)?,
        form: Form::Directory,
        root: dir.to_path_buf(),
        manifest,
        files,
    })
}

fn load_model(model: &Path) -> Result<Project, Error> {
    let name = model
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    check_file_name(&name)?;
    let dir = parent_of(model);
    let (stem, _) = stem_of(&name).unwrap_or((&name, Kind::Takt));
    let stem = stem.to_string();
    let neighbours = known_files(&dir)?;
    let models: Vec<&str> = neighbours
        .iter()
        .filter_map(|n| match stem_of(n) {
            Some((s, Kind::Takt)) => Some(s),
            _ => None,
        })
        .collect();
    let scenarios = scenarios_of(&stem, neighbours.iter().map(String::as_str), &models);
    // Соседи по соглашению имён: раскладка, пояснение и карта адресов той же основы.
    let mut chosen = vec![name.clone()];
    for kind in [Kind::Layout, Kind::Markdown, Kind::AddressMap, Kind::Phys] {
        let own = format!("{stem}{}", kind.extension());
        if neighbours.contains(&own) {
            chosen.push(own);
        }
    }
    chosen.extend(scenarios.iter().cloned());
    let mut files = Vec::new();
    for file in &chosen {
        let kind = check_file_name(file)?;
        files.push(SourceFile {
            text: read_text(&dir.join(file))?,
            name: file.clone(),
            kind: kind.as_str().to_string(),
        });
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    let manifest = Manifest {
        format: crate::manifest::FORMAT,
        name: stem,
        main_file: Some(name),
        // Активный сценарий по соглашению - только единственный: из нескольких
        // выбрать за автора значило бы прогнать не тот, и молча.
        main_scenario: (scenarios.len() == 1).then(|| scenarios[0].clone()),
        ..Manifest::default()
    };
    Ok(Project {
        actions: None,
        action_files: Vec::new(),
        resources: Vec::new(),
        form: Form::Model,
        root: dir,
        manifest,
        files,
    })
}

/// Имена файлов каталога известных родов с годными именами, по алфавиту.
fn known_files(dir: &Path) -> Result<Vec<String>, Error> {
    let entries = std::fs::read_dir(dir)
        .map_err(|error| Error::Io(format!("'{}': {error}", dir.display())))?;
    let mut out: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_file())
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| check_file_name(name).is_ok())
        .collect();
    out.sort();
    Ok(out)
}

fn parent_of(path: &Path) -> PathBuf {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
        _ => PathBuf::from("."),
    }
}

fn read_text(path: &Path) -> Result<String, Error> {
    std::fs::read_to_string(path)
        .map_err(|error| Error::Io(format!("'{}': {error}", path.display())))
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, Error> {
    std::fs::read(path).map_err(|error| Error::Io(format!("'{}': {error}", path.display())))
}

/// Вложения каталога не становятся исходниками компилятора, но не теряются при переносе.
fn action_files_of(dir: &Path, sources: &[SourceFile]) -> Result<Vec<(String, Vec<u8>)>, Error> {
    let actions = dir.join("actions");
    if !actions.is_dir() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    let mut total = 0;
    for entry in std::fs::read_dir(actions).map_err(|e| Error::Io(e.to_string()))? {
        let entry = entry.map_err(|e| Error::Io(e.to_string()))?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| Error::Invalid("actions/: имя не UTF-8".into()))?;
        if name == "metadata.json" || sources.iter().any(|f| f.name == name && f.kind == "gif") {
            continue;
        }
        if check_file_name(&name)? != Kind::Gif || files.len() >= 128 {
            return Err(Error::Invalid(
                "actions/: неверное имя или число вложений".into(),
            ));
        }
        let size = entry
            .metadata()
            .map_err(|e| Error::Io(e.to_string()))?
            .len();
        if size > crate::resource::GIF_BYTES as u64 {
            return Err(Error::Invalid("actions/: вложение больше 32 МиБ".into()));
        }
        let bytes = read_bytes(&entry.path())?;
        crate::resource::check_gif(&bytes)?;
        total += bytes.len();
        if total > crate::resource::RESOURCE_BYTES {
            return Err(Error::Invalid("actions/: вложения больше 128 МиБ".into()));
        }
        files.push((name, bytes));
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(files)
}

/// Static images stay separate from compiler source text.
fn resources_of(dir: &Path) -> Result<Vec<(String, Vec<u8>)>, Error> {
    let path = dir.join("resources");
    if !path.exists() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    let mut total = 0usize;
    for entry in std::fs::read_dir(path).map_err(|e| Error::Io(e.to_string()))? {
        let entry = entry.map_err(|e| Error::Io(e.to_string()))?;
        if !entry
            .file_type()
            .map_err(|e| Error::Io(e.to_string()))?
            .is_file()
        {
            return Err(Error::Invalid("resources/: только обычные файлы".into()));
        }
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| Error::Invalid("resources/: имя не UTF-8".into()))?;
        crate::images::mime(&name)?;
        if entry
            .metadata()
            .map_err(|e| Error::Io(e.to_string()))?
            .len()
            > crate::images::FILE_BYTES as u64
        {
            return Err(Error::Invalid("resources/: слишком большой файл".into()));
        }
        let bytes = read_bytes(&entry.path())?;
        crate::images::validate(&name, &bytes)?;
        total += bytes.len();
        if files.len() >= crate::images::FILE_COUNT || total > crate::images::PROJECT_BYTES {
            return Err(Error::Invalid("resources/: превышена квота".into()));
        }
        files.push((name, bytes));
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(files)
}
