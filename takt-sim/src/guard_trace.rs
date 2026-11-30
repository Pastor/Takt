//! Наблюдение штатных проверок переходов. Внешние функции не вызываются повторно.
use crate::eval::value::Value;
use serde::Serialize;
use std::cell::RefCell;

/// Одно реально вычисленное подвыражение, включая результат вызова функции.
#[derive(Clone, Debug, Serialize)]
pub struct GuardValue {
    pub expression: String,
    pub value: String,
}
/// Проверенный переход. После первого true остальные отсутствуют в журнале.
#[derive(Clone, Debug, Serialize)]
pub struct TransitionCheck {
    pub path: Vec<crate::Segment>,
    pub model: Option<String>,
    pub from: String,
    pub to: String,
    pub guard: String,
    pub result: Option<bool>,
    pub values: Vec<GuardValue>,
    pub truncated: bool,
}
thread_local! {
    static CAPTURE: RefCell<Option<(Vec<GuardValue>, bool)>> = const { RefCell::new(None) };
}
pub(crate) fn begin() {
    CAPTURE.with(|c| *c.borrow_mut() = Some((Vec::new(), false)));
}
pub(crate) fn end() -> (Vec<GuardValue>, bool) {
    CAPTURE.with(|c| c.borrow_mut().take().unwrap_or_default())
}
pub(crate) fn value(expression: impl FnOnce() -> String, value: &Value) {
    CAPTURE.with(|c| {
        if let Some((values, truncated)) = c.borrow_mut().as_mut() {
            if values.len() < 64 {
                values.push(GuardValue {
                    expression: expression().chars().take(256).collect(),
                    value: crate::signals::edit_value(value)
                        .map(|text| {
                            if matches!(value, Value::Duration(_)) {
                                format!("{text}ms")
                            } else {
                                text
                            }
                        })
                        .unwrap_or_else(|| crate::trace::format_value(value))
                        .chars()
                        .take(256)
                        .collect(),
                });
            } else {
                *truncated = true;
            }
        }
    });
}
/// Каталог экземпляров и допустимых состояний, в том числе неактивных.
#[derive(Clone, Debug, Serialize)]
pub struct DebugInstance {
    pub path: Vec<crate::Segment>,
    pub model: Option<String>,
    pub states: Vec<String>,
}
