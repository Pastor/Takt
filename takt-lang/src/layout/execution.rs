//! Статический порядок экземпляров и возможные доступы, без изменения исполнения.
//!
//! Все состояния/ветви учитываются консервативно. Номер - обход дерева, а не
//! обещание исполнить все строки за такт. `when` сохраняет состояния и шаги цепочек.
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use crate::semantic::extend::Extend;
use crate::semantic::{ModelNode, StateNode, VariableNode};
use serde::Serialize;

mod access;

type Model = Rc<RefCell<ModelNode>>;
type Environment = BTreeMap<usize, String>;

/// Адрес в той же форме, что у трассы симулятора.
#[derive(Clone, Debug, Serialize)]
pub struct Segment {
    owner: String,
    step: usize,
    model: String,
}

/// Условие активности: состояние либо активный шаг цепочки.
#[derive(Clone, Debug, Serialize)]
pub struct Gate {
    kind: &'static str,
    owner: String,
    value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    first: Option<usize>,
}

/// Возможные доступы одного экземпляра (все состояния и ветви).
#[derive(Default, Debug, Serialize)]
pub struct Instance {
    id: String,
    path: Vec<Segment>,
    model: String,
    when: Vec<Gate>,
    reads: BTreeSet<String>,
    writes: BTreeSet<String>,
    observes: BTreeSet<String>,
    unknown: BTreeSet<String>,
}

/// Доказанная из кода возможная связь; не доказательство выполнения ветви.
#[derive(Debug, Serialize)]
pub struct Dependency {
    from: String,
    to: String,
    resource: String,
    kind: &'static str,
}

/// Анализ доступен отдельно от графа: ошибка семантики не скрывает схему.
#[derive(Default, Debug, Serialize)]
pub struct Execution {
    instances: Vec<Instance>,
    dependencies: Vec<Dependency>,
    unavailable: Option<String>,
}

/// Анализ исходника для общей формы графа LSP/WASM.
pub fn of(source: &str) -> Execution {
    of_file(source, None)
}

/// Анализ именованного файла с тем же реестром импортов, что у компиляции.
pub fn of_file(source: &str, file: Option<&str>) -> Execution {
    let result = crate::parse(source, 0)
        .map_err(|_| "parse".to_string())
        .and_then(|(ast, _)| {
            let resolved = match file {
                Some(file) => crate::semantic::tree::construct_model_with_files(
                    &ast,
                    None,
                    &[".".to_string()],
                    &mut crate::diagnostics::FileTable::new(file),
                    false,
                ),
                None => crate::semantic::tree::construct_model(&ast, None, &[]),
            };
            resolved.map_err(|d| d.code.unwrap_or_else(|| "semantic".into()))
        });
    match result {
        Ok(root) => analyze(&root),
        Err(code) => Execution {
            unavailable: Some(code),
            ..Execution::default()
        },
    }
}

fn analyze(root: &Model) -> Execution {
    let mut result = Execution::default();
    visit(
        root,
        vec![],
        vec![],
        &Environment::new(),
        &mut BTreeSet::new(),
        &mut result,
    );
    for reader in &result.instances {
        for writer in &result.instances {
            if writer.id == reader.id {
                continue;
            }
            for resource in writer.writes.intersection(&reader.reads) {
                result.dependencies.push(Dependency {
                    from: writer.id.clone(),
                    to: reader.id.clone(),
                    resource: resource.clone(),
                    kind: "read",
                });
            }
            if reader.observes.contains(&writer.model) {
                result.dependencies.push(Dependency {
                    from: writer.id.clone(),
                    to: reader.id.clone(),
                    resource: writer.model.clone(),
                    kind: "state",
                });
            }
        }
    }
    // Реестр состояний эталона адресуется именем модели. При повторении имени
    // нельзя выдавать его за наблюдение конкретного экземпляра.
    let mut model_counts = BTreeMap::new();
    for instance in &result.instances {
        *model_counts.entry(instance.model.clone()).or_insert(0usize) += 1;
    }
    for reader in &mut result.instances {
        for name in &reader.observes {
            if model_counts.get(name).copied().unwrap_or_default() != 1 {
                reader.unknown.insert(format!("state:{name}"));
            }
        }
    }
    result.dependencies.retain(|d| {
        d.kind != "state"
            || !result
                .instances
                .iter()
                .any(|i| i.id == d.to && i.unknown.contains(&format!("state:{}", d.resource)))
    });
    result
}

fn address(path: &[Segment]) -> String {
    if path.is_empty() {
        return "/".into();
    }
    path.iter()
        .map(|s| format!("{}[{}]:{}", s.owner, s.step, s.model))
        .collect::<Vec<_>>()
        .join("/")
}

fn visit(
    model: &Model,
    path: Vec<Segment>,
    when: Vec<Gate>,
    parent: &Environment,
    active: &mut BTreeSet<usize>,
    result: &mut Execution,
) {
    let key = Rc::as_ptr(model) as usize;
    if !active.insert(key) {
        result.unavailable = Some("recursive".into());
        return;
    }
    let node = model.borrow();
    let id = address(&path);
    let mut environment = parent.clone();
    environment.insert(key, id.clone());
    let mut instance = Instance {
        id: id.clone(),
        path: path.clone(),
        model: node.name.clone().unwrap_or_default(),
        when: when.clone(),
        ..Instance::default()
    };
    access::collect(&node, &environment, &mut instance);
    result.instances.push(instance);
    for (name, state) in &node.states {
        if let StateNode::Implement { implements, .. } = state {
            let mut gates = when.clone();
            gates.push(Gate {
                kind: "state",
                owner: id.clone(),
                value: name.clone(),
                first: None,
            });
            implementation(
                implements,
                name,
                &path,
                &gates,
                &environment,
                active,
                result,
                &mut 0,
            );
        }
    }
    if !matches!(node.implements, Extend::None) {
        implementation(
            &node.implements,
            node.name.as_deref().unwrap_or_default(),
            &path,
            &when,
            &environment,
            active,
            result,
            &mut 0,
        );
    }
    active.remove(&key);
}

// Листья нумеруются единым счётчиком на владельца, как Unit::build_extend.
#[allow(clippy::too_many_arguments)]
fn implementation(
    ext: &Extend,
    owner: &str,
    prefix: &[Segment],
    when: &[Gate],
    environment: &Environment,
    active: &mut BTreeSet<usize>,
    result: &mut Execution,
    step: &mut usize,
) {
    match ext {
        Extend::Model(model, _, _) => {
            *step += 1;
            let mut path = prefix.to_vec();
            path.push(Segment {
                owner: owner.into(),
                step: *step,
                model: model.borrow().name.clone().unwrap_or_default(),
            });
            visit(model, path, when.to_vec(), environment, active, result);
        }
        Extend::Parentless(inner) => implementation(
            inner,
            owner,
            prefix,
            when,
            environment,
            active,
            result,
            step,
        ),
        Extend::Concatenation(items) | Extend::Parallel(items) => {
            let first = *step + 1;
            let group = format!("{}#{}", address(prefix), owner);
            for (index, item) in items.iter().enumerate() {
                let mut gates = when.to_vec();
                if matches!(ext, Extend::Concatenation(_)) {
                    gates.push(Gate {
                        kind: "chain",
                        owner: group.clone(),
                        value: (index + 1).to_string(),
                        first: Some(first),
                    });
                }
                implementation(
                    item,
                    owner,
                    prefix,
                    &gates,
                    environment,
                    active,
                    result,
                    step,
                );
            }
        }
        Extend::None => {}
        Extend::Unresolved(_) => result.unavailable = Some("unresolved".into()),
    }
}

fn variable(var: &Rc<RefCell<VariableNode>>, environment: &Environment) -> Option<String> {
    let var = var.borrow();
    if !matches!(
        *var,
        VariableNode::Simple { .. } | VariableNode::Port { .. }
    ) {
        return None;
    }
    let owner = var.upper()?;
    let owner_key = Rc::as_ptr(&owner) as usize;
    let declared = owner.borrow().variables.get(var.name())?.loc();
    if declared != var.loc() {
        return None;
    }
    Some(format!("{}::{}", environment.get(&owner_key)?, var.name()))
}
