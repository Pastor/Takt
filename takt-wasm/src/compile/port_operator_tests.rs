//! TAKT-724: browser compilation and editor services use the same AST.
use super::*;
use serde_json::Value;
fn json(s: String) -> Value {
    serde_json::from_str(&s).unwrap()
}
const SOURCE: &str = "in sensor: u8;\nout led: u8;\nvar value: u8 := 0;\nstart S { always { sensor -> value; led <- value + 1; } }\n";
#[test]
fn port_operators_browser_targets_match_assignment() {
    let old = SOURCE
        .replace("sensor -> value", "value := sensor")
        .replace("led <- value + 1", "led := value + 1");
    for target in ["c", "st", "rust", "sv"] {
        let new = json(compile(target, "ports.takt", SOURCE, "", BTreeMap::new()));
        let old = json(compile(target, "ports.takt", &old, "", BTreeMap::new()));
        assert_eq!(new["ok"], true, "{new}");
        assert_eq!(new, old, "{target}");
    }
}
#[test]
fn port_operators_editor_preserves_bindings_and_spelling() {
    let formatted = json(crate::editor::format(SOURCE));
    assert_eq!(formatted["ok"], true, "{formatted}");
    assert!(formatted.to_string().contains("sensor -> value"));
    assert!(formatted.to_string().contains("led <- value + 1"));
    let old = SOURCE
        .replace("sensor -> value", "value := sensor")
        .replace("led <- value + 1", "led := value + 1");
    let got = json(crate::editor::goto(SOURCE, 3, 20));
    assert_eq!(got["ok"], true, "{got}");
    // Body goto has the same documented coarse fallback for := and arrows.
    let baseline = json(crate::editor::goto(&old, 3, 29));
    assert_eq!(got["range"]["start_line"], baseline["range"]["start_line"]);
    let renamed = json(crate::editor::rename(SOURCE, 2, 5, "sample"));
    assert_eq!(renamed["ok"], true, "{renamed}");
    assert_eq!(renamed["edits"].as_array().unwrap().len(), 3, "{renamed}");
    let tokens = json(crate::editor::tokens(SOURCE));
    assert_eq!(tokens["ok"], true, "{tokens}");
    let operator = tokens["token_types"]
        .as_array()
        .unwrap()
        .iter()
        .position(|t| t == "operator")
        .unwrap() as u64;
    let mut line = 0;
    let mut col = 0;
    let mut highlighted = vec![];
    for token in tokens["data"].as_array().unwrap().chunks_exact(5) {
        let dl = token[0].as_u64().unwrap();
        line += dl;
        col = if dl == 0 { col } else { 0 } + token[1].as_u64().unwrap();
        if line == 3 && token[3].as_u64() == Some(operator) {
            let text = SOURCE.lines().nth(3).unwrap();
            highlighted.push(&text[col as usize..(col + token[2].as_u64().unwrap()) as usize]);
        }
    }
    assert!(highlighted.contains(&"->"), "{highlighted:?}");
    assert!(highlighted.contains(&"<-"), "{highlighted:?}");
}
