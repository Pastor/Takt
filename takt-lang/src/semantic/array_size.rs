//! Compile-time размеры массивов: общий const-evaluator, без усечения длины.
use super::{ModelNode, const_eval};
use crate::diagnostics::{Diagnostic, Location};
use crate::parser::ast;
use crate::{diagnostics::lang::keys, msg};
use std::{cell::RefCell, rc::Rc};

pub(super) const MAX_ARRAY_SIZE: u16 = 1024;

thread_local! { static ACTIVE: RefCell<Vec<(usize,Location)>> = const { RefCell::new(Vec::new()) }; }
struct Resolution((usize, Location));
impl Resolution {
    fn enter(loc: Location, model: &Rc<RefCell<ModelNode>>) -> Result<Self, Diagnostic> {
        let key = (Rc::as_ptr(model) as usize, loc);
        ACTIVE.with(|active| {
            let mut active = active.borrow_mut();
            if active.contains(&key) || active.len() >= const_eval::MAX_DEPTH {
                return Err(
                    Diagnostic::error(loc, msg!(keys::CONST_DEPTH_EXHAUSTED)).with_code("SE-085")
                );
            }
            active.push(key);
            Ok(Self(key))
        })
    }
}
impl Drop for Resolution {
    fn drop(&mut self) {
        ACTIVE.with(|active| {
            let popped = active.borrow_mut().pop();
            debug_assert_eq!(popped, Some(self.0));
        });
    }
}

pub(super) fn resolve(
    count: &ast::Expression,
    loc: Location,
    model: &Rc<RefCell<ModelNode>>,
) -> Result<u16, Diagnostic> {
    // Cast цели может сам содержать размер с той же const; общий бюджет выражения
    // при переходе type -> const -> cast -> type заново не используется. RAII ограничивает
    // этот графовый цикл и восстанавливает счётчик при любом отказе.
    let _resolution = Resolution::enter(loc, model)?;
    let value = const_eval::eval(count, model, &mut const_eval::Budget::new())?;
    let const_eval::ConstValue::Int(value) = value else {
        return Err(const_eval::not_constant(
            loc,
            msg!(keys::ARRAY_SIZE_INTEGER),
        ));
    };
    if value > i128::from(u16::MAX) {
        // Не усекать65536 в ноль и не терять последующие объявления. Тип-заглушка
        // допустим только пока общая валидация собирает все исходные ошибки.
        model.borrow_mut().type_diagnostics.push(
            Diagnostic::error(
                loc,
                msg!(
                    keys::SE_038_ARRAY_TOO_LARGE,
                    size = value,
                    max = MAX_ARRAY_SIZE
                ),
            )
            .with_code("SE-038"),
        );
        return Ok(0);
    }
    u16::try_from(value).ok().filter(|v| *v > 0).ok_or_else(|| {
        Diagnostic::error(loc, msg!(keys::SE_137_ARRAY_SIZE_RANGE, value = value))
            .with_code("SE-137")
    })
}

/// Ранние const/fn нужны размерам, включая ссылки на объявления ниже по тексту.
pub(super) fn predeclare(model_node: &Rc<RefCell<ModelNode>>, elements: &[ast::ModelElement]) {
    use super::type_node::TypeNode;
    use super::{ExpressionNode, FunctionDefinitionNode, VariableNode};
    use ast::ModelElement;
    for element in elements {
        if let ModelElement::Variable(def) = element
            && let ast::VariableDefine::Constant {
                loc,
                name: Some(name),
                initializer,
                typ,
            } = def.as_ref()
        {
            model_node.borrow_mut().variables.insert(
                name.name.clone(),
                VariableNode::Const {
                    upper: Some(Rc::downgrade(model_node)),
                    loc: *loc,
                    name: name.name.clone(),
                    ty: TypeNode::Inference,
                    expr: ExpressionNode::Unresolved(match typ {
                        Some(ty) => {
                            ast::Expression::Cast(*loc, Box::new(initializer.clone()), ty.clone())
                        }
                        None => initializer.clone(),
                    }),
                },
            );
        }
    }

    for element in elements {
        if let ModelElement::Function(def) = element
            && let Some(name) = &def.name
        {
            model_node.borrow_mut().functions.insert(
                name.name.clone(),
                FunctionDefinitionNode::Unresolved((**def).clone()),
            );
        }
    }
}
