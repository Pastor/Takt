//! Сигналы панели наблюдения: отдельные ячейки экземпляров, без разбора трассы.
use crate::context::Context;
use crate::eval::value::Value;
use crate::unit::{Unit, UnitKind};
use serde::Serialize;
use std::collections::HashSet;

/// Отображаемая ячейка. ID стабилен внутри сессии, имя не служит идентификатором.
#[derive(Clone, Serialize)]
pub struct Signal {
    pub id: String,
    pub name: String,
    pub value: String,
    /// Обратимое значение для поля: формат трассы вправе округлять и ставить единицы.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edit_value: Option<String>,
    /// Тип и точный адрес порта; переменные поля ручного ввода не имеют.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<crate::port_fields::PortField>,
    /// Тип для чистого сравнения условия; не разрешает запись в переменную.
    pub condition_field: crate::port_fields::PortField,
    /// Имя владельца нужно записи алиасов; подпись сигнала для этого не разбирается.
    #[serde(skip)]
    pub(crate) source_name: Option<String>,
}

/// Три группы панели. Двунаправленный порт присутствует в двух группах.
#[derive(Clone, Default, Serialize)]
pub struct SignalValues {
    pub inputs: Vec<Signal>,
    pub outputs: Vec<Signal>,
    pub variables: Vec<Signal>,
}

/// Снимает все контексты, включая пока неактивные реализации и шаги цепочки.
/// Порядок обхода постоянный: переключение состояния не меняет ID ячеек.
pub fn values(unit: &Unit) -> SignalValues {
    let mut result = SignalValues::default();
    visit(unit, &mut HashSet::new(), &mut |id, context| {
        for signal in context.signals(id) {
            match signal.field.as_ref().map(|field| field.direction) {
                Some("in") => result.inputs.push(signal),
                Some("out") => result.outputs.push(signal),
                Some("inout") => {
                    result.inputs.push(signal.clone());
                    result.outputs.push(signal);
                }
                _ => result.variables.push(signal),
            }
        }
    });
    result
}

/// Точный адрес относится к одной сессии и одному контексту; общего имени нет.
pub(crate) fn set_value(unit: &Unit, address: &str, value: Value) -> bool {
    let Some((context_id, name)) = address.strip_prefix('@').and_then(|id| id.split_once(':'))
    else {
        return false;
    };
    let Ok(context_id) = context_id.parse::<usize>() else {
        return false;
    };
    let mut written = false;
    visit(unit, &mut HashSet::new(), &mut |id, context| {
        if id == context_id {
            written = context.set_signal(name, value.clone());
        }
    });
    written
}

fn visit(unit: &Unit, seen: &mut HashSet<usize>, visitor: &mut dyn FnMut(usize, &dyn Context)) {
    match unit.kind() {
        UnitKind::None => {}
        UnitKind::Node {
            context,
            state_impls,
            ..
        } => {
            if let Some(context) = context {
                context.borrow().visit_signals(seen, visitor);
            }
            let mut children: Vec<_> = state_impls.iter().collect();
            children.sort_by_key(|(name, _)| *name);
            for (_, child) in children {
                visit(&child.borrow(), seen, visitor);
            }
        }
        UnitKind::Parallel { units, .. } | UnitKind::Sequential { units, .. } => {
            for child in units {
                visit(&child.borrow(), seen, visitor);
            }
        }
    }
}

/// Десятичная дробь без округления: знаменатели портов содержат только 2 и 5.
pub(crate) fn edit_value(value: &Value) -> Option<String> {
    match value {
        Value::Number(value) => Some(value.to_string()),
        Value::Boolean(value) => Some(value.to_string()),
        Value::Real(value) => Some(value.to_string()),
        Value::Fixed { repr, n, .. } => Some(decimal(i128::from(*repr), 1_i128 << n)),
        Value::Duration(ns) => Some(decimal(i128::from(*ns), 1_000_000)),
        Value::Array(_) | Value::Struct { .. } => None,
    }
}

fn decimal(value: i128, denominator: i128) -> String {
    let magnitude = value.abs();
    let sign = if value < 0 { "-" } else { "" };
    let mut text = format!("{sign}{}", magnitude / denominator);
    let mut remainder = magnitude % denominator;
    if remainder > 0 {
        text.push('.');
    }
    while remainder > 0 {
        remainder *= 10;
        text.push(char::from(b'0' + (remainder / denominator) as u8));
        remainder %= denominator;
    }
    text
}

/// Снимок портов по адресам физических ячеек, без округления значений.
pub fn typed_ports(
    unit: &Unit,
    inputs: bool,
) -> std::collections::BTreeMap<String, crate::trace::typed::Cell> {
    let mut result = std::collections::BTreeMap::new();
    visit(unit, &mut HashSet::new(), &mut |id, context| {
        for signal in context.signals(id) {
            let Some(field) = signal.field else { continue };
            let matches = if inputs {
                field.direction != "out"
            } else {
                field.direction != "in"
            };
            if !matches {
                continue;
            }
            let Some((_, port)) = signal.id.split_once(':') else {
                continue;
            };
            let Some(value) = context.get_value(port) else {
                continue;
            };
            result.insert(
                signal.id.clone(),
                crate::trace::typed::Cell {
                    instance: signal
                        .name
                        .rsplit_once("::")
                        .map_or_else(|| format!("root[{id}]"), |(owner, _)| owner.to_owned()),
                    source: signal.source_name.unwrap_or_else(|| port.to_owned()),
                    port: port.to_owned(),
                    signed: match &field.kind {
                        crate::port_fields::FieldKind::Integer { min, .. } => min.starts_with('-'),
                        crate::port_fields::FieldKind::Enum { variants } => variants
                            .iter()
                            .any(|variant| variant.value.starts_with('-')),
                        _ => false,
                    },
                    ty: field.ty,
                    value: crate::state_io::value_to_json(&value),
                },
            );
        }
    });
    result
}
