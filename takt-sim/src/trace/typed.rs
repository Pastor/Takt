//! Точная трасса портов: тип и значение отделены от округлённой печатной формы.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Значение одного порта конкретного экземпляра.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Cell {
    pub instance: String,
    pub source: String,
    pub port: String,
    #[serde(rename = "type")]
    pub ty: String,
    /// Знак машинного скалярного представления.
    pub signed: bool,
    pub value: serde_json::Value,
}

/// Один выполненный такт с модельным временем в наносекундах.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    pub tick: usize,
    pub now_ns: i64,
    pub ports: BTreeMap<String, Cell>,
}

/// Первое расхождение, включая отсутствие целого такта или порта.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Difference {
    pub tick: usize,
    pub instance: String,
    pub port: String,
    pub expected: serde_json::Value,
    pub actual: serde_json::Value,
}

/// Сравнивает типы и точные значения; целые не проходят через float.
pub fn first_difference(expected: &[Frame], actual: &[Frame]) -> Option<Difference> {
    for index in 0..expected.len().max(actual.len()) {
        let (Some(left), Some(right)) = (expected.get(index), actual.get(index)) else {
            return Some(Difference {
                tick: index + 1,
                instance: String::new(),
                port: "$frame".into(),
                expected: serde_json::to_value(expected.get(index)).ok()?,
                actual: serde_json::to_value(actual.get(index)).ok()?,
            });
        };
        if left.tick != right.tick || left.now_ns != right.now_ns {
            return Some(Difference {
                tick: left.tick,
                instance: String::new(),
                port: "$time".into(),
                expected: serde_json::json!([left.tick, left.now_ns]),
                actual: serde_json::json!([right.tick, right.now_ns]),
            });
        }
        for key in left.ports.keys().chain(right.ports.keys()) {
            if left.ports.get(key) != right.ports.get(key) {
                let cell = left.ports.get(key).or_else(|| right.ports.get(key))?;
                return Some(Difference {
                    tick: left.tick,
                    instance: cell.instance.clone(),
                    port: cell.port.clone(),
                    expected: serde_json::to_value(left.ports.get(key)).ok()?,
                    actual: serde_json::to_value(right.ports.get(key)).ok()?,
                });
            }
        }
    }
    None
}
