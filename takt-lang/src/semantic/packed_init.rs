//! Типизированное понижение агрегатных начальных значений packed-вектора.
use super::type_node::TypeNode;
use super::{ExpressionNode as E, ModelNode, VariableNode};
use crate::diagnostics::{Diagnostic, Location};
use crate::{diagnostics::lang::keys, msg};
use std::{cell::RefCell, rc::Rc};

pub(super) fn normalize(
    var: &mut VariableNode,
    model: &Rc<RefCell<ModelNode>>,
) -> Result<(), Diagnostic> {
    let (ty, init, loc) = match var {
        VariableNode::Simple { ty, expr, loc, .. } | VariableNode::Const { ty, expr, loc, .. } => {
            (ty, expr, *loc)
        }
        VariableNode::Port { ty, init, loc, .. } => (ty, init, *loc),
        VariableNode::Unresolved => return Ok(()),
    };
    lower(init, ty, loc, model)
}

fn lower(
    init: &mut E,
    ty: &TypeNode,
    loc: Location,
    model: &Rc<RefCell<ModelNode>>,
) -> Result<(), Diagnostic> {
    let (E::Initializer(items) | E::Array(items)) = init else {
        return Ok(());
    };
    if let Some(n) = super::bit_vector::is_bit_vector(ty) {
        if items.len() != usize::from(n) {
            return Err(Diagnostic::error(
                loc,
                msg!(
                    keys::SE_123_AGGREGATE_LENGTH_MISMATCH,
                    what = msg!(keys::PACKED_INIT_WHAT),
                    expected = n,
                    got = items.len()
                ),
            )
            .with_code("SE-123"));
        }
        // Вектор шире64 задаётся числом младшего слова; агрегат слов не является
        // агрегатом логических элементов и потому не угадывается.
        if n > 64 {
            return Err(
                Diagnostic::error(loc, msg!(keys::SE_138_PACKED_WIDE_AGGREGATE))
                    .with_code("SE-138"),
            );
        }
        let mut packed = 0i128;
        for (i, item) in items.iter().enumerate() {
            let bit = match item {
                E::Bool(v) => i128::from(*v),
                E::Number(v) if matches!(v, 0 | 1) => *v,
                _ => {
                    return Err(Diagnostic::error(loc, msg!(keys::SE_138_PACKED_ELEMENT))
                        .with_code("SE-138"));
                }
            };
            packed |= bit << i;
        }
        *init = E::Number(packed);
    } else {
        match ty {
            TypeNode::Array(_, elem) => {
                for item in items {
                    lower(item, elem, loc, model)?;
                }
            }
            TypeNode::Struct(name) => {
                let def = model.borrow().search_struct(name);
                if let Some(def) = def {
                    for (item, (_, field)) in items.iter_mut().zip(&def.fields) {
                        lower(item, field, loc, model)?;
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}
