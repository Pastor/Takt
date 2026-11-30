//! Разбор аргументов подкоманды `taktc verify`.
//!
//! Разбор живёт в библиотеке, а бинарник держит тонкий диспетчер. Тесты разбора - при
//! потребителе.

use crate::VerifyScope;
use crate::address_map::split_include_dirs;
use crate::diagnostics::lang::keys;
use crate::msg;
use crate::verification::dot::{GraphKind, parse_graph_kind};

/// Опции подкоманды `verify`.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct VerifyOptions {
    /// Путь к проверяемому `.takt`-файлу.
    pub input_file: String,
    /// Директории поиска файлов `import`.
    pub include_dirs: Vec<String>,
    /// Свойство из командной строки (`--property "G (Fault -> F Idle)"`).
    ///
    /// `None` - проверяются все формулы `: [LTL] φ;`, объявленные в файле.
    pub property: Option<String>,
    /// Печатать трассу конвейера (Крипке, автомат `¬φ`, произведение).
    pub trace: bool,
    /// Печатать версионированный JSON-отчёт вместо текста.
    pub json: bool,
    /// Область проверки: `file` (умолчание) - модели своего файла, `all` - включая
    /// импортированные.
    pub scope: VerifyScope,
    /// Выгрузить граф верификации в DOT вместо проверки.
    pub emit_graph: Option<GraphKind>,
}

/// Разбирает значение флага `--scope`.
///
/// Негодное значение - отказ, а не молчаливое умолчание: `--scope al` иначе проверял бы
/// свой файл, отчитавшись "все держатся", и пользователь считал бы, что импорты тоже
/// проверены.
fn parse_scope(value: &str) -> Result<VerifyScope, String> {
    match value {
        "file" => Ok(VerifyScope::File),
        "all" => Ok(VerifyScope::All),
        other => Err(msg!(keys::CLI_VERIFY_UNKNOWN_SCOPE, value = other)),
    }
}

/// Задаёт проверяемое свойство, отвергая повтор флага.
///
/// Второй `--property` молча затирал бы первый, и `taktc verify -p "F Done" -p "G Idle"
/// m.takt` отчитался бы "проверено свойств: 1; все держатся" - про первую формулу
/// пользователь узнал бы только из исходников. Отказ по тому же правилу, что и для
/// второго файла.
fn set_property(options: &mut VerifyOptions, value: &str) -> Result<(), String> {
    if let Some(first) = &options.property {
        return Err(msg!(
            keys::CLI_VERIFY_PROPERTY_TWICE,
            first = first,
            second = value
        ));
    }
    options.property = Some(value.to_string());
    Ok(())
}

/// Разбирает аргументы подкоманды `verify`.
///
/// Принимает слайс без имени программы и без `"verify"` в начале.
pub fn parse_verify_args(args: &[String]) -> Result<VerifyOptions, String> {
    let mut options = VerifyOptions::default();
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "--property" | "-p" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| msg!(keys::CLI_VERIFY_PROPERTY_NEEDS_VALUE, flag = arg))?;
                set_property(&mut options, value)?;
            }
            "--trace" => options.trace = true,
            "--json" => options.json = true,
            "--emit-graph" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| msg!(keys::CLI_VERIFY_EMIT_GRAPH_NEEDS_VALUE, flag = arg))?;
                options.emit_graph = Some(parse_graph_kind(value)?);
            }
            "--scope" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| msg!(keys::CLI_VERIFY_SCOPE_NEEDS_VALUE, flag = arg))?;
                options.scope = parse_scope(value)?;
            }
            "--include-dirs" | "-I" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| msg!(keys::CLI_VERIFY_FLAG_NEEDS_VALUE, flag = arg))?;
                options.include_dirs.extend(split_include_dirs(value));
            }
            other if other.starts_with("--property=") => {
                set_property(&mut options, &other["--property=".len()..])?;
            }
            other if other.starts_with("--scope=") => {
                options.scope = parse_scope(&other["--scope=".len()..])?;
            }
            other if other.starts_with("--emit-graph=") => {
                options.emit_graph = Some(parse_graph_kind(&other["--emit-graph=".len()..])?);
            }
            // Слитная форма `-I/путь` - как в подкоманде compile.
            other if other.starts_with("-I") && other.len() > 2 => {
                options.include_dirs.extend(split_include_dirs(&other[2..]));
            }
            other if other.starts_with('-') => {
                return Err(msg!(keys::CLI_UNKNOWN_FLAG, flag = other));
            }
            other => {
                if !options.input_file.is_empty() {
                    return Err(msg!(keys::CLI_VERIFY_ONE_FILE, arg = other));
                }
                options.input_file = other.to_string();
            }
        }
        i += 1;
    }
    if options.input_file.is_empty() {
        return Err(msg!(keys::CLI_VERIFY_NO_FILE));
    }
    if options.json && (options.trace || options.emit_graph.is_some()) {
        return Err(msg!(keys::CLI_VERIFY_JSON_CONFLICT));
    }
    Ok(options)
}
