//! Сигналы панели наблюдения: отдельные ячейки экземпляров, без разбора трассы.
use crate::unit::{Unit, UnitKind};
use serde::Serialize;
use std::collections::HashSet;

/// Отображаемая ячейка. ID стабилен внутри сессии, имя не служит идентификатором.
#[derive(Clone, Serialize)]
pub struct Signal {
    pub id: String,
    pub name: String,
    pub value: String,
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
    collect(unit, &mut HashSet::new(), &mut result);
    result
}

fn collect(unit: &Unit, seen: &mut HashSet<usize>, result: &mut SignalValues) {
    match unit.kind() {
        UnitKind::None => {}
        UnitKind::Node {
            context,
            state_impls,
            ..
        } => {
            if let Some(context) = context {
                context.borrow().observe(seen, result);
            }
            let mut children: Vec<_> = state_impls.iter().collect();
            children.sort_by_key(|(name, _)| *name);
            for (_, child) in children {
                collect(&child.borrow(), seen, result);
            }
        }
        UnitKind::Parallel { units, .. } | UnitKind::Sequential { units, .. } => {
            for child in units {
                collect(&child.borrow(), seen, result);
            }
        }
    }
}
