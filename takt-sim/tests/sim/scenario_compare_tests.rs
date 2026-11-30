//! Пользовательская сверка сценария без ручного драйвера.
use std::process::Command;

#[test]
fn scenario_comparison_runs_generated_c() {
    let dir = tempfile::tempdir().unwrap();
    let model = dir.path().join("lamp.takt");
    let scenario = dir.path().join("scenario.json");
    std::fs::write(&model, "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }").unwrap();
    std::fs::write(&scenario, r#"[{"in_ports":{"button":1}},{"in_ports":{"button":0}},{"in_ports":{"button":1}}]"#).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .arg("compare-scenario").arg(&model).arg("-s").arg(&scenario)
        .args(["--target", "c", "--output"]).arg(dir.path().join("report"))
        .output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
    assert!(report.contains("matched"), "{report}");
    assert!(dir.path().join("report/c/driver.c").is_file());
}

fn compare(source: &str, scenario: &str, target: &str, env: Option<(&str, &str)>) -> (tempfile::TempDir, std::process::Output) {
    let dir = tempfile::tempdir().unwrap();
    let model = dir.path().join("probe.takt");
    let steps = dir.path().join("scenario.json");
    std::fs::write(&model, source).unwrap();
    std::fs::write(&steps, scenario).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_takt-sim"));
    cmd.arg("compare-scenario").arg(&model).arg("-s").arg(&steps)
        .args(["--target", target, "--output"]).arg(dir.path().join("report"));
    if let Some((key, value)) = env { cmd.env(key, value); }
    let output = cmd.output().unwrap();
    (dir, output)
}

#[test]
fn all_targets_compare_one_scenario() {
    for target in ["c", "rust", "st", "sv"] {
        let (_, output) = compare("in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }", r#"[{"in_ports":{"button":1}},{"in_ports":{"button":0}}]"#, target, None);
        assert!(output.status.success(), "{target}: {}", String::from_utf8_lossy(&output.stderr));
    }
}

#[test]
fn exact_u64_and_internal_struct_survive_nested_models() {
    let source = "struct Pair { x: u64; y: u8; } model Child { in number: u64; out result: u64; var pair: Pair := {0, 1}; start Run { always { pair.x := number; result := pair.x; } ref Run; } } start Main = Child;";
    for target in ["c", "rust"] {
        let (dir, output) = compare(source, r#"[{"in_ports":{"number":18446744073709551615}},{"in_ports":{"number":9007199254740993}}]"#, target, None);
        assert!(output.status.success(), "{target}: {}", String::from_utf8_lossy(&output.stderr));
        let text = std::fs::read_to_string(dir.path().join("report/reference.json")).unwrap();
        assert!(text.contains("18446744073709551615") && text.contains("9007199254740993"), "{text}");
    }
}

#[test]
fn missing_toolchain_is_a_saved_failure() {
    let (dir, output) = compare("out lamp: bit; start Run { always { lamp := 1; } ref Run; }", "[{}]", "c", Some(("CC", "/no/such/takt-744-cc")));
    assert!(!output.status.success());
    let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
    assert!(report.contains("/no/such/takt-744-cc"), "{report}");
    assert!(!report.contains("matched"), "{report}");
}

#[test]
fn excluded_forms_fail_explicitly() {
    for (source, reason) in [
        ("out lamp: bit; extern fn value() -> bit; start Run { always { lamp := value(); } }", "extern"),
        ("out lamp: bit; start Run { always { assembly \"c\" { lamp := 1; } } }", "assembly"),
    ] {
        let (_, output) = compare(source, "[{}]", "c", None);
        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains(reason), "{}", String::from_utf8_lossy(&output.stderr));
    }
    let (_, output) = compare("start Run;", "[{}]", "unsupported", None);
    assert!(!output.status.success());
}
