//! Позиции импортов проверяются через настоящие операции ядра.

use crate::compile::compile;
use serde_json::{Value, json};
use std::collections::BTreeMap;

const PORTS: &str = "\n// Русский комментарий\nmodel Device {\n  in accepted:i32;\n\n      in rejected:u64;\n  start Idle;\n}\n";
const BROKEN: &str = "\n// Русский комментарий\nmodel Device {\n  start Idle {\n\n    always { missing := 1; }\n  }\n}\n";

fn json(text: String) -> Value {
    serde_json::from_str(&text).unwrap()
}

fn check_position(value: &Value, code: &str, file: &str, line: u64, column: u64) {
    assert_eq!(value["ok"], false, "{value}");
    let error = &value["error"];
    assert_eq!(error["code"], code, "{value}");
    assert_eq!(error["file"], file, "{value}");
    assert_eq!(error["line"], line, "{value}");
    assert_eq!(error["column"], column, "{value}");
}

#[test]
fn simintech_refusal_uses_the_owning_import_in_each_form() {
    for import in [
        "import \"ports.takt\";",
        "import {Device} from \"ports.takt\";",
        "import \"ports.takt\" as Library;",
        "import * as Library from \"ports.takt\";",
        "import {Device} from \"./ports.takt\";",
    ] {
        let root = format!("{import}\nstart Main=Device;");
        let value = json(compile(
            "c",
            "--simintech",
            &root,
            "app.takt",
            BTreeMap::from([("ports.takt".into(), PORTS.into())]),
        ));
        check_position(&value, "CC-027", "ports.takt", 6, 7);
    }
    let direct = format!("{PORTS}start Main=Device;");
    check_position(
        &json(compile(
            "c",
            "--simintech",
            &direct,
            "app.takt",
            BTreeMap::new(),
        )),
        "CC-027",
        "app.takt",
        6,
        7,
    );
}

#[test]
fn transitive_and_same_basename_imports_keep_their_identity() {
    for (root, files, owner) in [
        (
            "import {Device as Machine} from \"middle.takt\";\nstart Main=Machine;",
            BTreeMap::from([
                ("ports.takt".into(), PORTS.into()),
                (
                    "middle.takt".into(),
                    "import {Device} from \"ports.takt\";".into(),
                ),
            ]),
            "ports.takt",
        ),
        (
            "import {First} from \"a/ports.takt\"; import {Device} from \"b/ports.takt\";\nstart Main=First | Device;",
            BTreeMap::from([
                (
                    "a/ports.takt".into(),
                    "model First { in accepted:i32; start Idle; }".into(),
                ),
                ("b/ports.takt".into(), PORTS.into()),
            ]),
            "b/ports.takt",
        ),
    ] {
        check_position(
            &json(compile("c", "--simintech", root, "app.takt", files)),
            "CC-027",
            owner,
            6,
            7,
        );
    }
}

#[test]
fn semantic_errors_match_compile_simulation_and_verify() {
    let root = "import {Device} from \"ports.takt\";\nstart Main=Device;";
    let files = BTreeMap::from([("ports.takt".into(), BROKEN.into())]);
    let compiled = json(compile("c", "", root, "app.takt", files.clone()));
    let simulated = json(crate::sim::open(root, "", 0, 0, files.clone(), None));
    let verified = json(crate::verify::verify(
        serde_json::from_value(json!({
            "source": root, "files": files, "filename": "app.takt", "revision": "test",
        }))
        .unwrap(),
    ));
    for value in [compiled, simulated, verified] {
        check_position(&value, "SE-003", "ports.takt", 6, 14);
    }
}

#[test]
fn generated_warnings_are_stamped_before_the_file_table_is_dropped() {
    let child = "// Русский комментарий\nmodel Device {\n  start Idle {\n    always { debug(\"такт\"); }\n  }\n}\n";
    let root = "import {Device} from \"ports.takt\"; start Main=Device;";
    let value = json(compile(
        "c",
        "",
        root,
        "app.takt",
        BTreeMap::from([("ports.takt".into(), child.into())]),
    ));
    assert_eq!(value["ok"], true, "{value}");
    let warning = value["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["code"] == "CC-024")
        .unwrap();
    assert_eq!(warning["file"], "ports.takt", "{value}");
    assert_eq!(warning["line"], 4, "{value}");
    assert_eq!(warning["column"], 14, "{value}");
}

#[test]
fn external_map_warnings_do_not_borrow_the_first_imports_file_id() {
    let root = "import {Device} from \"ports.takt\";\nstart Main=Device;";
    let child =
        "\n\nmodel Device {\n  out seen:u8 at 0x100;\n  start Idle { always { seen := 1; } }\n}\n";
    let map = "\n\n\n\nseen = 0x200;\nMISSING = 0x300;\n";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        let value = json(compile(
            target,
            "--address-map board.takt-map",
            root,
            "app.takt",
            BTreeMap::from([
                ("ports.takt".into(), child.into()),
                ("board.takt-map".into(), map.into()),
            ]),
        ));
        assert_eq!(value["ok"], true, "{target}: {value}");
        let warnings = value["warnings"].as_array().unwrap();
        for (code, line) in [("SE-050", 5), ("SE-051", 6)] {
            let warning = warnings.iter().find(|w| w["code"] == code).unwrap();
            assert_eq!(warning["file"], "board.takt-map", "{target}: {value}");
            assert_eq!(warning["line"], line, "{target}: {value}");
            assert_eq!(warning["column"], 1, "{target}: {value}");
        }
    }
}

#[test]
fn active_root_import_and_map_keep_three_separate_sources() {
    let root = "\n// Root has unsaved edits\nmodel Logger {\n  start Log {\n    always { debug(\"root\"); }\n  }\n}\nimport {Device} from \"ports.takt\";\nstart Main=Logger | Device;";
    let child = "\n// Child own source\nmodel Device {\n  out seen:u8 at 0x100;\n  start Idle {\n    always { debug(\"child\"); seen:=1; }\n  }\n}";
    let map = "\n\n\n\nseen = 0x200;\nMISSING = 0x300;\n";
    let value = json(compile(
        "c-hal",
        "--address-map board.takt-map",
        root,
        "app.takt",
        BTreeMap::from([
            ("app.takt".into(), "start Stale;".into()),
            ("ports.takt".into(), child.into()),
            ("board.takt-map".into(), map.into()),
        ]),
    ));
    assert_eq!(value["ok"], true, "{value}");
    let warnings = value["warnings"].as_array().unwrap();
    for (code, file, line, column) in [
        ("CC-024", "app.takt", 5, 14),
        ("CC-024", "ports.takt", 6, 14),
        ("SE-050", "board.takt-map", 5, 1),
        ("SE-051", "board.takt-map", 6, 1),
    ] {
        let warning = warnings
            .iter()
            .find(|w| w["code"] == code && w["file"] == file)
            .unwrap();
        assert_eq!(warning["line"], line, "{value}");
        assert_eq!(warning["column"], column, "{value}");
    }
}

#[test]
fn legacy_compile_input_does_not_guess_external_warning_ownership() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let root = "import {Device} from \"ports.takt\"; start Main=Device;";
    let child = "model Device { out seen:u8 at 0x100; start Idle { always { seen:=1; } } }";
    let _project = takt_lang::semantic::import::memory::install(BTreeMap::from([(
        "ports.takt".into(),
        child.into(),
    )]));
    let external = takt_lang::parse_address_map("seen=0x200;", 1).unwrap();
    let options = takt_lang::GenerateOptions::default();
    let search = takt_lang::compile::project_search_paths();
    let input = CompileInput {
        external: &external,
        ..CompileInput::new("app.takt", root, &search, &options)
    };
    let output = compile_texts(Target::CHal, &input).unwrap();
    let warning = output
        .warnings
        .iter()
        .find(|d| d.code.as_deref() == Some("SE-050"))
        .unwrap();
    assert_eq!(warning.file, None);
    assert_eq!(warning.loc, external[0].loc);
}
