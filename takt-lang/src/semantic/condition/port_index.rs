//! Compile-time индекс массива: литерал или именованная const.
use crate::diagnostics::Location;
use crate::semantic::{ConditionNode, ExpressionNode, VariableNode, const_eval};
use std::{cell::RefCell, rc::Rc};

pub(super) fn variable(var: &Rc<RefCell<VariableNode>>, loc: Location) -> Option<i128> {
    let owner = match &*var.borrow() {
        VariableNode::Const { upper, .. } => upper.as_ref()?.upgrade()?,
        _ => return None,
    };
    const_eval::eval_node_public(&ExpressionNode::Variable(Rc::clone(var)), loc, &owner)
        .ok()?
        .as_int()
}
pub(super) fn expression(expr: &ExpressionNode) -> Option<i128> {
    match expr {
        ExpressionNode::Number(n) => Some(*n),
        ExpressionNode::Parenthesis(inner) => expression(inner),
        ExpressionNode::Variable(var) => variable(var, expr.loc()),
        _ => None,
    }
}

/// Условие сохраняет ссылку на const; значение читается у её настоящего владельца.
pub(super) fn condition(cond: &ConditionNode) -> Option<i128> {
    match cond {
        ConditionNode::Number(n) => Some(*n),
        ConditionNode::Parenthesis(inner) => condition(inner),
        ConditionNode::Variable(var, loc) => variable(var, *loc),
        _ => None,
    }
}
