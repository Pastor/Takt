//! Экспорт проекта: картинки листов (SVG, PNG) и видео прогона (GIF, MP4).
//!
//! Проект приходит составом в памяти ([`takt_project::Project`]), вывод уходит
//! парами "имя файла, байты": куда их положить, решает вызывающий - командная
//! строка пишет каталог, страница собирает архив. Рисует крейт рисунка по файлу
//! раскладки `.takt-ui` каждой модели, прогон делает эталон тем же шагом, что
//! трассу.
//!
//! Экспорт всё или ничего: нет раскладки или она неполна хотя бы у одной модели
//! объёма - отказ всего экспорта с перечнем причин. Частичный вывод прошёл бы за
//! полный.

use std::collections::{BTreeMap, BTreeSet};

use takt_lang::diagnostics::{Diagnostic, FileTable};
use takt_lang::pipeline::construct_model_with_options;
use takt_project::{Form, Kind, Project, stem_of};
use takt_scheme::layout::Layout;
use takt_scheme::raster::{self, Background};
use takt_scheme::sheet::DrawSheet;
use takt_scheme::style::View;
use takt_scheme::svg::{Options, file_stem, svg};

use crate::film::{Film, ROOT_SHEET};
use crate::json_input::SimStep;
use crate::port_names::PortNames;
use crate::runner::SimulationRunner;
use takt_lang::diagnostics::lang::keys;
use takt_lang::msg;

/// Предел тактов прогона без сценария и без `-n`: модель без терминального
/// состояния иначе шла бы вечно. То же умолчание, что у бюджета прогона страницы.
pub const DEFAULT_STEPS: usize = 200;

/// Формат файла вывода.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Format {
    Svg,
    Png,
    Gif,
    Mp4,
}

impl Format {
    /// Формат по имени (`svg`, `png`, `gif`, `mp4`).
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "svg" => Some(Self::Svg),
            "png" => Some(Self::Png),
            "gif" => Some(Self::Gif),
            "mp4" => Some(Self::Mp4),
            _ => None,
        }
    }

    /// Расширение файла без точки.
    pub fn extension(self) -> &'static str {
        match self {
            Self::Svg => "svg",
            Self::Png => "png",
            Self::Gif => "gif",
            Self::Mp4 => "mp4",
        }
    }

    /// Видео ли это: видео - всегда цветной вид одного листа.
    pub fn is_video(self) -> bool {
        matches!(self, Self::Gif | Self::Mp4)
    }
}

/// Что выгрузить.
#[derive(Debug, Clone)]
pub struct Request {
    /// Вид картинок; `None` - чертёжный. Видео всегда цветное, и чертёжный вид
    /// рядом с видео - отказ, а не молчаливая подмена.
    pub view: Option<View>,
    pub formats: BTreeSet<Format>,
    /// Фон PNG. SVG фона не несёт, видео залито всегда.
    pub background: Background,
    pub legend: bool,
    /// Файл модели проекта; `None` - картинки всех моделей, видео активной.
    pub model: Option<String>,
    /// Ключ листа (`/`, `/#Line`, `Engine`); `None` - картинки всех листов, видео
    /// корня.
    pub sheet: Option<String>,
    /// Пауза между кадрами видео, миллисекунд.
    pub pause_ms: u32,
    /// Сценарий проекта; `None` - активный либо единственный сценарий модели.
    pub scenario: Option<String>,
    /// Предел тактов; `None` - длина сценария, без сценария [`DEFAULT_STEPS`].
    pub steps: Option<usize>,
    /// Период такта, миллисекунд; `None` - частота сценария из манифеста, затем
    /// частота модели, иначе 1 мс.
    pub tick_ms: Option<i64>,
    /// Каталоги поиска импортов одной модели (`-I`); у каталога и архива импорты
    /// разрешаются по составу проекта.
    pub search: Vec<String>,
    /// Явный учебный режим: несколько писателей дают warning SE-133 вместо ошибки.
    /// Применяется к экспорту прогона; чертёжный вид модель не исполняет.
    pub allow_multiple_writers: bool,
}

/// Файл вывода.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Output {
    pub name: String,
    pub bytes: Vec<u8>,
}

/// Итог экспорта: файлы и замечания прогона (нарушенная проверка сценария,
/// ошибка вычисления) - картинку они не отменяют, но промолчать о них нельзя.
#[derive(Debug, Clone, Default)]
pub struct Export {
    pub files: Vec<Output>,
    pub notes: Vec<String>,
    /// Предупреждения построения модели; не превращают успешный экспорт в отказ.
    pub warnings: Vec<Diagnostic>,
}

/// Модель объёма: файл, его листы и раскладка.
struct Drawn {
    file: String,
    stem: String,
    sheets: Vec<DrawSheet>,
    layout: Layout,
}

/// Выгружает проект.
///
/// # Ошибки
/// Запрос противоречив (нет форматов, чертёжный вид у видео, модели или листа нет,
/// активной модели для видео не выбрать); раскладки нет либо она неполна хотя бы у
/// одной модели объёма; модель не собирается; два листа дают одно имя файла.
pub fn export(project: &Project, request: &Request) -> Result<Export, String> {
    if request.formats.is_empty() {
        return Err(msg!(keys::SIM_EXPORT_NO_FORMAT));
    }
    let (videos, pictures): (BTreeSet<Format>, BTreeSet<Format>) =
        request.formats.iter().partition(|f| f.is_video());
    if !videos.is_empty() && request.view == Some(View::Draft) {
        return Err(msg!(keys::SIM_EXPORT_VIDEO_DRAFT));
    }
    // Картинки и видео - разный объём по умолчанию: картинки - все листы всех
    // моделей, видео - корень активной. Обе части считаются в памяти, и отказ любой
    // из них отменяет весь вывод.
    let mut out = Export::default();
    let mut names = BTreeSet::new();
    for (formats, video) in [(pictures, false), (videos, true)] {
        if !formats.is_empty() {
            part(project, request, &formats, video, &mut names, &mut out)?;
        }
    }
    Ok(out)
}

/// Часть экспорта: картинки либо видео.
fn part(
    project: &Project,
    request: &Request,
    formats: &BTreeSet<Format>,
    video: bool,
    names: &mut BTreeSet<String>,
    out: &mut Export,
) -> Result<(), String> {
    let files = scope(project, request, video)?;
    let selected = request.model.is_some() || video || request.sheet.is_some();
    let drawn = draw_all(project, &files, selected)?;
    let run_view = video || request.view == Some(View::Run);
    let view = if run_view { "run" } else { "draft" };
    for model in &drawn {
        let keys: Vec<String> = match (&request.sheet, video) {
            (Some(sheet), _) => vec![sheet.clone()],
            (None, true) => vec![ROOT_SHEET.to_string()],
            (None, false) => model.sheets.iter().map(|s| s.key.clone()).collect(),
        };
        for key in &keys {
            if !model.sheets.iter().any(|s| &s.key == key) {
                return Err(msg!(
                    keys::SIM_EXPORT_NO_SHEET,
                    file = model.file,
                    key = key
                ));
            }
        }
        let steps = if run_view {
            Some(run(
                project,
                &model.file,
                request,
                &mut out.notes,
                &mut out.warnings,
            )?)
        } else {
            None
        };
        for key in &keys {
            let film = match &steps {
                Some(steps) => {
                    let mut film = Film::of_sheets(
                        model.sheets.clone(),
                        model.layout.clone(),
                        key,
                        request.legend,
                    )?;
                    for step in steps {
                        film.record(step);
                    }
                    Some(film)
                }
                None => None,
            };
            let drawing = |fonts: bool| match &film {
                Some(film) => film.last(fonts),
                None => picture(model, key, request.legend, fonts),
            };
            let stem = file_stem(key, &model.stem);
            for format in formats {
                let name = format!("{stem}.{view}.{}", format.extension());
                if !names.insert(name.clone()) {
                    return Err(msg!(keys::SIM_EXPORT_DUPLICATE_NAME, name = name));
                }
                let bytes = match (format, &film) {
                    (Format::Svg, _) => drawing(true)?.into_bytes(),
                    (Format::Png, _) => raster::png(&drawing(false)?, request.background)?,
                    (Format::Gif, Some(film)) => {
                        let mut bytes = Vec::new();
                        film.gif(request.pause_ms, &mut bytes)?;
                        bytes
                    }
                    (Format::Mp4, Some(film)) => film.mp4(request.pause_ms)?,
                    (Format::Gif | Format::Mp4, None) => {
                        return Err(msg!(keys::SIM_EXPORT_VIDEO_WITHOUT_RUN));
                    }
                };
                out.files.push(Output { name, bytes });
            }
        }
    }
    Ok(())
}

/// Файлы моделей объёма: названная, для видео - активная, иначе все.
fn scope(project: &Project, request: &Request, video: bool) -> Result<Vec<String>, String> {
    let models: Vec<String> = project
        .of_kind(Kind::Takt)
        .map(|f| f.name.clone())
        .collect();
    if let Some(model) = &request.model {
        if !models.contains(model) {
            return Err(msg!(keys::SIM_EXPORT_NO_MODEL, name = model));
        }
        return Ok(vec![model.clone()]);
    }
    if video || request.sheet.is_some() {
        return main_model(project, &models).map(|m| vec![m]);
    }
    Ok(models)
}

/// Активная модель: названная манифестом либо единственная.
fn main_model(project: &Project, models: &[String]) -> Result<String, String> {
    if let Some(main) = &project.manifest.main_file
        && models.contains(main)
    {
        return Ok(main.clone());
    }
    match models {
        [only] => Ok(only.clone()),
        _ => Err(msg!(keys::SIM_EXPORT_NO_ACTIVE_MODEL)),
    }
}

/// Листы и раскладки моделей объёма; отказы собираются по всем моделям разом.
///
/// Модель без единого состояния - библиотека: рисовать в ней нечего, и раскладки
/// у неё нет. Названная явно, она попадает в объём как есть.
fn draw_all(project: &Project, files: &[String], named: bool) -> Result<Vec<Drawn>, String> {
    let _memory = takt_lang::semantic::import::memory::install(project.models());
    let mut drawn = Vec::new();
    let mut refusals = Vec::new();
    let mut covered = BTreeMap::<String, BTreeSet<String>>::new();
    // Общая раскладка - явный контракт, а не догадка по числу UI-файлов.
    // Покрытие хранится по объявлениям, а не по файлам: импорт может использовать
    // одну модель библиотеки, оставляя остальные самостоятельными листами.
    for layout_file in project.of_kind(Kind::Layout) {
        let Ok(layout) = takt_scheme::layout::parse(&layout_file.text) else {
            continue;
        };
        let Some(root) = &layout.project else {
            continue;
        };
        if !files.contains(root)
            || !project
                .layout_of(root)
                .is_some_and(|paired| paired.name == layout_file.name)
        {
            continue;
        }
        let graph = takt_lang::layout::project::graph_of(root, &project.models())
            .and_then(|graph| graph.instances())
            .map_err(|d| shown(&d, &FileTable::new(root)))?;
        let sheets =
            takt_scheme::sheet::sheets(&graph.graph, &layout).map_err(|e| e.to_string())?;
        covered.insert(
            root.clone(),
            graph
                .graph
                .sheets
                .iter()
                .map(|sheet| takt_lang::layout::project::definition_key(&sheet.path))
                .collect(),
        );
        drawn.push(Drawn {
            stem: stem_of(root).map_or(root.clone(), |(s, _)| s.to_string()),
            file: root.clone(),
            sheets,
            layout,
        });
    }
    for file in files {
        // Явно названный общий корень сохраняет прежний объём: его экземпляры.
        if named && covered.contains_key(file) {
            continue;
        }
        let text = &project
            .file(file)
            .map(|f| f.text.clone())
            .unwrap_or_default();
        let mut graph = match takt_lang::layout::graph_of(text) {
            Ok(graph) => graph,
            Err(d) => {
                refusals.push(format!("`{file}`: {}", shown(&d, &FileTable::new(file))));
                continue;
            }
        };
        graph.sheets.retain(|sheet| {
            !covered.iter().any(|(root, definitions)| {
                definitions.contains(&takt_lang::layout::project::sheet_path(
                    root,
                    file,
                    &sheet.path,
                ))
            })
        });
        if graph.sheets.is_empty() || (!named && graph.sheets.iter().all(|s| s.nodes.is_empty())) {
            continue;
        }
        let Some(layout_file) = project.layout_of(file) else {
            let stem = stem_of(file).map_or(file.as_str(), |(s, _)| s);
            refusals.push(msg!(keys::SIM_EXPORT_NO_LAYOUT, file = file, stem = stem));
            continue;
        };
        let layout = match takt_scheme::layout::parse(&layout_file.text) {
            Ok(layout) => layout,
            Err(e) => {
                refusals.push(format!("`{}`: {}", layout_file.name, e.0));
                continue;
            }
        };
        match takt_scheme::sheet::sheets(&graph, &layout) {
            Ok(sheets) => drawn.push(Drawn {
                stem: stem_of(file).map_or(file.clone(), |(s, _)| s.to_string()),
                file: file.clone(),
                sheets,
                layout,
            }),
            Err(unplaced) => refusals.push(format!("`{}`: {unplaced}", layout_file.name)),
        }
    }
    if refusals.is_empty() {
        Ok(drawn)
    } else {
        Err(refusals.join("\n"))
    }
}

/// Чертёж листа: чертёжный вид без подсветки.
fn picture(model: &Drawn, key: &str, legend: bool, fonts: bool) -> Result<String, String> {
    let options = Options {
        view: View::Draft,
        legend,
        tick: None,
        trace: None,
        fonts,
    };
    svg(key, &model.sheets, &model.layout, &options)
        .ok_or_else(|| msg!(keys::SIM_EXPORT_NO_SHEET, file = model.file, key = key))
}

/// Сценарий прогона модели: названный, активный проекта (если он её), либо
/// единственный её. Выбрать из нескольких за автора значило бы прогнать не тот.
fn scenario_of(project: &Project, file: &str, request: &Request) -> Result<Option<String>, String> {
    let own = project.scenarios_of(file);
    if let Some(named) = &request.scenario {
        if project.file(named).is_none() {
            return Err(msg!(keys::SIM_EXPORT_NO_SCENARIO, name = named));
        }
        return Ok(Some(named.clone()));
    }
    if let Some(main) = &project.manifest.main_scenario
        && own.contains(main)
    {
        return Ok(Some(main.clone()));
    }
    Ok((own.len() == 1).then(|| own[0].clone()))
}

/// Прогон модели: шаги тактов, из которых лента берёт подсветку и строку трассы.
fn run(
    project: &Project,
    file: &str,
    request: &Request,
    notes: &mut Vec<String>,
    warnings: &mut Vec<Diagnostic>,
) -> Result<Vec<crate::runner::Step>, String> {
    // Тексты живут до печати диагностик и замечаний, а не только до построения.
    let _memory = (project.form != Form::Model)
        .then(|| takt_lang::semantic::import::memory::install(project.models()));
    let source = project
        .file(file)
        .map(|f| f.text.clone())
        .unwrap_or_default();
    let mut table = FileTable::new(file);
    let (ast, _) = takt_lang::parse(&source, 0).map_err(|diagnostics| {
        diagnostics.first().map_or_else(
            || msg!(keys::SIM_EXPORT_NOT_PARSED, file = file),
            |d| shown(d, &table),
        )
    })?;
    // Импорты каталога и архива - по составу проекта, как у страницы; одна модель
    // читает соседей с диска, как прогон без подкоманды.
    let mut options = takt_lang::GenerateOptions::default();
    options.allow_multiple_writers = request.allow_multiple_writers;
    let search = if project.form == Form::Model {
        let mut search = vec![project.root.to_string_lossy().into_owned()];
        search.extend(request.search.iter().cloned());
        search
    } else {
        takt_lang::compile::project_search_paths()
    };
    let built = construct_model_with_options(&ast, &search, &mut table, &options);
    let (model, found) = built.map_err(|d| shown(&d, &table))?;
    warnings.extend(found);
    if let Some(d) = takt_lang::pipeline::validate_entry_model(&model) {
        return Err(shown(&d, &table));
    }
    let port_names = PortNames::from_model(&model.borrow());
    let clock_hz = model.borrow().clock_hz;
    let unit = crate::build_unit(model).map_err(|d| shown(&d, &table))?;

    let scenario = scenario_of(project, file, request)?;
    let steps: Vec<SimStep> = match &scenario {
        Some(name) => {
            let text = project
                .file(name)
                .map(|f| f.text.clone())
                .unwrap_or_default();
            serde_json::from_str(&text)
                .map_err(|e| msg!(keys::SIM_EXPORT_UNREADABLE, name = name, error = e))?
        }
        None => Vec::new(),
    };
    let limit = request
        .steps
        .or(scenario.is_none().then_some(DEFAULT_STEPS));
    let mut runner = SimulationRunner::new(unit, steps, limit, port_names);
    // Приоритет как у страницы: явный период, частота сценария из манифеста, `clock`
    // модели. Частота сценария - выбор автора проекта, и видео обязано идти в том же
    // темпе, что прогон на странице.
    let scenario_hz = scenario
        .as_ref()
        .and_then(|name| project.manifest.run_frequencies.get(name))
        .copied();
    if let Some(ms) = request.tick_ms {
        runner.set_tick_period_ns(ms.saturating_mul(1_000_000));
    } else if let Some(hz) = scenario_hz
        .filter(|hz| *hz > 0)
        .or(clock_hz.filter(|hz| *hz > 0))
    {
        let period = 1_000_000_000 / i64::try_from(hz).unwrap_or(i64::MAX);
        runner.set_tick_period_ns(period.max(1));
    }

    let mut out = Vec::new();
    loop {
        let step = runner.step()?;
        if let Some(result) = &step.result {
            for line in crate::trace::result_report(result).errors {
                notes.push(format!("`{file}`: {line}"));
            }
            out.push(step);
            return Ok(out);
        }
        out.push(step);
    }
}

/// Диагностика строкой: позиция, код, сообщение, заметки - как у прогона.
fn shown(diagnostic: &Diagnostic, table: &FileTable) -> String {
    let path = table.path_of(&diagnostic.loc).map(str::to_string);
    let stamped = diagnostic.clone().with_file_if_unset(path.as_deref());
    let code = stamped
        .code
        .as_deref()
        .map(|c| format!("[{c}] "))
        .unwrap_or_default();
    format!(
        "{}{code}{}{}",
        takt_lang::diagnostics::position_prefix(&stamped),
        stamped.message,
        takt_lang::diagnostics::format_notes(&stamped)
    )
}
