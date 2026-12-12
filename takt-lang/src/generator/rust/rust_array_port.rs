//! Индексный HAL массива с адаптером к прежним обязательным scalar-leaf методам.
use super::rust_decl::{Port, PortSet};
use super::rust_name::rust_type_name;
use super::rust_port::PortClass;
use crate::diagnostics::{Diagnostic, Location};
use crate::generator::indent::Printer;
use crate::semantic::PortDirection;

pub(super) fn add_legacy(
    set: &mut PortSet,
    class: &PortClass,
    name: &str,
    direction: PortDirection,
    loc: Location,
) -> Result<(), Diagnostic> {
    let (Some(n), Some(elem)) = (class.array_len(), class.element_class()) else {
        return Ok(());
    };
    set.classes.insert(elem.in_enum(), elem.clone());
    for index in 0..n {
        let raw = format!("{name}_{index}");
        let variant = rust_type_name(&raw, loc)?;
        if direction != PortDirection::Out {
            set.inputs.entry(elem.in_enum()).or_default().push(Port {
                raw: raw.clone(),
                variant: variant.clone(),
            });
        }
        if direction != PortDirection::In {
            set.outputs
                .entry(elem.out_enum())
                .or_default()
                .push(Port { raw, variant });
        }
    }
    Ok(())
}

/// Новые методы имеют рабочие defaults; прежние методы остаются обязательными.
/// Индекс проверяется до вызова внешнего HAL; выход не читается при записи элемента.
pub(super) fn emit_adapter(
    p: &mut Printer,
    class: &PortClass,
    ports: &[Port],
    write: bool,
) -> Result<bool, Diagnostic> {
    let (Some(n), Some(elem)) = (class.array_len(), class.element_class()) else {
        return Ok(false);
    };
    let (name, enum_name, legacy_name, legacy_enum) = if write {
        (
            class.write_fn(),
            class.out_enum(),
            elem.write_fn(),
            elem.out_enum(),
        )
    } else {
        (
            class.read_fn(),
            class.in_enum(),
            elem.read_fn(),
            elem.in_enum(),
        )
    };
    let tail = if write {
        format!(", value: {})", class.value_type())
    } else {
        format!(") -> {}", class.value_type())
    };
    p.ident(&format!(
        "fn {name}(&mut self, port: {enum_name}, index: usize{tail} {{"
    ))
    .nl();
    p.up();
    p.ident("match port {").nl();
    p.up();
    for port in ports {
        p.ident(&format!("{enum_name}::{} => match index {{", port.variant))
            .nl();
        p.up();
        for index in 0..n {
            let legacy = rust_type_name(&format!("{}_{index}", port.raw), Location::Codegen)?;
            let value = if write { ", value" } else { "" };
            p.ident(&format!(
                "{index} => self.{legacy_name}({legacy_enum}::{legacy}{value}),"
            ))
            .nl();
        }
        p.ident("_ => panic!(\"array port index out of bounds\"),")
            .nl();
        p.down();
        p.ident("},").nl();
    }
    p.down();
    p.ident("}").nl();
    p.down();
    p.ident("}").nl();
    Ok(true)
}

/// Номер элемента печатается без лишнего приведения числового литерала.
pub(super) fn index_text(
    index: &crate::semantic::ExpressionNode,
    scope: &super::rust_expr::Scope,
) -> Result<String, Diagnostic> {
    if let crate::semantic::ExpressionNode::Number(n) = index {
        return Ok(format!("{n}_usize"));
    }
    Ok(format!(
        "({}) as usize",
        super::rust_expr::print_expression(index, scope)?
    ))
}

pub(super) fn read_element(
    base: &crate::semantic::ExpressionNode,
    index: &crate::semantic::ExpressionNode,
    scope: &super::rust_expr::Scope,
) -> Result<Option<String>, Diagnostic> {
    use crate::{
        diagnostics::lang::keys,
        msg,
        semantic::type_node::TypeNode,
        semantic::{ExpressionNode as E, VariableNode},
    };
    let E::Variable(var) = base else {
        return Ok(None);
    };
    let var = var.borrow();
    let VariableNode::Port {
        name,
        ty,
        direction,
        loc,
        ..
    } = &*var
    else {
        return Ok(None);
    };
    if !matches!(ty, TypeNode::Array(..))
        || crate::semantic::bit_vector::is_bit_vector(ty).is_some()
    {
        return Ok(None);
    }
    let class = super::rust_port::port_class(ty, name, *loc, scope.model)?;
    let Some(n) = class.array_len() else {
        return Ok(None);
    };
    if *direction == PortDirection::Out {
        return super::rust_expr::read_port(name, ty, *direction, scope, *loc).map(Some);
    }
    Ok(Some(format!(
        "{{ let takt_index = {}; assert!(takt_index < {n}); {}.{}({}::{}, takt_index) }}",
        index_text(index, scope)?,
        scope.hal_receiver(&msg!(keys::RS_WHAT_ARRAY_ELEMENT_READ))?,
        class.read_fn(),
        class.in_enum(),
        rust_type_name(name, *loc)?
    )))
}
