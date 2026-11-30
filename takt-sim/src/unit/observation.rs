use super::{Unit, UnitKind};
use crate::guard_trace::{DebugInstance, TransitionCheck};
impl Unit {
    /// Забирает результаты, не вычисляя ни одного условия. Обход включает завершённые шаги.
    pub fn take_transition_checks(&mut self) -> Vec<TransitionCheck> {
        match &mut self.0 {
            UnitKind::None => Vec::new(),
            UnitKind::Node {
                transition_checks,
                state_impls,
                ..
            } => {
                let mut result = std::mem::take(transition_checks);
                let mut children: Vec<_> = state_impls.iter().collect();
                children.sort_by_key(|(name, _)| *name);
                for (_, child) in children {
                    result.extend(child.borrow_mut().take_transition_checks());
                }
                result
            }
            UnitKind::Parallel { units, .. } | UnitKind::Sequential { units, .. } => units
                .iter()
                .flat_map(|u| u.borrow_mut().take_transition_checks())
                .collect(),
        }
    }
}

impl Unit {
    /// Все экземпляры; список пригоден для точек останова до первого такта.
    pub fn debug_instances(&self) -> Vec<DebugInstance> {
        match &self.0 {
            UnitKind::None => Vec::new(),
            UnitKind::Node {
                path,
                model_name,
                state_transitions,
                state_impls,
                ..
            } => {
                let mut states: Vec<_> = state_transitions.keys().cloned().collect();
                states.sort();
                let mut result = vec![DebugInstance {
                    path: path.clone(),
                    model: model_name.clone(),
                    states,
                }];
                let mut children: Vec<_> = state_impls.iter().collect();
                children.sort_by_key(|(name, _)| *name);
                for (_, child) in children {
                    result.extend(child.borrow().debug_instances());
                }
                result
            }
            UnitKind::Parallel { units, .. } | UnitKind::Sequential { units, .. } => units
                .iter()
                .flat_map(|u| u.borrow().debug_instances())
                .collect(),
        }
    }
}
