//! Definition navigation uses identifier identities, never enclosing declaration spans.
use super::*;
use crate::parser::ast;
use crate::semantic::usages::{SymbolKind, UsageTable, collect_usages};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
mod fields;
use fields::{expression_type, field_target};

struct Files<'a> {
    paths: &'a [String],
    overlays: &'a BTreeMap<String, String>,
}

impl Files<'_> {
    fn read(&self, path: &str) -> Option<String> {
        self.overlays
            .get(path)
            .cloned()
            .or_else(|| {
                let canonical = Path::new(path).canonicalize().ok();
                self.overlays
                    .iter()
                    .find(|(candidate, _)| {
                        canonical.is_some() && Path::new(candidate).canonicalize().ok() == canonical
                    })
                    .map(|(_, text)| text.clone())
            })
            .or_else(|| std::fs::read_to_string(path).ok())
    }
}

struct Document {
    path: String,
    text: String,
    ast: ast::Model,
    table: UsageTable,
}

struct Target {
    path: String,
    start: usize,
    end: usize,
}

impl Document {
    fn new(path: &str, text: &str) -> Option<Self> {
        let (ast, _) = crate::parse(text, 0).ok()?;
        let table = collect_usages(&ast);
        Some(Self {
            path: path.into(),
            text: text.into(),
            ast,
            table,
        })
    }

    fn target(&self, start: u32, end: u32) -> Target {
        Target {
            path: self.path.clone(),
            start: start as usize,
            end: end as usize,
        }
    }

    /// A declaration library has no executable root; nested models are exports.
    fn declarations_only(&self) -> bool {
        self.ast.implements.is_none()
            && !self
                .ast
                .elements
                .iter()
                .any(|element| matches!(element, ast::ModelElement::State(_)))
    }
}

pub(super) fn definition_at(
    path: &str,
    source: &str,
    position: Position,
    paths: &[String],
) -> Option<Location> {
    goto_with_overlays(path, source, position, paths, &BTreeMap::new())
}

/// Definition for an LSP document snapshot, with overlays of open imported files.
pub fn goto_with_overlays(
    path: &str,
    source: &str,
    position: Position,
    paths: &[String],
    overlays: &BTreeMap<String, String>,
) -> Option<Location> {
    let files = Files { paths, overlays };
    let doc = Document::new(path, source)?;
    let offset = position_to_offset(source, position)?;
    let target = resolve(&doc, offset, &files, &mut BTreeSet::new())?;
    let (uri, text) = if target.path == path {
        (String::new(), source.to_string())
    } else {
        let text = files.read(&target.path)?;
        let absolute = Path::new(&target.path).canonicalize().ok()?;
        let uri = file_uri(&absolute);
        (uri, text)
    };
    Some(Location {
        uri,
        range: offset_to_range(&text, target.start, target.end),
    })
}

/// Semantic targets for one immutable editor snapshot. Suitable for background caches.
pub fn definitions_at(path: &str, source: &str, paths: &[String]) -> Vec<(Range, Location)> {
    definitions_with_overlays(path, source, paths, &BTreeMap::new())
}

/// The overlay contains current editor buffers, including unsaved imported documents.
pub fn definitions_with_overlays(
    path: &str,
    source: &str,
    paths: &[String],
    overlays: &BTreeMap<String, String>,
) -> Vec<(Range, Location)> {
    let files = Files { paths, overlays };
    let Some(doc) = Document::new(path, source) else {
        return Vec::new();
    };
    let mut ranges: BTreeSet<(u32, u32)> = doc
        .table
        .usages()
        .iter()
        .map(|u| (u.start, u.end))
        .chain(doc.table.unresolved().iter().map(|u| (u.start, u.end)))
        .chain(doc.table.navigation_refs.iter().map(|u| (u.start, u.end)))
        .chain(
            doc.table
                .field_uses
                .iter()
                .filter_map(|(_, member)| name_range(member.loc)),
        )
        .collect();
    fn add_imports(model: &ast::Model, ranges: &mut BTreeSet<(u32, u32)>) {
        for item in &model.elements {
            match item {
                ast::ModelElement::Import(import) => {
                    let loc = match import_path(import) {
                        ast::ImportPath::Filename(s) => s.loc,
                        ast::ImportPath::Path(p) => p.loc,
                    };
                    if let Some(range) = name_range(loc) {
                        ranges.insert(range);
                    }
                }
                ast::ModelElement::Model(child) => add_imports(child, ranges),
                _ => {}
            }
        }
    }
    add_imports(&doc.ast, &mut ranges);
    ranges
        .into_iter()
        .filter_map(|(start, end)| {
            let target = resolve(&doc, start as usize, &files, &mut BTreeSet::new())?;
            let (uri, text) = if target.path == path {
                (String::new(), source.to_string())
            } else {
                (
                    file_uri(&Path::new(&target.path).canonicalize().ok()?),
                    files.read(&target.path)?,
                )
            };
            Some((
                offset_to_range(source, start as usize, end as usize),
                Location {
                    uri,
                    range: offset_to_range(&text, target.start, target.end),
                },
            ))
        })
        .collect()
}

fn name_range(loc: DiagLoc) -> Option<(u32, u32)> {
    match loc {
        DiagLoc::Source(_, start, end) => Some((start, end)),
        _ => None,
    }
}

fn covers(loc: DiagLoc, offset: usize) -> bool {
    name_range(loc).is_some_and(|(start, end)| start as usize <= offset && offset < end as usize)
}

/// Imports visible at this position, including imports in containing models only.
fn imports_at<'a>(model: &'a ast::Model, offset: usize, out: &mut Vec<&'a ast::ImportDefine>) {
    for item in &model.elements {
        match item {
            ast::ModelElement::Import(import) => out.push(import),
            ast::ModelElement::Model(child) if covers(child.loc, offset) => {
                imports_at(child, offset, out)
            }
            _ => {}
        }
    }
}

fn imported_document(
    doc: &Document,
    import: &ast::ImportDefine,
    files: &Files<'_>,
) -> Option<Document> {
    let path = import_path(import);
    let mut search = files.paths.to_vec();
    let dir = Path::new(&doc.path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    search.push(dir.to_string_lossy().into_owned());
    let (_, path) = semantic::import::read_import_file(&search, path).ok()?;
    Document::new(&path, &files.read(&path)?)
}

fn import_path(import: &ast::ImportDefine) -> &ast::ImportPath {
    match import {
        ast::ImportDefine::Plain(path, _)
        | ast::ImportDefine::GlobalSymbol(path, _, _)
        | ast::ImportDefine::Rename(path, _, _) => path,
    }
}

fn resolve(
    doc: &Document,
    offset: usize,
    files: &Files<'_>,
    seen: &mut BTreeSet<(String, usize)>,
) -> Option<Target> {
    if seen.len() > 128 || !seen.insert((doc.path.clone(), offset)) {
        return None;
    }
    let mut imports = Vec::new();
    imports_at(&doc.ast, offset, &mut imports);
    let expected = doc
        .table
        .navigation_spaces
        .iter()
        .find(|&&(start, end, _)| start as usize <= offset && offset < end as usize)
        .map(|&(_, _, kind)| kind);
    for import in &imports {
        if let ast::ImportDefine::Rename(_, names, _) = import {
            for (original, alias) in names {
                if alias.is_some() && covers(original.loc, offset) {
                    let target = imported_document(doc, import, files)?;
                    return exported(&target, &original.name, None, true, files, seen);
                }
            }
        }
        let path_loc = match import_path(import) {
            ast::ImportPath::Filename(s) => s.loc,
            ast::ImportPath::Path(p) => p.loc,
        };
        if covers(path_loc, offset) {
            let target = imported_document(doc, import, files)?;
            return Some(model_target(&target));
        }
    }
    if let Some(usage) = doc.table.usage_at(offset).or_else(|| {
        doc.table
            .navigation_refs
            .iter()
            .find(|u| u.start as usize <= offset && offset < u.end as usize)
    }) {
        let decl = doc.table.declaration_of(usage.symbol)?;
        if usage.symbol_kind != SymbolKind::Imported {
            // A global import alias names the imported root model.
            for import in &imports {
                if let ast::ImportDefine::GlobalSymbol(_, alias, _) = import
                    && name_range(alias.loc).is_some_and(|(start, _)| start == decl.start)
                {
                    let target = imported_document(doc, import, files)?;
                    return Some(model_target(&target));
                }
            }
            return Some(doc.target(decl.start, decl.end));
        }
        for import in &imports {
            if let ast::ImportDefine::Rename(_, names, _) = import {
                for (original, alias) in names {
                    let binding = alias.as_ref().unwrap_or(original);
                    if name_range(binding.loc).is_some_and(|(start, _)| start == decl.start) {
                        let target = imported_document(doc, import, files)?;
                        return exported(&target, &original.name, None, true, files, seen);
                    }
                }
            }
        }
        return None;
    }
    if let Some(name) = doc.table.unresolved_at(offset) {
        let mut targets = Vec::new();
        for import in imports {
            let Some(target) = imported_document(doc, import, files) else {
                continue;
            };
            // Whole libraries expose declarations, including models. Executable files
            // keep their root model; selective bindings were resolved above.
            if matches!(import, ast::ImportDefine::Rename(..)) {
                continue;
            }
            if let Some(found) = exported(
                &target,
                &name.name,
                expected,
                false,
                files,
                &mut seen.clone(),
            ) {
                targets.push(found);
            } else if matches!(import, ast::ImportDefine::Plain(..)) && !target.declarations_only()
            {
                let stem = Path::new(&target.path).file_stem()?.to_str()?;
                let model_name = semantic::naming::normalize_camelcase_name(stem);
                if name.name == model_name {
                    targets.push(model_target(&target));
                }
            }
        }
        targets.sort_by(|a, b| (&a.path, a.start).cmp(&(&b.path, b.start)));
        targets.dedup_by(|a, b| a.path == b.path && a.start == b.start);
        return (targets.len() == 1).then(|| targets.remove(0));
    }
    for (base, member) in &doc.table.field_uses {
        if covers(member.loc, offset) {
            let (owner, ty) = expression_type(doc, base, files, seen)?;
            return field_target(&owner, &ty, &member.name, files, seen).map(|(target, _)| target);
        }
    }
    None
}

fn exported(
    doc: &Document,
    name: &str,
    expected: Option<SymbolKind>,
    selective: bool,
    files: &Files<'_>,
    seen: &mut BTreeSet<(String, usize)>,
) -> Option<Target> {
    if seen.len() > 128 || !seen.insert((format!("{}\0{name}", doc.path), usize::MAX)) {
        return None;
    }
    let mut candidates = Vec::new();
    for element in &doc.ast.elements {
        let (id, kind) = match element {
            ast::ModelElement::Variable(v) => (
                match &**v {
                    ast::VariableDefine::Variable { name, .. }
                    | ast::VariableDefine::Constant { name, .. }
                    | ast::VariableDefine::Port { name, .. }
                    | ast::VariableDefine::Parameter { name, .. } => name.as_ref(),
                },
                SymbolKind::Variable,
            ),
            ast::ModelElement::Struct(s) => (s.name.as_ref(), SymbolKind::TypeAlias),
            ast::ModelElement::Type(t) => (Some(&t.name), SymbolKind::TypeAlias),
            ast::ModelElement::Enum(e) => (e.name.as_ref(), SymbolKind::TypeAlias),
            ast::ModelElement::Function(f) => (f.name.as_ref(), SymbolKind::Function),
            ast::ModelElement::Condition(c) if selective || doc.declarations_only() => {
                (c.name.as_ref(), SymbolKind::Condition)
            }
            ast::ModelElement::Model(m) if selective || doc.declarations_only() => {
                (m.name.as_ref(), SymbolKind::Model)
            }
            _ => continue,
        };
        if let Some(id) = id
            && id.name == name
            && expected.is_none_or(|want| {
                want == kind || want == SymbolKind::Variable && kind == SymbolKind::Condition
            })
        {
            let (start, _) = name_range(id.loc)?;
            let priority = match kind {
                SymbolKind::Model => 0,
                SymbolKind::TypeAlias => 1,
                SymbolKind::Variable => 2,
                _ => 3,
            };
            candidates.push((priority, start));
        }
    }
    // Selective imports use the compiler's category priority; plain adoption keeps
    // separate namespaces, so the use-site namespace is authoritative.
    candidates.sort();
    if let Some(&(_, start)) = candidates.first() {
        return resolve(doc, start as usize, files, seen);
    }
    let mut inherited = Vec::new();
    for item in &doc.ast.elements {
        let ast::ModelElement::Import(import) = item else {
            continue;
        };
        if let ast::ImportDefine::Rename(_, names, _) = import {
            for (original, alias) in names {
                let binding = alias.as_ref().unwrap_or(original);
                if binding.name == name
                    && let Some((start, _)) = name_range(binding.loc)
                    && let Some(target) = resolve(doc, start as usize, files, &mut seen.clone())
                {
                    inherited.push(target);
                }
            }
        } else if let Some(imported) = imported_document(doc, import, files) {
            let model_name = match import {
                ast::ImportDefine::GlobalSymbol(_, alias, _) => Some(alias.name.clone()),
                ast::ImportDefine::Plain(..) => Path::new(&imported.path)
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .map(semantic::naming::normalize_camelcase_name),
                ast::ImportDefine::Rename(..) => None,
            };
            if !imported.declarations_only()
                && model_name.as_deref() == Some(name)
                && expected.is_none_or(|kind| kind == SymbolKind::Model)
            {
                inherited.push(model_target(&imported));
            } else if let Some(target) =
                exported(&imported, name, expected, false, files, &mut seen.clone())
            {
                inherited.push(target);
            }
        }
    }
    inherited.sort_by(|a, b| (&a.path, a.start).cmp(&(&b.path, b.start)));
    inherited.dedup_by(|a, b| a.path == b.path && a.start == b.start);
    (inherited.len() == 1).then(|| inherited.remove(0))
}

fn file_uri(path: &Path) -> String {
    let mut uri = String::from("file://");
    for byte in path.to_string_lossy().bytes() {
        if byte.is_ascii_alphanumeric() || b"/-._~:".contains(&byte) {
            uri.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(uri, "%{byte:02X}");
        }
    }
    uri
}

fn model_target(doc: &Document) -> Target {
    let (start, _) = name_range(doc.ast.loc).unwrap_or((0, 0));
    doc.target(start, start)
}
