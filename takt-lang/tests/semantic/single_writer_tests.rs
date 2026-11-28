//! Контракт единственного писателя общей переменной.
use takt_lang::diagnostics::Level;

const CONFLICT: &str = r#"
var shared: u8 := 0;
model A { start S { always { shared := 1; } } }
model B { start S { always { shared := 2; } } }
start Main = A | B;
"#;

const MULTIPLE_CONFLICTS: &str = r#"
var z_first: u8 := 0;
var a_second: u8 := 0;
model A { start S { always { z_first := 1; a_second := 1; } } }
model B { start S { always { z_first := 2; a_second := 2; } } }
start Main = A | B;
"#;

#[test]
fn first_error_matches_normalized_diagnostics_for_every_target() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let options = takt_lang::GenerateOptions::default();
    let expected = codes(MULTIPLE_CONFLICTS);
    assert_eq!(expected.len(), 2, "{expected:?}");
    assert!(expected[0].message.contains("z_first"));
    for target in Target::ALL {
        let error = compile_texts(
            target,
            &CompileInput::new("writers.takt", MULTIPLE_CONFLICTS, &[], &options),
        )
        .unwrap_err();
        assert_eq!(error.loc, expected[0].loc, "{target:?}");
        assert_eq!(error.file, expected[0].file, "{target:?}");
        assert_eq!(error.code, expected[0].code, "{target:?}");
        assert_eq!(error.message, expected[0].message, "{target:?}");
    }
}

#[test]
fn model_policy_returns_normalized_errors_and_warnings() {
    use takt_lang::diagnostics::FileTable;
    let (ast, _) = takt_lang::parse(MULTIPLE_CONFLICTS, 0).unwrap();
    let mut files = FileTable::new("writers.takt");
    let mut options = takt_lang::GenerateOptions::default();
    let expected = codes(MULTIPLE_CONFLICTS);
    let error = takt_lang::pipeline::construct_model_with_options(&ast, &[], &mut files, &options)
        .unwrap_err();
    assert_eq!(error.loc, expected[0].loc);
    assert_eq!(error.file, expected[0].file);
    options.allow_multiple_writers = true;
    let (_, warnings) =
        takt_lang::pipeline::construct_model_with_options(&ast, &[], &mut files, &options).unwrap();
    assert_eq!(warnings.len(), 2);
    assert!(warnings.iter().all(|d| d.level == Level::Warning));
    assert_eq!(warnings[0].loc, expected[0].loc);
    assert_eq!(warnings[1].loc, expected[1].loc);
}

#[test]
fn first_writer_error_preserves_root_and_imported_file_order() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let directory = tempfile::tempdir().unwrap();
    let library = directory.path().join("library.takt");
    std::fs::write(&library, "var a_library: u8 := 0;\n").unwrap();
    let source = "import \"library.takt\";\nvar z_root: u8 := 0;\n\
model A { start S { always { z_root := 1; a_library := 1; } } }\n\
model B { start S { always { z_root := 2; a_library := 2; } } }\n\
start Main = A | B;\n";
    let search = [directory.path().display().to_string()];
    let expected = takt_lang::collect_compile_diagnostics("main.takt", source, &search, false);
    assert_eq!(expected.len(), 2, "{expected:?}");
    assert_eq!(expected[0].file.as_deref(), Some("main.takt"));
    assert_eq!(expected[1].file.as_deref(), library.to_str());
    let options = takt_lang::GenerateOptions::default();
    let error = compile_texts(
        Target::C,
        &CompileInput::new("main.takt", source, &search, &options),
    )
    .unwrap_err();
    assert_eq!(error.loc, expected[0].loc);
    assert_eq!(error.file, expected[0].file);
}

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

fn codes(source: &str) -> Vec<takt_lang::diagnostics::Diagnostic> {
    takt_lang::collect_compile_diagnostics("writers.takt", source, &[], false)
}

fn assert_conflict(source: &str) {
    let ds = codes(source);
    assert!(
        ds.iter().any(|d| d.code.as_deref() == Some("SE-133")),
        "{ds:?}"
    );
    assert!(
        ds.iter().all(|d| d.code.as_deref() == Some("SE-133")),
        "{ds:?}"
    );
}

fn assert_valid(source: &str) {
    assert!(codes(source).is_empty(), "{:?}", codes(source));
}

#[test]
fn one_writer_many_readers_and_repeated_assignments_are_valid() {
    assert_valid(
        r#"
var shared: u8 := 0;
model Writer { start S { enter { shared := 0; } always { shared := 1; shared := 2; } } }
model Reader { var seen: u8 := 0; start S { always { seen := shared; } } }
start Main = Writer | Reader | Reader;
"#,
    );
}

#[test]
fn repeated_writer_instances_are_distinct_but_their_own_variables_are_not_shared() {
    assert_conflict(
        r#"
var shared: u8 := 0;
model Writer { start S { always { shared := 1; } } }
start Main = Writer | Writer;
"#,
    );
    assert_valid(
        r#"
model Writer { var own: u8 := 0; start S { always { own := 1; } } }
start Main = Writer | Writer;
"#,
    );
}

#[test]
fn root_and_child_are_distinct_writers() {
    assert_conflict(
        r#"
var shared: u8 := 0;
always { shared := 1; }
model A { start S { always { shared := 2; } } }
start Main = A;
"#,
    );
}

#[test]
fn sequential_composition_is_also_checked() {
    assert_conflict(&CONFLICT.replace("A | B", "A + B"));
}

#[test]
fn inactive_definitions_do_not_create_a_writer() {
    assert_valid(&CONFLICT.replace("A | B", "A"));
}

#[test]
fn nested_shared_variables_are_scoped_to_parent_instance() {
    assert_conflict(
        r#"
model Outer {
    var shared: u8 := 0;
    model A { start S { always { shared := 1; } } }
    model B { start S { always { shared := 2; } } }
    start Main = A | B;
}
start Main = Outer;
"#,
    );
    assert_valid(
        r#"
model Outer {
    var shared: u8 := 0;
    model A { start S { always { shared := 1; } } }
    start Main = A;
}
start Main = Outer | Outer;
"#,
    );
}

#[test]
fn lexical_shadowing_and_block_locals_do_not_alias_shared_declaration() {
    assert_valid(
        r#"
var shared: u8 := 0;
model A { start S { always { shared := 1; } } }
model B { var shared: u8 := 0; start S { always { shared := 2; } } }
model C { start S { always { var shared: u8 := 0; shared := 3; } } }
start Main = A | B | C;
"#,
    );
}

#[test]
fn calls_to_shared_function_are_writes_by_the_calling_model() {
    assert_conflict(
        r#"
var shared: u8 := 0;
fn write() { shared := 1; }
model A { start S { always { write(); } } }
model B { start S { always { write(); } } }
start Main = A | B;
"#,
    );
    assert_valid(
        r#"
var shared: u8 := 0;
fn unused_write() { shared := 1; }
model A { start S { always { shared := 2; } } }
start Main = A;
"#,
    );
}

#[test]
fn function_parameters_with_same_name_are_local() {
    assert_valid(
        r#"
var shared: u8 := 0;
fn local(shared: u8) -> u8 { shared := 1; return shared; }
model A { var seen: u8 := 0; start S { always { seen := local(0); } } }
model B { start S { always { shared := 2; } } }
start Main = A | B;
"#,
    );
}

#[test]
fn array_elements_and_structure_fields_share_the_whole_variable() {
    assert_conflict(
        r#"
var shared: [u8; 2] := {0, 0};
model A { start S { always { shared[0] := 1; } } }
model B { start S { always { shared[1] := 2; } } }
start Main = A | B;
"#,
    );
    assert_conflict(
        r#"
struct Pair { a: u8, b: u8 }
var shared: Pair := {0, 0};
model A { start S { always { shared.a := 1; } } }
model B { start S { always { shared.b := 2; } } }
start Main = A | B;
"#,
    );
}

#[test]
fn output_port_is_a_shared_writable_declaration() {
    assert_conflict(&CONFLICT.replace("var shared: u8 := 0;", "out shared: u8 at 16;"));
}

#[test]
fn allow_flag_preserves_warning_in_all_compile_targets() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let source = CONFLICT;
    for target in Target::ALL {
        let options = takt_lang::GenerateOptions::default();
        let input = CompileInput::new("writers.takt", source, &[], &options);
        let error = compile_texts(target, &input).unwrap_err();
        assert_eq!(
            error.code.as_deref(),
            Some("SE-133"),
            "{target:?}: {error:?}"
        );
        let mut options = options;
        options.allow_multiple_writers = true;
        let input = CompileInput::new("writers.takt", source, &[], &options);
        let output = compile_texts(target, &input).unwrap();
        assert!(!output.files.is_empty(), "{target:?}");
        let warnings = output
            .warnings
            .iter()
            .filter(|d| d.code.as_deref() == Some("SE-133"))
            .collect::<Vec<_>>();
        assert_eq!(warnings.len(), 1, "{target:?}: {:?}", output.warnings);
        assert_eq!(warnings[0].level, Level::Warning);
        assert_eq!(warnings[0].file.as_deref(), Some("writers.takt"));
    }
}

#[test]
fn relaxed_diagnostics_keep_other_errors() {
    let source = CONFLICT.replace(
        "var shared: u8 := 0;",
        "var shared: u8 := 0; var bad: bit := 3;",
    );
    let mut options = takt_lang::GenerateOptions::default();
    options.allow_multiple_writers = true;
    let ds = takt_lang::pipeline::collect_compile_diagnostics_with_options(
        "writers.takt",
        &source,
        &[],
        &options,
    );
    assert!(ds.iter().any(|d| d.level == Level::Error), "{ds:?}");
    assert!(
        ds.iter()
            .any(|d| d.code.as_deref() == Some("SE-133") && d.level == Level::Warning),
        "{ds:?}"
    );
}

#[test]
fn writes_in_loop_steps_branches_and_target_blocks_are_seen() {
    for body in [
        "for var i: u8 := 0; i < 1; shared := shared + 1 { i := i + 1; }",
        "if true { shared := 1; }",
        "match 1 { 1 => { shared := 1; } }",
        "assembly \"c\" { shared := 1; }",
    ] {
        let source = CONFLICT.replace("shared := 1;", body);
        assert_conflict(&source);
    }
}

#[test]
fn bit_writes_are_writes_of_their_base_variable() {
    assert_conflict(
        &CONFLICT
            .replace("shared := 1;", "shared.0 := true;")
            .replace("shared := 2;", "shared.1 := false;"),
    );
}

#[test]
fn functions_called_from_transition_conditions_are_seen() {
    assert_conflict(
        r#"
var shared: u8 := 0;
fn write() -> bit { shared := 1; return true; }
model A { start S { ref S: write(); } }
model B { start S { ref S: write(); } }
start Main = A | B;
"#,
    );
}

#[test]
fn direct_tree_construction_is_strict() {
    let (ast, _) = takt_lang::parse(CONFLICT, 0).unwrap();
    let error = takt_lang::semantic::tree::construct_model(&ast, None, &[]).unwrap_err();
    assert_eq!(error.code.as_deref(), Some("SE-133"));
}

#[test]
fn diagnostic_names_declaration_and_writer_instances_deterministically() {
    let ds = codes(CONFLICT);
    let diagnostic = ds
        .iter()
        .find(|d| d.code.as_deref() == Some("SE-133"))
        .unwrap();
    assert!(diagnostic.message.contains("shared"));
    assert!(diagnostic.message.contains(":A") && diagnostic.message.contains(":B"));
    assert_eq!(diagnostic.notes.len(), 2);
    assert_eq!(format!("{ds:?}"), format!("{:?}", codes(CONFLICT)));
}

#[test]
fn named_condition_used_as_expression_keeps_function_writes() {
    assert_conflict(
        r#"
var shared: u8 := 0;
fn write() -> bit { shared := 1; return true; }
cond Write = write();
model A { var seen: bit := false; start S { always { seen := Write; } } }
model B { start S { always { shared := 2; } } }
start Main = A | B;
"#,
    );
}

#[test]
fn corpus_fixture_demonstrates_multiple_writer_diagnostic() {
    assert_conflict(include_str!(
        "../data/semantic/invalid/multiple_shared_writers.takt"
    ));
}

#[test]
fn slice_writes_are_writes_of_their_base_variable() {
    assert_conflict(
        r#"
var shared: [u8; 4] := {0, 0, 0, 0};
model A { start S { always { shared[0:2] := {1, 1}; } } }
model B { start S { always { shared[2:4] := {2, 2}; } } }
start Main = A | B;
"#,
    );
}

#[test]
fn imported_function_writes_share_the_imported_declaration() {
    let directory = tempfile::tempdir().unwrap();
    let library = directory.path().join("library.takt");
    std::fs::write(&library, "var shared: u8 := 0; fn write() { shared := 1; }").unwrap();
    let source = r#"import "library.takt";
model A { start S { always { write(); } } }
model B { start S { always { write(); } } }
start Main = A | B;
"#;
    let ds = takt_lang::collect_compile_diagnostics(
        "main.takt",
        source,
        &[directory.path().display().to_string()],
        false,
    );
    let diagnostic = ds
        .iter()
        .find(|d| d.code.as_deref() == Some("SE-133"))
        .expect("imported shared variable has two writers");
    assert_eq!(diagnostic.file.as_deref(), library.to_str());
}

#[test]
fn target_diagnostics_have_independent_single_writer_fixtures() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let options = takt_lang::GenerateOptions::default();
    let port = include_str!("../data/shared_writers/numeric_port_bit.takt");
    let output = compile_texts(
        Target::StAt,
        &CompileInput::new("port.takt", port, &[], &options),
    )
    .unwrap();
    assert!(
        output
            .warnings
            .iter()
            .any(|d| d.code.as_deref() == Some("ST-006"))
    );
    let params = include_str!("../data/shared_writers/distinct_parameter_sets.takt");
    let error = compile_texts(
        Target::Sv,
        &CompileInput::new("params.takt", params, &[], &options),
    )
    .unwrap_err();
    assert_eq!(error.code.as_deref(), Some("SV-016"));
}
