//! Контракт результата проверки и честный отказ от общего успеха.

#[test]
fn external_obligation_cannot_hide_behind_ltl_success() {
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(
        file.path(),
        "formula \"smt\" { reachable(A) }\n: [LTL] G A; start A;",
    )
    .unwrap();
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_taktc"))
        .args(["verify", file.path().to_str().unwrap()])
        .output()
        .unwrap();
    assert!(
        !output.status.success(),
        "пропущенный smt дал успех: {}",
        String::from_utf8_lossy(&output.stdout)
    );
}

fn report(src: &str) -> takt_lang::verification::report::VerificationReport {
    let (ast, _) = takt_lang::parse(src, 0).unwrap();
    let model = takt_lang::semantic::tree::construct_model(&ast, None, &[]).unwrap();
    takt_lang::verify_all_scoped(model, false, takt_lang::VerifyScope::File).report()
}

#[test]
fn true_and_false_are_scoped_to_the_control_abstraction() {
    use takt_lang::verification::report::{Abstraction, Status, Summary};
    let r = report(": [LTL] G A, F B; start A; state B;");
    assert_eq!(r.summary, Summary::Violated);
    assert_eq!(r.properties[0].status, Status::Proven);
    assert_eq!(r.properties[1].status, Status::Violated);
    let c = r.properties[1].counterexample.as_ref().unwrap();
    assert_eq!(c.cycle, ["A"]);
    for p in &r.properties {
        assert_eq!(p.boundary.abstraction, Abstraction::ControlKripke);
        assert!(
            p.boundary
                .limitations
                .iter()
                .any(|s| s == "counterexample_may_be_spurious")
        );
        assert!(
            p.boundary
                .limitations
                .iter()
                .any(|s| s == "nested_implementations_not_expanded")
        );
    }
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(json["schema_version"], 1);
    assert_eq!(json["properties"][0]["status"], "proven");
    assert_eq!(json["properties"][1]["counterexample"]["cycle"][0], "A");
    assert_eq!(
        serde_json::from_value::<takt_lang::verification::report::VerificationReport>(json)
            .unwrap(),
        r
    );
}

#[test]
fn guarded_transition_does_not_claim_a_concrete_counterexample() {
    use takt_lang::verification::report::Status;
    let r = report("var x: bit := 0; : [LTL] G A; start A { ref B: x = 1; } state B;");
    assert_eq!(r.properties[0].status, Status::Violated);
    assert!(
        r.properties[0]
            .boundary
            .limitations
            .iter()
            .any(|l| l == "guards_ignored")
    );
    assert!(
        r.properties[0]
            .counterexample
            .as_ref()
            .unwrap()
            .cycle
            .contains(&"B".into())
    );
}

#[test]
fn data_unsupported_and_budget_have_distinct_statuses() {
    use takt_lang::verification::report::{Abstraction, Status, Summary};
    let data = report("var x: bit := 0; cond P = x = 0; : [LTL] G P; start A;");
    assert_eq!(
        data.properties[0].boundary.abstraction,
        Abstraction::DataKripke
    );
    assert_eq!(data.properties[0].status, Status::Violated);
    assert!(
        data.properties[0]
            .boundary
            .limitations
            .iter()
            .any(|l| l == "assignments_not_executed")
    );
    for (src, status, reason) in [
        (
            "var x: float := 0.0; cond P = x <= 1.0; : [LTL] G P; start A;",
            Status::Unsupported,
            "predicate_outside_subset",
        ),
        (
            "var a: u8 := 0; var b: u8 := 0; var c: u8 := 0; cond P = a <= b & b <= c; : [LTL] G P; start A;",
            Status::BudgetExhausted,
            "data_edge_limit",
        ),
    ] {
        let r = report(src);
        assert_eq!(r.summary, Summary::Incomplete);
        assert_eq!(r.properties[0].status, status);
        assert_eq!(r.properties[0].reason.as_deref(), Some(reason));
        assert_eq!(r.properties[0].unsupported_atoms, ["P"]);
        assert_eq!(r.properties[0].boundary.data_edge_limit, Some(1_000_000));
        assert!(r.properties[0].counterexample.is_none());
    }
}

#[test]
fn nested_declarations_have_unambiguous_paths_but_are_not_expanded() {
    let r = report(
        "model One { model Engine { : [LTL] G A; start A; } start Main = Engine; } model Two { model Engine { : [LTL] G B; start B; } start Main = Engine; } start Root = One;",
    );
    assert_eq!(r.properties.len(), 2);
    assert_eq!(r.properties[0].boundary.model_path, ["One", "Engine"]);
    assert_eq!(r.properties[1].boundary.model_path, ["Two", "Engine"]);
}

#[test]
fn external_obligations_and_runtime_guards_are_not_proven() {
    use takt_lang::verification::report::{Status, Summary};
    let r = report(
        "formula \"smt\" { reachable(A) } invariant Safe = true; : [LTL] G A; start A { formula \"smt\" { reachable(A) } always { if true { formula \"smt\" { reachable(A) } } } }",
    );
    assert_eq!(r.summary, Summary::Incomplete);
    assert_eq!(
        r.properties
            .iter()
            .filter(|p| p.status == Status::NotChecked)
            .count(),
        4
    );
    assert_eq!(
        r.properties.iter().filter(|p| p.kind == "external").count(),
        3
    );
    assert!(
        r.properties
            .iter()
            .filter(|p| p.kind == "external")
            .all(|p| p.reason.as_deref() == Some("external_analyzer_not_run"))
    );
    assert!(r.properties.iter().all(|p| p.source.is_some()));
}

#[test]
fn empty_selection_is_not_success_and_cli_json_is_clean() {
    use takt_lang::verification::report::Summary;
    assert_eq!(report("start A;").summary, Summary::Incomplete);
    for (src, success, summary) in [
        (": [LTL] G A; start A;", true, "proven"),
        (": [LTL] F B; start A; state B;", false, "violated"),
        (
            "formula \"smt\" { reachable(A) } : [LTL] G A; start A;",
            false,
            "incomplete",
        ),
        ("start A;", false, "incomplete"),
    ] {
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), src).unwrap();
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_taktc"))
            .args(["verify", "--json", file.path().to_str().unwrap()])
            .output()
            .unwrap();
        assert_eq!(output.status.success(), success);
        let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(json["summary"], summary);
        assert_eq!(json["scope"], "file");
    }
}

#[test]
fn missing_start_is_not_checked_and_not_an_empty_proof() {
    use takt_lang::verification::{
        ltl::Ltl,
        report::{Status, Summary},
    };
    let result = takt_lang::PropertyResult::check(&Default::default(), &Ltl::True, false);
    let outcome = takt_lang::VerifyOutcome {
        results: vec![result],
        root_property: true,
        ..Default::default()
    };
    let r = outcome.report();
    assert_eq!(r.summary, Summary::Incomplete);
    assert_eq!(r.scope, "root_property");
    assert_eq!(r.properties[0].status, Status::NotChecked);
    assert_eq!(r.properties[0].reason.as_deref(), Some("no_start_state"));
}

#[test]
fn json_flags_do_not_mix_machine_output_with_graphs_or_traces() {
    for flag in ["--trace", "--emit-graph=kripke"] {
        let args = ["--json", flag, "model.takt"].map(str::to_owned);
        assert!(takt_lang::verification::verify_cli::parse_verify_args(&args).is_err());
    }
}

#[test]
fn explicit_cli_property_describes_its_root_scope() {
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(file.path(), "formula \"smt\" { reachable(A) } start A;").unwrap();
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_taktc"))
        .args([
            "verify",
            "--json",
            "--property",
            "G A",
            file.path().to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["scope"], "root_property");
    assert_eq!(json["properties"].as_array().unwrap().len(), 1);
    assert_eq!(
        json["properties"][0]["boundary"]["abstraction"],
        "control_kripke"
    );
    assert_eq!(json["properties"][0]["source"], serde_json::Value::Null);
}

#[test]
fn external_obligations_survive_functions_loops_and_nested_models() {
    let r = report(
        "fn f() { var i: u8 := 0; formula \"smt\" { reachable(A) } loop false { formula { reachable(A) } } for i := 0; i < 1; i := i + 1 { formula { reachable(A) } } match 0 { 0 => { formula { reachable(A) } } } } model Inner { formula \"smt\" { reachable(B) } start B; } start A = Inner;",
    );
    assert_eq!(r.properties.len(), 5);
    assert_eq!(r.properties[4].boundary.model_path, ["Inner"]);
    assert!(
        r.properties
            .iter()
            .all(|p| p.reason.as_deref() == Some("external_analyzer_not_run"))
    );
}

#[test]
fn serialized_scope_reports_import_exclusions_and_state_scope() {
    let src = std::fs::read_to_string("tests/data/verify/scope_plain.takt").unwrap();
    let (ast, _) = takt_lang::parse(&src, 0).unwrap();
    let model =
        takt_lang::semantic::tree::construct_model(&ast, None, &["tests/data/verify".into()])
            .unwrap();
    let file =
        takt_lang::verify_all_scoped(model.clone(), false, takt_lang::VerifyScope::File).report();
    assert_eq!(file.scope, "file");
    assert_eq!(file.excluded_models, ["Badlib"]);
    assert_eq!(
        file.summary,
        takt_lang::verification::report::Summary::Proven
    );
    let all = takt_lang::verify_all_scoped(model, false, takt_lang::VerifyScope::All).report();
    assert_eq!(all.scope, "all");
    assert!(all.excluded_models.is_empty());
    assert!(
        all.properties
            .iter()
            .any(|p| p.boundary.model_path == ["Badlib", "Engine"])
    );
    let state = report("start A { ref B; } state B { : [LTL] F A; ref B; }");
    assert_eq!(state.properties[0].boundary.state.as_deref(), Some("B"));
    assert_eq!(state.properties[0].formula, "G (B -> F A)");
}
