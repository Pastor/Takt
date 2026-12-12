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
    /// Точное дерево наблюдения; компактная трасса сохраняет прежний формат.
    pub observation: Observation,
    /// Обратимое значение для поля: формат трассы вправе округлять и ставить единицы.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edit_value: Option<String>,
    /// Тип и точный адрес порта; переменные поля ручного ввода не имеют.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<crate::port_fields::PortField>,
    /// Тип для чистого сравнения условия; не разрешает запись в переменную.
    pub condition_field: crate::port_fields::PortField,
    /// Стабильное сценарное имя порта: нужно алиасам записи и физическим привязкам.
    /// Подпись сигнала с номером экземпляра для этого не разбирается.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) source_name: Option<String>,
}

/// Составное значение передаётся деревом, без разбора текста языка в клиенте.
#[derive(Clone, Serialize)]
pub struct Observation {
    pub value: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<SignalMember>,
}

/// Имя поля структуры либо индекс массива и его точное значение.
#[derive(Clone, Serialize)]
pub struct SignalMember {
    pub name: String,
    #[serde(flatten)]
    pub observation: Observation,
}

/// Числа остаются строками, включая u64, дроби и вложенные агрегаты.
pub(crate) fn observation(value: &Value) -> Observation {
    let members: Vec<_> = match value {
        Value::Array(items) => items
            .iter()
            .enumerate()
            .map(|(index, value)| SignalMember {
                name: format!("[{index}]"),
                observation: observation(value),
            })
            .collect(),
        Value::Struct { fields, .. } => fields
            .iter()
            .map(|(name, value)| SignalMember {
                name: name.clone(),
                observation: observation(value),
            })
            .collect(),
        _ => vec![],
    };
    let text = match value {
        Value::Array(_) => format!(
            "[{}]",
            members
                .iter()
                .map(|member| member.observation.value.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ),
        Value::Struct { name, .. } => format!(
            "{name}{{{}}}",
            members
                .iter()
                .map(|member| format!("{}={}", member.name, member.observation.value))
                .collect::<Vec<_>>()
                .join(", ")
        ),
        Value::Duration(ns) => format!("{ns} ns"),
        _ => edit_value(value).unwrap_or_else(|| crate::trace::format_value(value)),
    };
    Observation {
        value: text,
        members,
    }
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

/// Квалифицированный порт принадлежит контексту объявления, даже если композиция
/// свёрнута и отдельного Unit::Node у этого контекста нет.
pub(crate) fn source_value(unit: &Unit, source: &str) -> Option<Value> {
    let mut result = None;
    visit(unit, &mut HashSet::new(), &mut |id, context| {
        if result.is_none() {
            for signal in context.signals(id) {
                if signal.source_name.as_deref() == Some(source)
                    && let Some((_, name)) = signal.id.split_once(':')
                {
                    result = context.get_value(name);
                    break;
                }
            }
        }
    });
    result
}

/// Адресует собственный вход владельца; локальная переменная с тем же именем
/// остаётся нетронутой. Повторные экземпляры с прежним общим именем пишутся все.
pub(crate) fn set_source_value(unit: &Unit, source: &str, value: Value) -> bool {
    let mut written = false;
    visit(unit, &mut HashSet::new(), &mut |id, context| {
        for signal in context.signals(id) {
            if signal.source_name.as_deref() == Some(source)
                && let Some((_, name)) = signal.id.split_once(':')
            {
                written |= context.set_signal(name, value.clone());
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn observation_keeps_exact_nested_values_and_field_order() {
        let value = Value::Struct {
            name: "Sample".into(),
            fields: vec![
                ("wide".into(), Value::Number(i128::from(u64::MAX))),
                (
                    "items".into(),
                    Value::Array(vec![Value::Real(0.123456789), Value::Duration(1)]),
                ),
            ],
        };
        let tree = observation(&value);
        assert_eq!(
            tree.value,
            "Sample{wide=18446744073709551615, items=[0.123456789, 1 ns]}"
        );
        assert_eq!(tree.members[0].name, "wide");
        assert_eq!(tree.members[1].observation.members[1].name, "[1]");
        assert_eq!(
            tree.members[1].observation.members[1].observation.value,
            "1 ns"
        );
        let fixed = observation(&Value::Fixed {
            repr: 1,
            m: 8,
            n: 8,
            sat: false,
        });
        assert_eq!(fixed.value, "0.00390625");
        assert!(fixed.members.is_empty());
    }
}
