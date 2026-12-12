//! Доказательство использования порта после понижения и отбора целевых блоков.
use crate::parser::ast::PortDirection;
use crate::semantic::{ModelNode, VariableNode, unused};
use std::{cell::RefCell, collections::HashSet, rc::Rc};

/// Объявленный порт и решение общего сборщика использования для конкретной цели.
#[derive(Debug, Clone)]
pub struct PortUsage {
    /// Имя модели-владельца, а не копирующего значение дочернего блока цели.
    pub owner: Option<String>,
    /// Имя после понижения: например, `samples_1` для элемента массива.
    pub name: String,
    /// Направление исходного объявления.
    pub direction: PortDirection,
    /// Читается или пишется в пониженном дереве по правилам генераторов.
    pub used: bool,
}

pub(crate) fn collect(root: &Rc<RefCell<ModelNode>>) -> Vec<PortUsage> {
    fn visit(
        model: &Rc<RefCell<ModelNode>>,
        used: &unused::UsageSet,
        seen: &mut HashSet<*const RefCell<ModelNode>>,
        result: &mut Vec<PortUsage>,
    ) {
        if !seen.insert(Rc::as_ptr(model)) {
            return;
        }
        let model = model.borrow();
        for variable in model.variables.values() {
            if let VariableNode::Port {
                name, direction, ..
            } = variable
            {
                result.push(PortUsage {
                    owner: model.name.clone(),
                    name: name.clone(),
                    direction: *direction,
                    used: used.ports.contains(name),
                });
            }
        }
        for child in model.models.values() {
            visit(child, used, seen, result);
        }
    }
    let usage = unused::compute_usage(Rc::clone(root));
    let mut result = Vec::new();
    visit(root, &usage, &mut HashSet::new(), &mut result);
    result
}
