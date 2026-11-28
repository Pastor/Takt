//! Контракт единственного писателя общей переменной.
use takt_lang::diagnostics::Level;

const CONFLICT: &str = r#"
var shared: u8 := 0;
model A { start S { always { shared := 1; } } }
model B { start S { always { shared := 2; } } }
start Main = A | B;
"#;

#[test]
fn multiple_models_writing_shared_variable_are_an_error() {
    let diagnostics = takt_lang::collect_compile_diagnostics("writers.takt", CONFLICT, &[], false);
    assert!(
        diagnostics
            .iter()
            .any(|d| d.code.as_deref() == Some("SE-133") && d.level == Level::Error),
        "{diagnostics:?}"
    );
}
