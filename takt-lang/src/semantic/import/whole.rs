//! Полнофайловое подключение: библиотека объявлений либо исполняемый модуль.
//!
//! Наличие собственных состояний сохраняет прежний контракт файла-автомата.
//! Без состояний файл только предоставляет объявления: его вложенные модели
//! становятся моделями потребителя, а пустая исполняемая обёртка не создаётся.

use super::{adopt, select::Target};
use crate::diagnostics::lang::keys;
use crate::diagnostics::{Diagnostic, Location};
use crate::msg;
use crate::semantic::ModelNode;
use std::cell::RefCell;
use std::rc::Rc;

/// Переносит объявления полного импорта и регистрирует только исполняемые модели.
pub(in crate::semantic) fn apply(
    target: Target<'_>,
    library: Rc<RefCell<ModelNode>>,
    name: &str,
    binding_loc: Location,
    mark_imported: fn(Rc<RefCell<ModelNode>>) -> Rc<RefCell<ModelNode>>,
) -> Result<(), Diagnostic> {
    let Target {
        models,
        variables,
        conditions,
        model_node,
    } = target;
    let declarations_only = library.borrow().states.is_empty();
    // Проверяем имена до переноса: нельзя заменять модель или условие потребителя
    // библиотечным объявлением молча. Переменные, функции и типы проверяет adopt.
    if declarations_only {
        let source = library.borrow();
        for (child_name, child) in &source.models {
            if models.contains_key(child_name) {
                return Err(Diagnostic::declaration_error(
                    child.borrow().loc,
                    msg!(keys::SE_006_MODEL_ALREADY_DECLARED, name = child_name),
                )
                .with_code("SE-006"));
            }
        }
        for (condition_name, condition) in &source.conditions {
            if conditions.contains_key(condition_name) {
                return Err(Diagnostic::declaration_error(
                    condition.loc,
                    msg!(
                        keys::SE_008_CONDITION_ALREADY_DECLARED,
                        name = condition_name
                    ),
                )
                .with_code("SE-008"));
            }
        }
    } else if models.contains_key(name) {
        return Err(Diagnostic::declaration_error(
            binding_loc,
            msg!(keys::SE_006_MODEL_ALREADY_DECLARED, name = name),
        )
        .with_code("SE-006"));
    }
    // Перепривязка выполняется, пока корень библиотеки жив. Она переносит общие
    // объявления и ячейки их употреблений одним и тем же путём для обеих форм.
    adopt::adopt_whole_file(&library, model_node, name, variables)?;
    if !declarations_only {
        models.insert(name.to_string(), mark_imported(library));
        return Ok(());
    }
    let (children, definitions, addresses) = {
        let mut source = library.borrow_mut();
        (
            std::mem::take(&mut source.models),
            std::mem::take(&mut source.conditions),
            std::mem::take(&mut source.address_defs),
        )
    };
    for (child_name, child) in children {
        child.borrow_mut().upper = Some(Rc::downgrade(model_node));
        models.insert(child_name, mark_imported(child));
    }
    for (condition_name, mut condition) in definitions {
        condition.upper = Some(Rc::downgrade(model_node));
        conditions.insert(condition_name, condition);
    }
    let mut importer = model_node.borrow_mut();
    importer.address_defs.extend(addresses);
    importer
        .library_imports
        .insert(name.to_string(), binding_loc);
    Ok(())
}

/// Находит подключение библиотеки в тех же областях, где ищут имя модели.
pub(in crate::semantic) fn library_import_location(
    model: &Rc<RefCell<ModelNode>>,
    name: &str,
) -> Option<Location> {
    let scope = model.borrow();
    if let Some(location) = scope.library_imports.get(name) {
        return Some(*location);
    }
    let parent = scope.upper.as_ref().and_then(|parent| parent.upgrade());
    drop(scope);
    parent.and_then(|parent| library_import_location(&parent, name))
}
