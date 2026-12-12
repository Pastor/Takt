//! Компиляция по имени цели: одна точка выбора для всех потребителей.

use crate::address_map::{AddressEnv, AddressMapEntry};
use crate::diagnostics::{Diagnostic, FileTable};
use crate::generator::{GenerateOptions, Language, Output};
use crate::pipeline::{self, Compilation};
use crate::semantic::condition::port_split::PortSplit;
use crate::semantic::lower_float::apply_float_lowering;
use std::path::Path;

/// Пути поиска `import` у проекта: каталог проекта.
///
/// Проект собирается по составу, а не по диску (`semantic::import::memory`), и
/// путь поиска у него один - на сборку, диагностики и прогон, у страницы и у
/// командной строки: разойдись он, модель, которую редактор подчёркивает как
/// верную, не собиралась бы - или наоборот.
pub fn project_search_paths() -> Vec<String> {
    vec![".".to_string()]
}

/// Цель компиляции - то, что CLI принимает ключом `-t`.
///
/// Не то же, что [`Language`]: `c` и `c-hal` печатает один генератор, но готовятся они
/// по-разному (вторая потребляет адреса). Имя цели - контракт с пользователем,
/// `Language` - с генератором.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    /// `c` - прошивка МК, порты через пару указателей на функции.
    C,
    /// `c-hal` - то же плюс таблица адресов и умолчательная реализация HAL.
    CHal,
    /// `st` - Structured Text (IEC 61131-3).
    St,
    /// `st-at` - ST с размещением портов по карте адресов (`AT %...`).
    StAt,
    /// `rust` - прошивка `no_std`.
    Rust,
    /// `sv` - синтезируемый SystemVerilog.
    Sv,
    /// `sv-mmio` - SystemVerilog с регистровым файлом.
    SvMmio,
}

impl Target {
    /// Все цели в порядке, в каком их перечисляет справка CLI.
    pub const ALL: [Target; 7] = [
        Target::C,
        Target::CHal,
        Target::St,
        Target::StAt,
        Target::Rust,
        Target::Sv,
        Target::SvMmio,
    ];

    /// Разбирает имя цели; `None` - имени нет в списке.
    ///
    /// Ответ на неизвестную цель - дело вызывающего: CLI печатает подсказку со списком,
    /// модуль в браузере отвечает своим сообщением. Диагностики с кодом здесь нет
    /// намеренно - это ошибка **вызова**, а не программы.
    pub fn parse(name: &str) -> Option<Self> {
        Target::ALL.into_iter().find(|t| t.name() == name)
    }

    /// Имя цели - то, что пишут в `-t`.
    pub fn name(self) -> &'static str {
        match self {
            Target::C => "c",
            Target::CHal => "c-hal",
            Target::St => "st",
            Target::StAt => "st-at",
            Target::Rust => "rust",
            Target::Sv => "sv",
            Target::SvMmio => "sv-mmio",
        }
    }

    /// Язык генерации, которым цель печатает вывод.
    pub fn language(self) -> Language {
        match self {
            Target::C | Target::CHal => Language::C,
            Target::St | Target::StAt => Language::ST,
            Target::Rust => Language::Rust,
            Target::Sv => Language::SV,
            Target::SvMmio => Language::SvMmio,
        }
    }

    /// Потребляет ли цель адреса портов.
    pub fn consumes_addresses(self) -> bool {
        matches!(self, Target::CHal | Target::StAt | Target::SvMmio)
    }
}

/// Вход компиляции: исходник и всё, что нужно любой из целей.
///
/// Структура, а не восемь аргументов: список параметров у целей разный только тем, что
/// часть из них не смотрит на адреса, - а вызывающему удобнее собрать вход один раз и
/// выбрать цель отдельно.
#[derive(Debug, Clone, Copy)]
pub struct CompileInput<'a> {
    /// Имя входного файла: даёт имя корневой модели и путь диагностике.
    pub filename: &'a str,
    /// Исходный текст модели.
    pub source: &'a str,
    /// Каталоги поиска `import`.
    pub search_paths: &'a [String],
    /// Записи внешней карты адресов (`--address-map`); для целей без адресов пуст.
    pub external: &'a [AddressMapEntry],
    /// Символы платформы для выражений адреса (`--define`).
    ///
    /// `None` - среды нет: так вход строит цель, которая адреса не потребляет. Ссылка,
    /// а не значение: `AddressEnv` копит обращения в `RefCell`, и общей "пустой"
    /// константы у него быть не может.
    pub env: Option<&'a AddressEnv>,
    /// Опции генерации.
    pub options: &'a GenerateOptions,
}

impl<'a> CompileInput<'a> {
    /// Вход без адресной части - для целей, которые адреса не потребляют.
    pub fn new(
        filename: &'a str,
        source: &'a str,
        search_paths: &'a [String],
        options: &'a GenerateOptions,
    ) -> Self {
        Self {
            filename,
            source,
            search_paths,
            external: &[],
            env: None,
            options,
        }
    }
}

/// Компилирует цель, отдавая файлы **в память**.
///
/// Вход потребителя без файловой системы: модуля WebAssembly, теста, сверки. Запись на
/// диск - [`compile_files`]. Позиции внешних входов без их реестра сохраняются без
/// догадки о пути; для файла карты вместе с импортами нужен [`compile_texts_with_files`].
pub fn compile_texts(target: Target, input: &CompileInput<'_>) -> Result<Output, Diagnostic> {
    compile_texts_context(
        target,
        input,
        FileTable::new(input.filename),
        ExternalSources::Unknown,
    )
}

/// Компилирует с реестром, которым уже разобраны дополнительные входы.
///
/// Корень реестра принадлежит `input.filename`; внешняя карта и импорты получают
/// номера в нём же, поэтому их позиции не могут обозначать разные файлы одним ID.
pub fn compile_texts_with_files(
    target: Target,
    input: &CompileInput<'_>,
    files: FileTable,
) -> Result<Output, Diagnostic> {
    compile_texts_context(target, input, files, ExternalSources::Registered)
}

/// Внешние позиции старого входа не принадлежат реестру импортов.
#[derive(Clone, Copy)]
pub(crate) enum ExternalSources {
    Unknown,
    Registered,
}

impl ExternalSources {
    pub(crate) fn stamp(self, unit: &Compilation, diagnostics: Vec<Diagnostic>) -> Vec<Diagnostic> {
        match self {
            Self::Unknown => diagnostics,
            Self::Registered => diagnostics.into_iter().map(|d| unit.stamp(d)).collect(),
        }
    }
}

fn compile_texts_context(
    target: Target,
    input: &CompileInput<'_>,
    files: FileTable,
    external_sources: ExternalSources,
) -> Result<Output, Diagnostic> {
    if input.options.simintech && target != Target::C {
        return Err(Diagnostic::error(
            crate::diagnostics::Location::Codegen,
            crate::msg!(crate::diagnostics::lang::keys::SIT_TARGET),
        )
        .with_code("CC-026"));
    }
    let unit = named_unit(input, files)?;
    match target {
        // Массив-порт цель `c` не разворачивает: элемент адресуется индексом в
        // обращении HAL, и переменный индекс выразим.
        Target::C => plain(
            input,
            unit,
            PortSplit::StructsOnly,
            false,
            true,
            Language::C,
        ),
        Target::CHal => with_addresses(
            input,
            unit,
            external_sources,
            PortSplit::StructsOnly,
            Language::C,
        ),
        Target::St => plain(input, unit, PortSplit::ArraysOnly, true, true, Language::ST),
        Target::StAt => with_addresses(input, unit, external_sources, PortSplit::All, Language::ST),
        Target::Rust => plain(
            input,
            unit,
            PortSplit::StructsOnly,
            true,
            true,
            Language::Rust,
        ),
        Target::Sv => sv(input, unit),
        Target::SvMmio => {
            crate::compile_sv_mmio::compile_sv_mmio_texts(input, unit, external_sources)
        }
    }
}

/// Компилирует цель и кладёт её файлы в каталог `output_path`.
///
/// Возвращает предупреждения цели - печатает их вызывающий.
pub fn compile_files(
    target: Target,
    input: &CompileInput<'_>,
    output_path: &str,
) -> Result<Vec<Diagnostic>, Diagnostic> {
    write_output(target, compile_texts(target, input)?, output_path)
}

/// Записывает цель с тем же реестром файлов, которым разобрана внешняя карта.
pub fn compile_files_with_files(
    target: Target,
    input: &CompileInput<'_>,
    output_path: &str,
    files: FileTable,
) -> Result<Vec<Diagnostic>, Diagnostic> {
    write_output(
        target,
        compile_texts_with_files(target, input, files)?,
        output_path,
    )
}

fn write_output(
    target: Target,
    output: Output,
    output_path: &str,
) -> Result<Vec<Diagnostic>, Diagnostic> {
    crate::generator::write_files(target.language(), &output.files, output_path)?;
    Ok(output.warnings)
}

// -- Подготовка по целям ---------------------------------------------------

/// Разбор, построение дерева и имя корневой модели.
///
/// Корневая (файловая) модель всегда анонимна - имя берётся из имени файла; запасное
/// имя `Root` нужно там, где имени файла нет (путь оканчивается на `/`, не-UTF-8 путь).
fn named_unit(input: &CompileInput<'_>, files: FileTable) -> Result<Compilation, Diagnostic> {
    let unit = pipeline::parse_and_construct(
        input.filename,
        input.source,
        input.search_paths,
        input.options,
        files,
    )?;
    if unit.model.borrow().name.is_none() {
        let stem = Path::new(input.filename)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.split('.').next().unwrap_or(s).to_owned())
            .unwrap_or_else(|| "Root".to_owned());
        unit.model.borrow_mut().name = Some(stem);
    }
    Ok(unit)
}

/// Цель без адресов: понижение под цель, представление `float`, печать.
///
/// `fold_state_observe` - разворачивать ли чтение состояния соседа: `c` читает его
/// напрямую, `st`/`rust` получают переменную и запись в `enter`.
fn plain(
    input: &CompileInput<'_>,
    unit: Compilation,
    split: PortSplit,
    fold_state_observe: bool,
    embedded_float: bool,
    language: Language,
) -> Result<Output, Diagnostic> {
    unit.lower_for_target(split, fold_state_observe)?;
    apply_float_lowering(&unit.model, input.options, embedded_float)?;
    unit.emit_texts(language, input.options)
}

/// Цель с адресами (`c-hal`, `st-at`): к обычному пути добавляется разрешение адресов и
/// режим HAL.
///
/// Предупреждения адресного слоя присоединяются к предупреждениям цели: у одного вызова
/// обязана быть одна судьба, иначе часть диагностики глушится `--quiet`, а часть - нет.
fn with_addresses(
    input: &CompileInput<'_>,
    unit: Compilation,
    external_sources: ExternalSources,
    split: PortSplit,
    language: Language,
) -> Result<Output, Diagnostic> {
    unit.lower_for_target(split, !matches!(language, Language::C))?;

    apply_float_lowering(&unit.model, input.options, true)?;

    let default_env = AddressEnv::default();
    let mut resolution = crate::address_map::resolve_addresses(
        std::rc::Rc::clone(&unit.model),
        input.external,
        input.env.unwrap_or(&default_env),
    );
    let layout = if matches!(language, Language::C) {
        crate::address_map::AddressLayout::CHal(input.options.float_width)
    } else {
        crate::address_map::AddressLayout::StAt
    };
    resolution
        .diagnostics
        .extend(crate::address_map::physical_address_diagnostics(
            &unit.model,
            &resolution,
            layout,
        ));
    // Путь файла ставит тип, а не вызов: иначе `SE-052` придёт без координаты.
    if let Some(err) = pipeline::first_error(&resolution.diagnostics) {
        return Err(unit.stamp(err));
    }

    let mut hal_options = input.options.clone();
    hal_options.hal = true;
    hal_options.address_map = resolution.map;

    let mut output = unit.emit_texts(language, &hal_options)?;
    let mut warnings = external_sources.stamp(&unit, resolution.diagnostics);
    warnings.append(&mut output.warnings);
    output.warnings = warnings;
    Ok(output)
}

/// Цель `sv`: `float` понижается до понижения портов и всегда, без `--float-embedded`
/// (нативного float в синтезируемом RTL нет).
fn sv(input: &CompileInput<'_>, unit: Compilation) -> Result<Output, Diagnostic> {
    apply_float_lowering(&unit.model, input.options, false)?;
    unit.lower_for_target(PortSplit::ArraysOnly, false)?; // 0417: порт-массив
    unit.emit_texts(Language::SV, input.options)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Имена целей и их разбор - взаимно обратны.
    ///
    /// Тест против расхождения списка: имя, которое `parse` не принимает, делает цель
    /// недоступной CLI, а имя без цели - обещанием пустоты.
    #[test]
    fn target_names_round_trip() {
        for target in Target::ALL {
            assert_eq!(
                Target::parse(target.name()),
                Some(target),
                "цель {:?} не разбирается по своему имени",
                target
            );
        }
        assert_eq!(Target::ALL.len(), 7, "целей семь");
        assert!(
            Target::parse("plantuml").is_none(),
            "цели диаграмм среди целей нет"
        );
        assert!(Target::parse("verilog").is_none(), "чужое имя не цель");
    }

    /// Адреса потребляют ровно три цели.
    #[test]
    fn three_targets_consume_addresses() {
        let consuming: Vec<&str> = Target::ALL
            .into_iter()
            .filter(|t| t.consumes_addresses())
            .map(Target::name)
            .collect();
        assert_eq!(consuming, vec!["c-hal", "st-at", "sv-mmio"]);
    }

    #[test]
    fn lowered_port_usage_proves_unused_array_leaf_per_target() {
        let source = "const FIRST:u8:=0; in samples:[u8;2]; out result:u8; start Run { always { result:=samples[FIRST]; } ref Run; }";
        let options = GenerateOptions::default();
        let input = CompileInput::new("scenario.takt", source, &[], &options);
        for target in [Target::St, Target::Sv] {
            let output = compile_texts(target, &input).unwrap();
            for (name, expected) in [("samples_0", true), ("samples_1", false), ("result", true)] {
                let ports: Vec<_> = output
                    .port_usage
                    .iter()
                    .filter(|port| port.owner.as_deref() == Some("scenario") && port.name == name)
                    .collect();
                assert_eq!(ports.len(), 1, "{target:?} {name}");
                assert_eq!(ports[0].used, expected, "{target:?} {name}");
            }
        }
    }
}
