//! Полный контракт verify для браузера; алгоритм остаётся в takt-lang.

use crate::reply;
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;
use takt_lang::diagnostics::{FileTable, Location};
use takt_lang::semantic::{ModelNode, import::memory};
use takt_lang::{VerifyScope, parse, semantic::tree::construct_model_with_files};

/// Снимок исходников и непрозрачный идентификатор ревизии потребителя.
#[derive(Debug, Deserialize)]
pub struct Request {
    source: String,
    revision: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    files: BTreeMap<String, String>,
}

/// Проверяет все обязательства файла, включая вложенные декларации.
/// Импорты разрешаются из снимка проекта и исключаются областью `file`.
pub fn verify(request: Request) -> String {
    let _project = memory::install(request.files);
    let ast = match parse(&request.source, 0) {
        Ok((ast, _)) => ast,
        Err(errors) => return reply::failed(&errors[0], &request.source),
    };
    let mut files = FileTable::new(&request.filename);
    let model = match construct_model_with_files(
        &ast,
        None,
        &crate::compile::project_search_paths(),
        &mut files,
        false,
    ) {
        Ok(model) => model,
        Err(error) => {
            let path = files.path_of(&error.loc);
            return reply::failed(&error.with_file_if_unset(path), &request.source);
        }
    };
    let mut nodes = Vec::new();
    collect_nodes(&model.borrow(), &[], &mut nodes);
    let report = takt_lang::verify_all_scoped(model, false, VerifyScope::File).report();
    reply::ok(json!({
        "revision": request.revision,
        "filename": request.filename,
        "report": report,
        "nodes": nodes,
    }))
}

fn collect_nodes(model: &ModelNode, path: &[String], nodes: &mut Vec<serde_json::Value>) {
    for state in model.states.values() {
        if let Location::Source(0, start, end) = state.loc() {
            nodes.push(json!({"model_path": path, "state": state.name(),
                "source": {"file": 0, "start": start, "end": end}}));
        }
    }
    for (name, child) in &model.models {
        let mut nested = path.to_vec();
        nested.push(name.clone());
        collect_nodes(&child.borrow(), &nested, nodes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(source: &str) -> serde_json::Value {
        serde_json::from_str(&verify(Request {
            source: source.into(),
            revision: "r1".into(),
            filename: "model.takt".into(),
            files: BTreeMap::new(),
        }))
        .unwrap()
    }

    #[test]
    fn complete_report_cannot_hide_unchecked_obligations() {
        let value = check("formula \"smt\" { reachable(A) } : [LTL] G A; start A;");
        assert_eq!(value["ok"], true);
        assert_eq!(value["revision"], "r1");
        assert_eq!(value["report"]["schema_version"], 1);
        assert_eq!(value["report"]["summary"], "incomplete");
        assert_eq!(value["report"]["properties"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn all_five_statuses_and_source_navigation() {
        let value = check(include_str!(
            "../../web/tests/data/verify-all-statuses.takt"
        ));
        let props = value["report"]["properties"].as_array().unwrap();
        for status in [
            "proven",
            "violated",
            "unsupported",
            "budget_exhausted",
            "not_checked",
        ] {
            assert!(props.iter().any(|p| p["status"] == status), "{value}");
        }
        assert!(props[1]["counterexample"]["cycle"].is_array());
        assert_eq!(value["nodes"][0]["source"]["file"], 0);
    }

    #[test]
    fn imports_are_resolved_and_explicitly_excluded() {
        let request = Request {
            source: "import \"lib.takt\"; : [LTL] G A; start A;".into(),
            revision: "imports".into(),
            filename: "root.takt".into(),
            files: BTreeMap::from([("lib.takt".into(), ": [LTL] F B; start A; state B;".into())]),
        };
        let value: serde_json::Value = serde_json::from_str(&verify(request)).unwrap();
        assert_eq!(value["ok"], true, "{value}");
        assert_eq!(value["report"]["summary"], "proven", "{value}");
        assert_eq!(value["report"]["excluded_models"], json!(["Lib"]));
        assert_eq!(value["report"]["properties"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn declaration_path_and_state_scope_survive_the_bridge() {
        let value = check("model Inner { start A { : [LTL] F B; } state B; } start Root = Inner;");
        assert_eq!(value["ok"], true, "{value}");
        let property = &value["report"]["properties"][0];
        assert_eq!(property["boundary"]["model_path"], json!(["Inner"]));
        assert_eq!(property["boundary"]["state"], "A");
        assert!(
            value["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|node| node["model_path"] == json!(["Inner"]) && node["state"] == "A")
        );
    }

    #[test]
    fn empty_and_invalid_are_never_proven() {
        assert_eq!(check("start A;")["report"]["summary"], "incomplete");
        assert_eq!(check("start A {")["ok"], false);
    }
}
