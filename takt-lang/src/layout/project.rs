//! Граф состава проекта, без требования завершённой семантики.
//!
//! Локальные пути сохранены. Объявление подключённого файла имеет ключ
//! `@<файл>/<путь>`, корень файла - `@<файл>`. Экземпляры используют один
//! лист объявления; путь экземпляра принадлежит навигации и трассе.
use std::collections::BTreeMap;

use super::{Graph, Implement, ROOT_PATH, graph, parent_path};
use crate::diagnostics::lang::keys;
use crate::diagnostics::{Diagnostic, FileTable, Location};
use crate::msg;
use crate::parser::ast::{ImportDefine, Model, ModelElement};
use crate::semantic::import::{memory, read_import_file};

#[path = "project_instances.rs"]
mod instances;

/// Точный адрес экземпляра из разрешённого дерева компилятора.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RuntimeSegment {
    /// Состояние-владелец.
    pub owner: String,
    /// Номер листа выражения, начиная с одного.
    pub step: usize,
    /// Разрешённое имя модели, а не отображаемый псевдоним.
    pub model: String,
}

type Bindings = BTreeMap<String, BTreeMap<String, String>>;

/// Граф с источниками: диапазоны каждого листа относятся к его файлу.
#[derive(Debug)]
pub struct ProjectGraph {
    root: String,
    pub(super) preview: bool,
    /// Адреса экземпляров из owning resolver; пусто у незавершённого AST preview.
    pub instance_paths: BTreeMap<String, Vec<RuntimeSegment>>,
    /// Листы и ссылки в общей адресации.
    pub graph: Graph,
    /// Состав источников, доступных без диска.
    pub sources: BTreeMap<String, String>,
    /// Ключ листа по исходный файл для диапазонов.
    pub origins: BTreeMap<String, String>,
}

struct FileGraph {
    graph: Graph,
    bindings: Bindings,
    executable: bool,
}

/// Путь объявления файла в общем графе; у входного файла прежние ключи.
pub fn sheet_path(root: &str, file: &str, path: &str) -> String {
    if file == root {
        path.to_string()
    } else if path == ROOT_PATH {
        format!("@{}", escape_file(file))
    } else {
        format!("@{}/{path}", escape_file(file))
    }
}

/// Собирает только достижимые импорты, не читая диск. Несуществующий импорт
/// и цикл дают ту же диагностику загрузчика, что и компиляция.
pub fn graph_of(
    root: &str,
    sources: &BTreeMap<String, String>,
) -> Result<ProjectGraph, Diagnostic> {
    let root = memory::key_of(root);
    let sources = canonical_sources(sources)?;
    check_name(root)?;
    let _memory = memory::install(sources.clone());
    let mut builder = Builder {
        root,
        sources: &sources,
        file_table: FileTable::new(root),
        files: BTreeMap::new(),
        order: Vec::new(),
        stack: Vec::new(),
    };
    builder.file(root, Location::Implicit)?;
    let mut result = ProjectGraph {
        root: root.to_string(),
        preview: false,
        instance_paths: BTreeMap::new(),
        graph: Graph::default(),
        sources: sources.clone(),
        origins: BTreeMap::new(),
    };
    for file in &builder.order {
        let mut found = builder
            .files
            .remove(file)
            .expect("файл построен до записи порядка");
        for sheet in &mut found.graph.sheets {
            let local = sheet.path.clone();
            sheet.path = sheet_path(root, file, &local);
            result.origins.insert(sheet.path.clone(), file.clone());
            if let Some(implementation) = &mut sheet.implements {
                resolve(implementation, &local, &found.bindings);
            }
            for node in &mut sheet.nodes {
                if let Some(implementation) = &mut node.implements {
                    resolve(implementation, &local, &found.bindings);
                }
            }
        }
        result.graph.sheets.extend(found.graph.sheets);
    }
    Ok(result)
}

fn check_name(name: &str) -> Result<(), Diagnostic> {
    if name.is_empty()
        || name.starts_with('/')
        || name.contains(['\\', ':'])
        || name
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(name_error());
    }
    Ok(())
}

fn name_error() -> Diagnostic {
    Diagnostic::error(Location::Implicit, msg!(keys::LAYOUT_PROJECT_NAME))
}

fn canonical_sources(
    sources: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, Diagnostic> {
    if sources.len() > 1024
        || sources
            .iter()
            .try_fold(0usize, |size, (name, text)| {
                size.checked_add(name.len())?.checked_add(text.len())
            })
            .is_none_or(|size| size > 8 * 1024 * 1024)
    {
        return Err(graph_limit());
    }
    let mut canonical = BTreeMap::new();
    for (name, source) in sources {
        let name = memory::key_of(name);
        check_name(name)?;
        if canonical.insert(name.to_string(), source.clone()).is_some() {
            return Err(name_error());
        }
    }
    Ok(canonical)
}

struct Builder<'a> {
    root: &'a str,
    sources: &'a BTreeMap<String, String>,
    file_table: FileTable,
    files: BTreeMap<String, FileGraph>,
    order: Vec<String>,
    stack: Vec<String>,
}

impl Builder<'_> {
    fn file(&mut self, file: &str, loc: Location) -> Result<(), Diagnostic> {
        self.build_file(file, loc)
            .map_err(|diagnostic| crate::pipeline::stamp_file(diagnostic, &self.file_table))
    }

    fn build_file(&mut self, file: &str, loc: Location) -> Result<(), Diagnostic> {
        if self.stack.iter().any(|name| name == file) {
            let mut chain = self.stack.clone();
            chain.push(file.to_string());
            return Err(Diagnostic::error(
                loc,
                msg!(keys::SE_013_IMPORT_CYCLE, chain = chain.join(" → ")),
            )
            .with_code("SE-013"));
        }
        if self.stack.len() >= 128 || self.files.len() >= 1024 {
            return Err(graph_limit());
        }
        if self.files.contains_key(file) {
            return Ok(());
        }
        let source = self.sources.get(file).ok_or_else(|| {
            Diagnostic::error(
                loc,
                msg!(keys::SE_013_IMPORT_FILE_NOT_FOUND, file = file, paths = "."),
            )
            .with_code("SE-013")
        })?;
        let file_no = self.file_table.add(file);
        let (ast, _) = crate::parse(source, file_no).map_err(|ds| {
            ds.into_iter()
                .next()
                .expect("разбор возвращает диагностику")
        })?;
        self.order.push(file.to_string());
        self.stack.push(file.to_string());
        let mut bindings = Bindings::new();
        self.scope(file, &ast, ROOT_PATH, &mut bindings)?;
        self.stack.pop();
        self.files.insert(
            file.to_string(),
            FileGraph {
                graph: graph(&ast, source),
                bindings,
                executable: ast
                    .elements
                    .iter()
                    .any(|e| matches!(e, ModelElement::State(_))),
            },
        );
        Ok(())
    }

    fn scope(
        &mut self,
        file: &str,
        model: &Model,
        path: &str,
        bindings: &mut Bindings,
    ) -> Result<(), Diagnostic> {
        let mut own = BTreeMap::new();
        for element in &model.elements {
            if let ModelElement::Model(child) = element
                && let Some(name) = &child.name
            {
                let child_path = super::join_path(path, &name.name);
                own.insert(name.name.clone(), sheet_path(self.root, file, &child_path));
                self.scope(file, child, &child_path, bindings)?;
            }
        }
        for element in &model.elements {
            let ModelElement::Import(import) = element else {
                continue;
            };
            let (import_path, loc) = match import {
                ImportDefine::Plain(p, l)
                | ImportDefine::GlobalSymbol(p, _, l)
                | ImportDefine::Rename(p, _, l) => (p, *l),
            };
            let parent = std::path::Path::new(file)
                .parent()
                .unwrap_or_else(|| std::path::Path::new("."));
            // Порядок - у semantic::tree: общие пути, затем каталог импортёра.
            let mut search = vec![".".to_string()];
            let parent = if parent.as_os_str().is_empty() {
                ".".to_string()
            } else {
                parent.to_string_lossy().into_owned()
            };
            if !search.contains(&parent) {
                search.push(parent);
            }
            let (_, target) = read_import_file(&search, import_path)?;
            self.file(&target, loc)?;
            let imported = &self.files[&target];
            let exports = &imported.bindings[ROOT_PATH];
            let selected: Vec<(String, String)> = match import {
                ImportDefine::Rename(_, symbols, _) => symbols
                    .iter()
                    .filter_map(|(name, alias)| {
                        exports.get(&name.name).map(|target| {
                            (alias.as_ref().unwrap_or(name).name.clone(), target.clone())
                        })
                    })
                    .collect(),
                ImportDefine::Plain(_, _) | ImportDefine::GlobalSymbol(_, _, _)
                    if !imported.executable =>
                {
                    exports
                        .iter()
                        .map(|(n, p)| (n.clone(), p.clone()))
                        .collect()
                }
                ImportDefine::Plain(_, _) => {
                    let stem = std::path::Path::new(&target)
                        .file_stem()
                        .unwrap_or_default()
                        .to_string_lossy();
                    vec![(
                        crate::semantic::naming::normalize_camelcase_name(&stem),
                        sheet_path(self.root, &target, ROOT_PATH),
                    )]
                }
                ImportDefine::GlobalSymbol(_, alias, _) => vec![(
                    alias.name.clone(),
                    sheet_path(self.root, &target, ROOT_PATH),
                )],
            };
            for (name, target) in selected {
                if own.insert(name.clone(), target).is_some() {
                    return Err(Diagnostic::declaration_error(
                        loc,
                        msg!(keys::SE_006_MODEL_ALREADY_DECLARED, name = name),
                    )
                    .with_code("SE-006"));
                }
            }
        }
        bindings.insert(path.to_string(), own);
        Ok(())
    }
}

fn resolve(implementation: &mut Implement, scope: &str, bindings: &Bindings) {
    match implementation {
        Implement::Model { name, path, .. } => {
            let mut current = Some(scope.to_string());
            *path = None;
            while let Some(at) = current {
                if let Some(target) = bindings.get(&at).and_then(|names| names.get(name)) {
                    *path = Some(target.clone());
                    break;
                }
                current = parent_path(&at);
            }
        }
        Implement::Chain(items) | Implement::Parallel(items) => {
            for item in items {
                resolve(item, scope, bindings);
            }
        }
        Implement::Group(inner) => resolve(inner, scope, bindings),
    }
}

/// Ключ объявления для записи экземпляра; суффикс композиции сохраняется.
pub fn definition_key(key: &str) -> String {
    let (owner, state) = key
        .split_once('#')
        .map_or((key, None), |(o, s)| (o, Some(s)));
    let owner = owner.split_once('~').map_or(owner, |(base, _)| base);
    state.map_or_else(|| owner.to_string(), |state| format!("{owner}#{state}"))
}

impl ProjectGraph {
    /// Разворачивает достижимые экземпляры в отдельные листы общего UI.
    /// Ключ содержит полный путь owner:step:model, поэтому повторное объявление
    /// имеет независимую раскладку. Несоставленный код остаётся конечным:
    /// рекурсивная ссылка не разворачивается повторно.
    pub fn instances(mut self) -> Result<Self, Diagnostic> {
        if let Some(resolved) = instances::resolved(&self)? {
            return Ok(resolved);
        }
        self.preview = true;
        let templates: BTreeMap<String, super::Sheet> = self
            .graph
            .sheets
            .into_iter()
            .map(|s| (s.path.clone(), s))
            .collect();
        let mut out = Vec::new();
        expand(
            ROOT_PATH,
            ROOT_PATH,
            &[],
            None,
            &templates,
            &mut Vec::new(),
            &mut out,
            &mut self.origins,
        )?;
        self.graph = Graph { sheets: out };
        Ok(self)
    }
}

fn graph_limit() -> Diagnostic {
    Diagnostic::error(
        Location::Implicit,
        msg!(keys::LAYOUT_PROJECT_LIMIT, limit = "1024; 8 MiB; 4096; 128"),
    )
}

#[allow(clippy::too_many_arguments)]
fn expand(
    definition: &str,
    key: &str,
    prefix: &[String],
    alias: Option<&str>,
    templates: &BTreeMap<String, super::Sheet>,
    stack: &mut Vec<String>,
    out: &mut Vec<super::Sheet>,
    origins: &mut BTreeMap<String, String>,
) -> Result<(), Diagnostic> {
    if out.len() >= 4096 || stack.len() >= 128 {
        return Err(graph_limit());
    }
    let Some(mut sheet) = templates.get(definition).cloned() else {
        return Ok(());
    };
    sheet.path = key.to_string();
    if let Some(alias) = alias {
        sheet.name = alias.to_string();
    }
    if let Some(origin) = origins.get(definition).cloned() {
        origins.insert(key.to_string(), origin);
    }
    let at = out.len();
    out.push(sheet.clone());
    stack.push(definition.to_string());
    if let Some(implementation) = &mut sheet.implements {
        expand_implement(
            implementation,
            crate::semantic::extend::MODEL_IMPLEMENT_STATE,
            &mut 0,
            prefix,
            templates,
            stack,
            out,
            origins,
        )?;
    }
    for node in &mut sheet.nodes {
        if let Some(implementation) = &mut node.implements {
            expand_implement(
                implementation,
                &node.name,
                &mut 0,
                prefix,
                templates,
                stack,
                out,
                origins,
            )?;
        }
    }
    stack.pop();
    out[at] = sheet;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn expand_implement(
    implementation: &mut Implement,
    owner: &str,
    step: &mut usize,
    prefix: &[String],
    templates: &BTreeMap<String, super::Sheet>,
    stack: &mut Vec<String>,
    out: &mut Vec<super::Sheet>,
    origins: &mut BTreeMap<String, String>,
) -> Result<(), Diagnostic> {
    match implementation {
        Implement::Model { name, path, .. } => {
            *step += 1;
            let Some(definition) = path.clone() else {
                return Ok(());
            };
            if stack.contains(&definition) {
                *path = None;
                return Ok(());
            }
            let mut prefix = prefix.to_vec();
            prefix.push(format!("{owner}:{}:{name}", *step));
            let key = format!("{definition}~{}", prefix.join("/"));
            expand(
                &definition,
                &key,
                &prefix,
                Some(name),
                templates,
                stack,
                out,
                origins,
            )?;
            *path = Some(key);
        }
        Implement::Chain(items) | Implement::Parallel(items) => {
            for item in items {
                expand_implement(item, owner, step, prefix, templates, stack, out, origins)?;
            }
        }
        Implement::Group(inner) => {
            expand_implement(inner, owner, step, prefix, templates, stack, out, origins)?;
        }
    }
    Ok(())
}

fn escape_file(file: &str) -> String {
    file.replace('%', "%25")
        .replace('~', "%7E")
        .replace('#', "%23")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(source: &str, files: &[(&str, &str)]) -> ProjectGraph {
        let mut files: BTreeMap<String, String> = files
            .iter()
            .map(|(n, s)| (n.to_string(), s.to_string()))
            .collect();
        files.insert("main.takt".to_string(), source.to_string());
        graph_of("main.takt", &files).unwrap()
    }

    fn model_path(implementation: &Option<Implement>) -> &str {
        let Some(Implement::Model {
            path: Some(path), ..
        }) = implementation
        else {
            panic!("ожидалась разрешённая модель: {implementation:?}");
        };
        path
    }

    #[test]
    fn library_models_are_resolved_without_a_synthetic_start() {
        let project = project(
            "import \"lib.takt\" as Library; start Run = Motor;",
            &[("lib.takt", "model Motor { start Idle; }")],
        );
        assert_eq!(
            model_path(&project.graph.sheets[0].nodes[0].implements),
            "@lib.takt/Motor"
        );
        assert!(
            project
                .graph
                .sheets
                .iter()
                .any(|s| s.path == "@lib.takt" && s.nodes.is_empty())
        );
        assert_eq!(project.origins["@lib.takt/Motor"], "lib.takt");
    }

    #[test]
    fn same_names_in_distinct_files_and_selection_aliases_do_not_collide() {
        let project = project(
            "import { Motor as Left } from \"left.takt\"; import { Motor as Right } from \"right.takt\"; start Run = Left | Right;",
            &[
                ("left.takt", "model Motor { start Idle; }"),
                ("right.takt", "model Motor { start Running; }"),
            ],
        );
        let Some(Implement::Parallel(items)) = &project.graph.sheets[0].nodes[0].implements else {
            panic!();
        };
        let paths: Vec<_> = items
            .iter()
            .map(|i| model_path(&Some(i.clone())).to_string())
            .collect();
        assert_eq!(paths, ["@left.takt/Motor", "@right.takt/Motor"]);
    }

    #[test]
    fn transitive_library_exports_and_nested_scopes_keep_definition_paths() {
        let project = project(
            "import \"outer.takt\"; start Run = Machine;",
            &[
                (
                    "outer.takt",
                    "import \"inner.takt\"; model Machine { start Run = Motor; }",
                ),
                ("inner.takt", "model Motor { start Idle; }"),
            ],
        );
        let sheet = project
            .graph
            .sheets
            .iter()
            .find(|s| s.path == "@outer.takt/Machine")
            .unwrap();
        assert_eq!(model_path(&sheet.nodes[0].implements), "@inner.takt/Motor");
    }

    #[test]
    fn executable_alias_uses_the_imported_root() {
        let project = project(
            "import \"boot.takt\" as Boot; start Run = Boot;",
            &[("boot.takt", "start Ready;")],
        );
        assert_eq!(
            model_path(&project.graph.sheets[0].nodes[0].implements),
            "@boot.takt"
        );
    }

    #[test]
    fn repeated_and_nested_instances_have_distinct_layout_keys() {
        let project = project("import { Machine as Left, Machine as Right } from \"lib.takt\"; start Run = Left | Right;", &[("lib.takt", "model Motor { start Idle; } model Machine { start Work = Motor; }")]).instances().unwrap();
        let paths: Vec<_> = project
            .graph
            .sheets
            .iter()
            .map(|s| s.path.as_str())
            .collect();
        assert_eq!(
            paths,
            [
                "/",
                "@lib.takt/Machine~Run:1:Right",
                "@lib.takt/Motor~Run:1:Right/Work:1:Motor",
                "@lib.takt/Machine~Run:2:Right",
                "@lib.takt/Motor~Run:2:Right/Work:1:Motor"
            ]
        );
        assert_eq!(project.graph.sheets[1].name, "Machine");
        assert_eq!(project.graph.sheets[3].name, "Machine");
        assert_eq!(
            definition_key("@lib.takt/Motor~Run:1:Left/Work:1:Motor#Move"),
            "@lib.takt/Motor#Move"
        );
    }

    #[test]
    fn repeated_file_import_is_read_once_and_local_shadowing_is_lexical() {
        let project = project(
            "import { Motor as A, Motor as B } from \"lib.takt\"; model Outer { model A { start Own; } start Run = A; } start Run = Outer;",
            &[("lib.takt", "model Motor { start Idle; }")],
        );
        assert_eq!(
            project
                .graph
                .sheets
                .iter()
                .filter(|s| s.path == "@lib.takt/Motor")
                .count(),
            1
        );
        let outer = project
            .graph
            .sheets
            .iter()
            .find(|s| s.path == "Outer")
            .unwrap();
        assert_eq!(model_path(&outer.nodes[0].implements), "Outer/A");
    }

    #[test]
    fn exponential_composition_fails_with_a_bounded_diagnostic() {
        let mut source = String::from("start Run = M0;\n");
        for index in 0..14 {
            source.push_str(&format!(
                "model M{index} {{ start Run = M{} | M{}; }}\n",
                index + 1,
                index + 1
            ));
        }
        source.push_str("model M14 { start Idle; }");
        let error = project(&source, &[])
            .instances()
            .expect_err("развёртка ограничена");
        assert!(error.message.contains("4096"), "{error:?}");
        assert_eq!(
            project("start Ready;", &[])
                .instances()
                .unwrap()
                .graph
                .sheets
                .len(),
            1,
            "ошибка не загрязняет следующий запрос"
        );
    }

    #[test]
    fn memory_graph_does_not_read_an_existing_absolute_disk_import() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("secret.takt");
        std::fs::write(&path, "model Secret { start Hidden; }").unwrap();
        let source = format!("import \"{}\"; start Run;", path.display());
        let files = [("main.takt".to_string(), source)].into_iter().collect();
        let error = graph_of("main.takt", &files).expect_err("нет доступа к диску");
        assert_eq!(error.code.as_deref(), Some("SE-013"));
        assert!(
            !memory::active(),
            "страж источников освобождён после отказа"
        );
    }

    #[test]
    fn unsafe_or_ambiguous_source_names_are_rejected() {
        for name in [
            "../lib.takt",
            "/tmp/lib.takt",
            "sub/../lib.takt",
            "C:\\lib.takt",
            "sub//lib.takt",
        ] {
            let files = [
                ("main.takt".to_string(), "start Run;".to_string()),
                (name.to_string(), String::new()),
            ]
            .into_iter()
            .collect();
            assert!(graph_of("main.takt", &files).is_err(), "{name}");
        }
        let files = [
            ("main.takt".to_string(), "start Run;".to_string()),
            ("lib.takt".to_string(), String::new()),
            ("./lib.takt".to_string(), String::new()),
        ]
        .into_iter()
        .collect();
        assert!(graph_of("main.takt", &files).is_err());
        assert_ne!(
            sheet_path("main.takt", "a~x.takt", "Motor"),
            sheet_path("main.takt", "a%7Ex.takt", "Motor")
        );
        assert_eq!(
            definition_key(&sheet_path("main.takt", "a~x.takt", "Motor")),
            "@a%7Ex.takt/Motor"
        );
    }

    #[test]
    fn aggregate_source_bytes_are_bounded_before_recursive_loading() {
        let files = [("main.takt".to_string(), " ".repeat(8 * 1024 * 1024 + 1))]
            .into_iter()
            .collect();
        assert!(graph_of("main.takt", &files).is_err());
        assert!(project("start Run;", &[]).instances().is_ok());
    }

    #[test]
    fn ambiguous_relative_import_uses_the_same_search_order_as_the_compiler() {
        let project = project(
            "import \"sub/entry.takt\"; start Run = Machine;",
            &[
                (
                    "sub/entry.takt",
                    "import \"motor.takt\"; model Machine { start Run = RootMotor; }",
                ),
                ("motor.takt", "model RootMotor { start Idle; }"),
                ("sub/motor.takt", "model OtherMotor { start Wrong; }"),
            ],
        );
        assert!(
            project
                .graph
                .sheets
                .iter()
                .any(|sheet| sheet.path == "@motor.takt/RootMotor")
        );
        assert!(
            !project
                .graph
                .sheets
                .iter()
                .any(|sheet| sheet.path.starts_with("@sub/motor.takt"))
        );
        let instances = project.instances().unwrap();
        assert!(instances.instance_paths.values().any(|path| {
            path.last()
                .is_some_and(|segment| segment.model == "RootMotor")
        }));
    }

    #[test]
    fn a_single_library_declaration_is_not_its_same_span_file_root() {
        let graph = project(
            "import { Motor as Drive } from \"lib.takt\"; start Run=Drive;",
            &[("lib.takt", "model Motor { start Idle; }")],
        );
        let file_root = graph
            .graph
            .sheets
            .iter()
            .find(|sheet| sheet.path == "@lib.takt")
            .unwrap();
        let motor = graph
            .graph
            .sheets
            .iter()
            .find(|sheet| sheet.path == "@lib.takt/Motor")
            .unwrap();
        assert_eq!(file_root.loc, motor.loc, "различающий совпадающий диапазон");
        assert!(file_root.name_loc.is_none());
        assert!(motor.name_loc.is_some());
        let expanded = graph.instances().unwrap();
        let motor = expanded
            .graph
            .sheets
            .iter()
            .find(|sheet| sheet.path.starts_with("@lib.takt/Motor~"))
            .unwrap();
        assert_eq!(motor.nodes.len(), 1);
        assert_eq!(motor.nodes[0].name, "Idle");
    }

    #[test]
    fn child_parse_error_keeps_its_owning_file_number_and_exact_path() {
        let child = "\n\n\n\nmodel Broken { start Idle {";
        let sources = [
            (
                "main.takt".into(),
                "import \"left/motor.takt\"; import \"right/motor.takt\"; start Run;".into(),
            ),
            (
                "left/motor.takt".into(),
                "model Good { start Idle; }".into(),
            ),
            ("right/motor.takt".into(), child.into()),
        ]
        .into_iter()
        .collect();
        let diagnostic = graph_of("main.takt", &sources).unwrap_err();
        assert_eq!(diagnostic.file.as_deref(), Some("right/motor.takt"));
        let Location::Source(number, begin, end) = diagnostic.loc else {
            panic!("{diagnostic:?}");
        };
        assert_eq!(number, 2, "корень 0, первый ребёнок 1, второй 2");
        let expected = crate::parse(child, 2).unwrap_err().remove(0);
        assert_eq!(diagnostic.loc, expected.loc);
        assert!(begin <= end && end as usize <= child.len());
        assert!(!memory::active(), "источники не остаются после отказа");
    }

    #[test]
    fn nested_missing_import_is_stamped_with_the_importing_child() {
        let child = "\n\n\nimport \"missing.takt\"; model Good { start Idle; }";
        let sources = [
            (
                "main.takt".into(),
                "import \"sub/motor.takt\"; start Run;".into(),
            ),
            ("sub/motor.takt".into(), child.into()),
        ]
        .into_iter()
        .collect();
        let diagnostic = graph_of("main.takt", &sources).unwrap_err();
        assert_eq!(diagnostic.file.as_deref(), Some("sub/motor.takt"));
        assert!(matches!(diagnostic.loc, Location::Source(1, ..)));
        assert_eq!(diagnostic.code.as_deref(), Some("SE-013"));
    }

    #[test]
    fn missing_import_and_cycle_are_explicit_failures() {
        let files = [(
            "main.takt".into(),
            "import \"missing.takt\"; start Run;".into(),
        )]
        .into_iter()
        .collect();
        assert_eq!(
            graph_of("main.takt", &files).err().unwrap().code.as_deref(),
            Some("SE-013")
        );
        let files = [
            ("main.takt".into(), "import \"lib.takt\"; start Run;".into()),
            ("lib.takt".into(), "import \"main.takt\";".into()),
        ]
        .into_iter()
        .collect();
        assert_eq!(
            graph_of("main.takt", &files).err().unwrap().code.as_deref(),
            Some("SE-013")
        );
    }
}
