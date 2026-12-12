//! Позиции моста принадлежат исходнику диагностики, а не активному редактору.

use super::*;
use std::collections::BTreeMap;

fn at(file: u32, source: &str, token: &str, name: Option<&str>) -> Diagnostic {
    let offset = source.find(token).unwrap() as u32;
    Diagnostic::error(Location::Source(file, offset, offset + 1), String::new())
        .with_file_if_unset(name)
}

#[test]
fn imported_text_is_resolved_by_its_exact_loader_key() {
    let child = "// Кириллица\n\n\n\n\n      ошибка\n";
    let _project = memory::install(BTreeMap::from([
        ("a/ports.takt".into(), "ошибка".into()),
        ("b/ports.takt".into(), child.into()),
    ]));
    let diagnostic = at(7, child, "ошибка", Some("./b/ports.takt"));
    let value = DiagnosticJson::of(&diagnostic, "короткий корень");
    assert_eq!((value.line, value.column), (Some(6), Some(7)));
    assert_eq!(value.file.as_deref(), Some("./b/ports.takt"));
}

#[test]
fn root_source_wins_over_a_stale_project_copy() {
    let root = "// Сохранён не этот текст\n  ошибка";
    let _project = memory::install(BTreeMap::from([("app.takt".into(), "ошибка".into())]));
    let value = DiagnosticJson::of(&at(0, root, "ошибка", Some("app.takt")), root);
    assert_eq!((value.line, value.column), (Some(2), Some(3)));
}

#[test]
fn missing_imports_never_borrow_root_coordinates_or_read_disk() {
    let _project = memory::install(BTreeMap::new());
    for path in [None, Some("Cargo.toml"), Some("missing.takt")] {
        let diagnostic = at(2, "ошибка", "ошибка", path);
        let value = DiagnosticJson::of(&diagnostic, "ошибка");
        assert_eq!((value.line, value.column), (None, None));
    }
    let value = DiagnosticJson::of(
        &Diagnostic::error(Location::Codegen, String::new()),
        "ошибка",
    );
    assert_eq!((value.line, value.column), (None, None));
}

#[test]
fn imported_context_is_not_retained_by_the_next_request() {
    let diagnostic = at(1, "\n\nошибка", "ошибка", Some("lib.takt"));
    {
        let _project = memory::install(BTreeMap::from([("lib.takt".into(), "\n\nошибка".into())]));
        assert_eq!(DiagnosticJson::of(&diagnostic, "").line, Some(3));
    }
    assert_eq!(DiagnosticJson::of(&diagnostic, "").line, None);
}

#[test]
fn string_export_positions_share_the_same_memory_source() {
    let text = "// Русский текст\n\n    ошибка";
    let _project = memory::install(BTreeMap::from([("lib.takt".into(), text.into())]));
    let diagnostic = at(1, text, "ошибка", Some("lib.takt"));
    assert_eq!(
        takt_lang::diagnostics::position_prefix(&diagnostic),
        "lib.takt:3:5: "
    );
    let note = takt_lang::diagnostics::Note {
        loc: diagnostic.loc,
        message: String::new(),
    };
    assert_eq!(
        takt_lang::diagnostics::note_position_prefix(&diagnostic, &note),
        "3:5: "
    );
    let unknown = at(1, text, "ошибка", Some("Cargo.toml"));
    assert_eq!(
        takt_lang::diagnostics::position_prefix(&unknown),
        "Cargo.toml: "
    );
}
