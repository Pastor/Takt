//! Полный импорт библиотеки открывает объявления, не создавая автомат файла.

use std::cell::RefCell;
use std::rc::Rc;
use takt_lang::diagnostics::Diagnostic;
use takt_lang::semantic::ModelNode;

const LIBRARY: &str = r#"
type Count = u8;
enum Direction { Up = 1, Down = 2 }
struct Position { floor: u8 }
const LIMIT: u8 := 4;
var passengers: Count := 0;
fn next_count(value: u8) -> u8 { return value + 1; }
cond HasRoom = passengers < LIMIT;
model Cabin {
    start Idle {
        always { passengers := next_count(passengers); }
        ref Idle: HasRoom;
    }
}
model Doors { start Closed; }
"#;

fn build(files: &[(&str, &str)], source: &str) -> Result<Rc<RefCell<ModelNode>>, Diagnostic> {
    let files = files
        .iter()
        .map(|(name, source)| (name.to_string(), source.to_string()))
        .collect();
    let _project = takt_lang::semantic::import::memory::install(files);
    let (ast, _) = takt_lang::parse(source, 0).expect("разбор потребителя");
    takt_lang::semantic::tree::construct_model(&ast, None, &[".".into()])
}

#[test]
fn whole_library_exposes_all_declaration_kinds_without_wrapper() {
    for import in [
        "import \"devices.takt\";",
        "import \"devices.takt\" as Devices;",
        "import * as Devices from \"devices.takt\";",
    ] {
        let source = format!("{import}\nstart System = Cabin | Doors;");
        let root = build(&[("devices.takt", LIBRARY)], &source).expect("импорт библиотеки");
        let scope = root.borrow();
        assert!(scope.models.contains_key("Cabin"));
        assert!(scope.models.contains_key("Doors"));
        assert!(!scope.models.contains_key("Devices"), "нет пустой обёртки");
        assert!(scope.variables.contains_key("passengers"));
        assert!(scope.variables.contains_key("LIMIT"));
        assert!(scope.functions.contains_key("next_count"));
        assert!(scope.conditions.contains_key("HasRoom"));
        for name in ["Count", "Direction", "Position"] {
            assert!(scope.types.contains_key(name), "импорт типа {name}");
        }
        let cabin = scope.models["Cabin"].borrow();
        let parent = cabin.upper.as_ref().and_then(|parent| parent.upgrade());
        assert!(parent.is_some_and(|parent| Rc::ptr_eq(&parent, &root)));
    }
}

#[test]
fn declarations_only_library_needs_neither_model_nor_start() {
    let root = build(
        &[("values.takt", "const MAX: u8 := 4; fn twice(x: u8) -> u8 { return x * 2; }")],
        "import \"values.takt\"; var value: u8 := 0; start Main { always { value := twice(MAX); } }",
    )
    .expect("чистая библиотека объявлений");
    assert!(root.borrow().models.is_empty());
}

#[test]
fn library_filename_does_not_shadow_a_local_model() {
    for source in [
        "model Values { start Running; } import \"values.takt\"; start Main = Values;",
        "import \"values.takt\"; model Values { start Running; } start Main = Values;",
    ] {
        build(&[("values.takt", "const LIMIT: u8 := 4;")], source)
            .expect("имя файла библиотеки не создаёт модель");
    }
}

#[test]
fn library_address_operator_reaches_the_exported_port_map() {
    let dir = tempfile::tempdir().expect("каталог пробы");
    std::fs::write(
        dir.path().join("devices.takt"),
        "out ready: bool; address ready = 0x40000100:3; model Panel { start Idle { always { ready := true; } } }",
    )
    .expect("библиотека с адресом");
    let app = dir.path().join("app.takt");
    std::fs::write(&app, "import \"devices.takt\"; start Main = Panel;").expect("потребитель");
    let result = std::process::Command::new(env!("CARGO_BIN_EXE_taktc"))
        .args(["address-map", "--emit", "map"])
        .arg("-I")
        .arg(dir.path())
        .arg(app)
        .output()
        .expect("выгрузка карты портов");
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let map = String::from_utf8(result.stdout).expect("карта UTF-8");
    assert!(map.contains("ready = 0x40000100:3;"), "{map}");
}

#[test]
fn transitive_library_lifts_models_and_their_common_declarations_once() {
    let root = build(
        &[
            ("base.takt", LIBRARY),
            (
                "middle.takt",
                "import \"base.takt\"; model Panel { start Waiting; }",
            ),
        ],
        "import \"middle.takt\"; start System = Cabin | Doors | Panel;",
    )
    .expect("транзитивная библиотека");
    assert_eq!(root.borrow().models.len(), 3);
    assert_eq!(root.borrow().variables.len(), 2);
}

#[test]
fn selective_import_of_a_model_from_a_transitive_library_keeps_dependencies() {
    build(
        &[
            ("base.takt", LIBRARY),
            ("middle.takt", "import \"base.takt\";"),
        ],
        "import { Cabin, passengers, LIMIT, next_count, HasRoom } from \"middle.takt\"; start System = Cabin;",
    )
    .expect("выборочный импорт из транзитивной библиотеки");
}

#[test]
fn file_alias_is_not_an_executable_library() {
    let error = build(
        &[("devices.takt", LIBRARY)],
        "import \"devices.takt\" as Hardware; start System = Hardware;",
    )
    .expect_err("библиотека сама не запускается");
    assert_eq!(error.code.as_deref(), Some("SE-001"));
    assert!(
        error
            .notes
            .iter()
            .any(|note| note.message.contains("библиотеки без состояний"))
    );
}

#[test]
fn executable_file_still_runs_under_its_alias() {
    let root = build(
        &[(
            "devices.takt",
            "model Motor { start Running; } start System = Motor;",
        )],
        "import \"devices.takt\" as Hardware; start System = Hardware;",
    )
    .expect("прежний контракт исполняемого файла");
    assert!(root.borrow().models.contains_key("Hardware"));
    assert!(!root.borrow().models.contains_key("Motor"));
}

#[test]
fn imported_names_still_refuse_collisions() {
    for (source, code) in [
        (
            "model Cabin { start Local; } import \"devices.takt\"; start System;",
            "SE-006",
        ),
        (
            "import \"devices.takt\"; model Cabin { start Local; } start System;",
            "SE-006",
        ),
        (
            "cond HasRoom = true; import \"devices.takt\"; start System;",
            "SE-008",
        ),
        (
            "var passengers: u8 := 0; import \"devices.takt\"; start System;",
            "SE-005",
        ),
        (
            "import \"devices.takt\"; import \"devices.takt\"; start System;",
            "SE-006",
        ),
    ] {
        let error = build(&[("devices.takt", LIBRARY)], source).expect_err(source);
        assert_eq!(error.code.as_deref(), Some(code), "{error:?}");
    }
}

#[test]
fn import_cycle_is_still_rejected() {
    let error = build(
        &[
            ("a.takt", "import \"b.takt\";"),
            ("b.takt", "import \"a.takt\";"),
        ],
        "import \"a.takt\"; start System;",
    )
    .expect_err("цикл импорта");
    assert!(error.message.contains("Циклическ"), "{error:?}");
}

#[test]
fn imported_machine_without_start_is_still_invalid() {
    let error = build(
        &[("broken.takt", "model Motor { state Running; }")],
        "import \"broken.takt\"; start System;",
    )
    .expect_err("у исполняемой модели start обязателен");
    assert_eq!(error.code.as_deref(), Some("SE-011"));
}
