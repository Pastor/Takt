//! Поля портов модели для ручного ввода и наблюдения.
//!
//! Страница прогона строит поле ввода по роду порта, а языка не знает: род, границы
//! и варианты перечисления даёт эталон, тем же обходом моделей, что реестр имён
//! (`PortNames`). Двусмысленное имя отдаётся квалифицированными формами - иначе
//! ручная запись разошлась бы по всем ветвям.

use std::collections::BTreeMap;

use serde::Serialize;
use takt_lang::parser::ast::PortDirection;
use takt_lang::semantic::type_node::TypeNode;
use takt_lang::semantic::{ModelNode, VariableNode};

/// Поле одного порта.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PortField {
    /// Имя, которым порт адресует сценарий: голое либо `Модель::имя`.
    pub name: String,
    /// `in`, `out` либо `inout`.
    pub direction: &'static str,
    /// Тип, как его пишет автор модели.
    #[serde(rename = "type")]
    pub ty: String,
    /// Род поля ввода - плоско рядом с именем: `{"kind": "integer", "min": "0"}`.
    #[serde(flatten)]
    pub kind: FieldKind,
    /// Дочерние поля составного входа в порядке объявления.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<PortField>,
    /// Длина массива отличает массив от структуры, включая пустой массив.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub array_len: Option<u16>,
}

/// Род поля ввода.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FieldKind {
    /// Переключатель: `0` либо `1`.
    Bit,
    /// Переключатель: `false` либо `true`.
    Bool,
    /// Целое в границах типа.
    Integer { min: String, max: String },
    /// Длительность: число миллисекунд, как у сценария.
    Duration,
    /// `q(m, n)`: вещественное число.
    Fixed { m: u8, n: u8, sat: bool },
    /// `float`.
    Float,
    /// Перечисление: значение варианта - число, как у сценария.
    Enum { variants: Vec<Variant> },
    /// Составной порт: наблюдается, но не вводится целиком.
    Composite,
}

/// Вариант перечисления.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Variant {
    pub name: String,
    pub value: String,
}

/// Поля всех портов модели и её под-моделей в порядке имён.
///
/// Границы - строками: `u64` и `i64` в число JSON без потери не укладываются.
pub fn port_fields(model: &ModelNode) -> Vec<PortField> {
    let mut found: Vec<(Option<String>, String, PortField)> = Vec::new();
    collect(model, &mut found);
    let mut owners: BTreeMap<String, Vec<Option<String>>> = BTreeMap::new();
    for (owner, bare, _) in &found {
        let slot = owners.entry(bare.clone()).or_default();
        if !slot.contains(owner) {
            slot.push(owner.clone());
        }
    }
    let mut fields: BTreeMap<String, PortField> = BTreeMap::new();
    for (owner, bare, mut field) in found {
        let ambiguous = owners.get(&bare).is_some_and(|list| list.len() > 1);
        field.name = match (&owner, ambiguous) {
            (Some(owner), true) => format!("{owner}::{bare}"),
            _ => bare,
        };
        fields.entry(field.name.clone()).or_insert(field);
    }
    fields.into_values().collect()
}

fn collect(model: &ModelNode, found: &mut Vec<(Option<String>, String, PortField)>) {
    for (name, var) in &model.variables {
        let VariableNode::Port { direction, .. } = var else {
            continue;
        };
        let ty = var.ty();
        found.push((
            model.name.clone(),
            name.clone(),
            field_of(model, name.clone(), ty, *direction),
        ));
    }
    for sub in model.models.values() {
        collect(&sub.borrow(), found);
    }
}

fn kind_of(model: &ModelNode, ty: &TypeNode) -> FieldKind {
    match ty {
        TypeNode::Bit => FieldKind::Bit,
        TypeNode::Bool => FieldKind::Bool,
        TypeNode::Duration => FieldKind::Duration,
        TypeNode::Rational => FieldKind::Float,
        TypeNode::Fixed { m, n, sat } => FieldKind::Fixed {
            m: *m,
            n: *n,
            sat: *sat,
        },
        TypeNode::Enum(name) => match model.search_enum(name) {
            Some(definition) => FieldKind::Enum {
                variants: definition
                    .variants
                    .iter()
                    .map(|(name, value)| Variant {
                        name: name.clone(),
                        value: value.to_string(),
                    })
                    .collect(),
            },
            None => FieldKind::Composite,
        },
        // Бит-вектор эталон держит массивом разрядов, а не числом: поле целого дало
        // бы значение другой формы. Он наблюдается, как прочие составные.
        TypeNode::Integer { .. } => match takt_lang::semantic::type_node::type_range(ty) {
            Some((min, max)) => FieldKind::Integer {
                min: min.to_string(),
                max: max.to_string(),
            },
            None => FieldKind::Composite,
        },
        _ => FieldKind::Composite,
    }
}

/// Поле порта одного контекста использует тот же тип, что обычная панель ввода.
pub(crate) fn field_of(
    model: &ModelNode,
    name: String,
    ty: &TypeNode,
    direction: PortDirection,
) -> PortField {
    let (children, array_len) = match ty {
        TypeNode::Array(size, element) => (
            (0..*size)
                .map(|index| field_of(model, index.to_string(), element, direction))
                .collect(),
            Some(*size),
        ),
        TypeNode::Struct(name) => (
            model
                .search_struct(name)
                .map_or_else(Vec::new, |definition| {
                    definition
                        .fields
                        .iter()
                        .map(|(name, ty)| field_of(model, name.clone(), ty, direction))
                        .collect()
                }),
            None,
        ),
        _ => (Vec::new(), None),
    };
    PortField {
        name,
        children,
        array_len,
        direction: match direction {
            PortDirection::In => "in",
            PortDirection::Out => "out",
            PortDirection::InOut => "inout",
        },
        ty: ty.to_string(),
        kind: kind_of(model, ty),
    }
}

/// Проверяет границы до постановки: ручной ввод не усекает и не насыщает число.
pub(crate) fn input_value(field: &PortField, json: &serde_json::Value) -> Option<crate::Value> {
    use crate::Value;
    match &field.kind {
        FieldKind::Bit => json
            .as_number()?
            .as_i128()
            .filter(|n| (0..=1).contains(n))
            .map(Value::Number),
        FieldKind::Bool => json.as_bool().map(Value::Boolean),
        FieldKind::Integer { min, max } => {
            let value = exact_integer(json)?;
            (value >= min.parse().ok()? && value <= max.parse().ok()?)
                .then_some(Value::Number(value))
        }
        FieldKind::Duration => {
            if let Some(raw) = json.get("duration_ns") {
                return i64::try_from(exact_integer(raw)?)
                    .ok()
                    .filter(|ns| *ns >= 0)
                    .map(Value::Duration);
            }
            let value = json.as_i64()?;
            if value < 0 {
                return None;
            }
            takt_lang::semantic::duration::from_millis(value).map(Value::Duration)
        }
        FieldKind::Float => json.as_f64().filter(|n| n.is_finite()).map(Value::Real),
        FieldKind::Fixed { m, n, sat } => {
            if let Some(raw) = json.get("fixed_repr") {
                let repr = exact_integer(raw)?;
                let limit = 1_i128 << (m + n - 1);
                return (-limit..limit).contains(&repr).then_some(Value::Fixed {
                    repr: i64::try_from(repr).ok()?,
                    m: *m,
                    n: *n,
                    sat: *sat,
                });
            }
            let value = json.as_f64()?;
            let min = -2_f64.powi(i32::from(*m) - 1);
            let max = -min - 2_f64.powi(-i32::from(*n));
            if !value.is_finite() || value < min || value > max || value >= -min {
                return None;
            }
            crate::eval::coerce_to_type(
                Value::Real(value),
                &TypeNode::Fixed {
                    m: *m,
                    n: *n,
                    sat: *sat,
                },
            )
            .ok()
        }
        FieldKind::Enum { variants } => {
            let value = exact_integer(json)?;
            variants
                .iter()
                .any(|variant| variant.value.parse::<i128>().ok() == Some(value))
                .then_some(Value::Number(value))
        }
        FieldKind::Composite => {
            if let Some(size) = field.array_len {
                let values = json.as_array()?;
                if values.len() != usize::from(size) {
                    return None;
                }
                field
                    .children
                    .iter()
                    .zip(values)
                    .map(|(child, value)| input_value(child, value))
                    .collect::<Option<Vec<_>>>()
                    .map(Value::Array)
            } else if !field.children.is_empty() {
                let values = json.as_object()?;
                if values.len() != field.children.len() {
                    return None;
                }
                let fields = field
                    .children
                    .iter()
                    .map(|child| {
                        Some((
                            child.name.clone(),
                            input_value(child, values.get(&child.name)?)?,
                        ))
                    })
                    .collect::<Option<Vec<_>>>()?;
                Some(Value::Struct {
                    name: field.ty.clone(),
                    fields,
                })
            } else {
                None
            }
        }
    }
}

/// Десятичная строка сохраняет полный диапазон целого при обмене с JavaScript.
fn exact_integer(json: &serde_json::Value) -> Option<i128> {
    if let Some(number) = json.as_number() {
        return number.as_i128();
    }
    let text = json.as_str()?;
    let digits = text.strip_prefix('-').unwrap_or(text);
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}
