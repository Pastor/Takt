//! Экземпляры общего UI по identity разрешённого дерева. AST даёт форму и
//! подписи; FileTable и позиции объявлений связывают её с настоящими ModelNode.
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use super::{ProjectGraph, RuntimeSegment, graph_limit};
use crate::diagnostics::{Diagnostic, FileTable, Location};
use crate::layout::{Graph, Implement, Sheet};
use crate::semantic::{ModelNode, StateNode, extend::Extend, import::memory};

type Model = Rc<RefCell<ModelNode>>;

pub(super) fn resolved(project: &ProjectGraph) -> Result<Option<ProjectGraph>, Diagnostic> {
    let _memory = memory::install(project.sources.clone());
    let mut files = FileTable::new(&project.root);
    let Some(source) = project.sources.get(&project.root) else {
        return Ok(None);
    };
    let Ok((ast, _)) = crate::parse(source, 0) else {
        return Ok(None);
    };
    let Ok(root) = crate::semantic::tree::construct_model_with_files(
        &ast,
        None,
        &[".".to_string()],
        &mut files,
        false,
    ) else {
        return Ok(None);
    };
    let mut builder = Instances {
        project,
        files,
        out: Graph::default(),
        origins: BTreeMap::new(),
        paths: BTreeMap::new(),
        stack: Vec::new(),
    };
    builder.model(&root, &[])?;
    Ok(Some(ProjectGraph {
        root: project.root.clone(),
        preview: false,
        graph: builder.out,
        sources: project.sources.clone(),
        origins: builder.origins,
        instance_paths: builder.paths,
    }))
}

struct Instances<'a> {
    project: &'a ProjectGraph,
    files: FileTable,
    out: Graph,
    origins: BTreeMap<String, String>,
    paths: BTreeMap<String, Vec<RuntimeSegment>>,
    stack: Vec<usize>,
}

impl Instances<'_> {
    fn template(&self, model: &ModelNode) -> Option<(&Sheet, &str)> {
        let Location::Source(file, start, end) = model.loc else {
            return None;
        };
        let file = self.files.path(file as u64)?;
        self.project.graph.sheets.iter().find_map(|sheet| {
            let origin = self.project.origins.get(&sheet.path)?;
            if origin != file {
                return None;
            }
            // У единственного объявления и корня библиотеки может совпасть весь
            // диапазон файла. Позиция имени отличает объявление от обёртки;
            // переименование импорта её не меняет.
            let same_name = match (sheet.name_loc, model.name_loc) {
                (None, None) => true,
                (Some(left), Some(right)) => same_offsets(left, right),
                _ => false,
            };
            (same_name && matches!(sheet.loc, Location::Source(_, s, e) if s == start && e == end))
                .then_some((sheet, file))
        })
    }

    fn model(&mut self, model: &Model, prefix: &[RuntimeSegment]) -> Result<String, Diagnostic> {
        if self.out.sheets.len() >= 4096 || self.stack.len() >= 128 {
            return Err(graph_limit());
        }
        let identity = Rc::as_ptr(model) as usize;
        if self.stack.contains(&identity) {
            return Err(graph_limit());
        }
        let node = model.borrow();
        let Some((template, file)) = self.template(&node) else {
            return Err(origin_error());
        };
        let mut sheet = template.clone();
        let key = if prefix.is_empty() {
            "/".to_string()
        } else {
            format!(
                "{}~{}",
                sheet.path,
                prefix
                    .iter()
                    .map(|p| format!("{}:{}:{}", p.owner, p.step, p.model))
                    .collect::<Vec<_>>()
                    .join("/")
            )
        };
        self.origins.insert(key.clone(), file.to_string());
        self.paths.insert(key.clone(), prefix.to_vec());
        sheet.path = key.clone();
        let at = self.out.sheets.len();
        self.out.sheets.push(sheet.clone());
        self.stack.push(identity);
        if let Some(implementation) = &mut sheet.implements {
            let owner = crate::semantic::extend::MODEL_IMPLEMENT_STATE;
            let Some(StateNode::Implement { implements, .. }) = node.states.get(owner) else {
                return Err(origin_error());
            };
            self.implementation(implementation, implements, owner, prefix)?;
        }
        for state in &mut sheet.nodes {
            if let Some(implementation) = &mut state.implements {
                let Some(StateNode::Implement { implements, .. }) = node.states.get(&state.name)
                else {
                    return Err(origin_error());
                };
                self.implementation(implementation, implements, &state.name, prefix)?;
            }
        }
        self.stack.pop();
        self.out.sheets[at] = sheet;
        Ok(key)
    }

    fn implementation(
        &mut self,
        ast: &mut Implement,
        resolved: &Extend,
        owner: &str,
        prefix: &[RuntimeSegment],
    ) -> Result<(), Diagnostic> {
        let mut leaves = Vec::new();
        collect(resolved, &mut leaves);
        let mut at = 0;
        self.rebind(ast, &leaves, &mut at, owner, prefix)?;
        if at != leaves.len() {
            return Err(origin_error());
        }
        Ok(())
    }

    fn rebind(
        &mut self,
        ast: &mut Implement,
        leaves: &[(Model, Location)],
        at: &mut usize,
        owner: &str,
        prefix: &[RuntimeSegment],
    ) -> Result<(), Diagnostic> {
        match ast {
            Implement::Model { path, loc, .. } => {
                let Some((model, use_site)) = leaves.get(*at) else {
                    return Err(origin_error());
                };
                if !same_offsets(*loc, *use_site) {
                    return Err(origin_error());
                }
                *at += 1;
                let mut prefix = prefix.to_vec();
                prefix.push(RuntimeSegment {
                    owner: owner.to_string(),
                    step: *at,
                    model: model.borrow().name.clone().unwrap_or_default(),
                });
                *path = Some(self.model(model, &prefix)?);
            }
            Implement::Chain(items) | Implement::Parallel(items) => {
                for item in items {
                    self.rebind(item, leaves, at, owner, prefix)?;
                }
            }
            Implement::Group(inner) => self.rebind(inner, leaves, at, owner, prefix)?,
        }
        Ok(())
    }
}

fn same_offsets(left: Location, right: Location) -> bool {
    matches!((left, right), (Location::Source(_, ls, le), Location::Source(_, rs, re)) if ls == rs && le == re)
}

fn collect(implementation: &Extend, leaves: &mut Vec<(Model, Location)>) {
    match implementation {
        Extend::Model(model, loc, _) => leaves.push((model.clone(), *loc)),
        Extend::Concatenation(items) | Extend::Parallel(items) => {
            for item in items {
                collect(item, leaves);
            }
        }
        Extend::Parentless(inner) => collect(inner, leaves),
        Extend::None | Extend::Unresolved(_) => {}
    }
}

fn origin_error() -> Diagnostic {
    Diagnostic::error(
        Location::Implicit,
        crate::msg!(crate::diagnostics::lang::keys::LAYOUT_PROJECT_ORIGIN),
    )
}
