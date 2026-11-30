//! Предупреждения адресов имеют отдельные маркеры обоих портов и экземпляров.
#![cfg(feature = "lsp")]
use takt_lang::lsp::lsp_types::{DiagnosticSeverity, NumberOrString};
use takt_lang::lsp::{collect_diagnostics, collect_diagnostics_at};

fn overlap(d: &takt_lang::lsp::lsp_types::Diagnostic) -> bool {
    d.code == Some(NumberOrString::String("SE-139".into()))
}

#[test]
fn physical_overlap_editor_marks_both_declarations() {
    let source = "out первый: u8 at 0x100;\nout второй: u8 at 0x100;\nstart S { always { первый := 1; второй := 2; } }";
    let diagnostics: Vec<_> = collect_diagnostics(source)
        .into_iter()
        .filter(overlap)
        .collect();
    assert_eq!(diagnostics.len(), 2, "{diagnostics:?}");
    assert!(
        diagnostics
            .iter()
            .all(|d| d.severity == Some(DiagnosticSeverity::WARNING))
    );
    assert_eq!(diagnostics[0].range.start.line, 0);
    assert_eq!(diagnostics[1].range.start.line, 1);
    assert!(diagnostics[0].message.contains("первый") && diagnostics[0].message.contains("второй"));
}

#[test]
fn physical_overlap_editor_marks_repeated_instance_sites() {
    let source =
        "model A { out port: u8 at 0x100; start S { always { port := 1; } } }\nstart Main = A | A;";
    let diagnostics: Vec<_> = collect_diagnostics(source)
        .into_iter()
        .filter(overlap)
        .collect();
    assert_eq!(diagnostics.len(), 3, "{diagnostics:?}");
    assert_eq!(
        diagnostics
            .iter()
            .filter(|d| d.range.start.line == 1)
            .count(),
        2
    );
}

#[test]
fn physical_overlap_editor_links_related_declarations_across_files() {
    let directory = tempfile::tempdir().unwrap();
    let library = directory.path().join("library.takt");
    std::fs::write(
        &library,
        "model A { out port: u8 at 0x100; start S { always { port := 1; } } }",
    )
    .unwrap();
    let input = directory.path().join("main.takt");
    let source = "import { A } from \"library.takt\";\nout local: u8 at 0x100;\nstart Main = A;";
    std::fs::write(&input, source).unwrap();
    let diagnostics: Vec<_> = collect_diagnostics_at(input.to_str().unwrap(), source, &[])
        .into_iter()
        .filter(overlap)
        .collect();
    assert!(!diagnostics.is_empty(), "{diagnostics:?}");
    let related = diagnostics[0].related_information.as_ref().unwrap();
    assert!(
        related
            .iter()
            .any(|r| r.location.uri.as_str().ends_with("library.takt"))
    );
    assert!(
        related
            .iter()
            .any(|r| r.location.uri.as_str().ends_with("main.takt"))
    );
}

#[test]
fn physical_overlap_editor_preserves_disjoint_fields_and_unknown_addresses() {
    for source in [
        "out first: bit at 0x100:1; out second: bit at 0x100:2; start S;",
        "out first: u8 at 0; out second: u8; address second = MISSING; start S;",
    ] {
        assert!(!collect_diagnostics(source).iter().any(overlap));
    }
}
