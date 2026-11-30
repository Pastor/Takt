//! Пользовательская сверка сценария без ручного драйвера.
use std::process::Command;

#[test]
fn scenario_comparison_runs_generated_c() {
    let dir = tempfile::tempdir().unwrap();
    let model = dir.path().join("lamp.takt");
    let scenario = dir.path().join("scenario.json");
    std::fs::write(
        &model,
        "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }",
    )
    .unwrap();
    std::fs::write(
        &scenario,
        r#"[{"in_ports":{"button":1}},{"in_ports":{"button":0}},{"in_ports":{"button":1}}]"#,
    )
    .unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .arg("compare-scenario")
        .arg(&model)
        .arg("-s")
        .arg(&scenario)
        .args(["--target", "c", "--output"])
        .arg(dir.path().join("report"))
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
    assert!(report.contains("matched"), "{report}");
    assert!(dir.path().join("report/c/driver.c").is_file());
}

fn compare(
    source: &str,
    scenario: &str,
    target: &str,
    env: Option<(&str, &str)>,
) -> (tempfile::TempDir, std::process::Output) {
    let dir = tempfile::tempdir().unwrap();
    let model = dir.path().join("probe.takt");
    let steps = dir.path().join("scenario.json");
    std::fs::write(&model, source).unwrap();
    std::fs::write(&steps, scenario).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_takt-sim"));
    cmd.arg("compare-scenario")
        .arg(&model)
        .arg("-s")
        .arg(&steps)
        .args(["--target", target, "--output"])
        .arg(dir.path().join("report"));
    if let Some((key, value)) = env {
        cmd.env(key, value);
    }
    let output = cmd.output().unwrap();
    (dir, output)
}

#[test]
fn all_targets_compare_one_scenario() {
    for target in ["c", "rust", "st", "sv"] {
        let (_, output) = compare(
            "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }",
            r#"[{"in_ports":{"button":1}},{"in_ports":{"button":0}}]"#,
            target,
            None,
        );
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[test]
fn exact_u64_and_internal_struct_survive_nested_models() {
    let source = "struct Pair { x: u64, y: u8 } model Child { in number: u64; out result: u64; var record: Pair := {0, 1}; start Run { always { record.x := number; result := record.x; } ref Run; } } start Main = Child;";
    for target in ["c", "rust"] {
        let (dir, output) = compare(
            source,
            r#"[{"in_ports":{"number":18446744073709551615}},{"in_ports":{"number":9007199254740993}}]"#,
            target,
            None,
        );
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let text = std::fs::read_to_string(dir.path().join("report/reference.json")).unwrap();
        assert!(
            text.contains("18446744073709551615") && text.contains("9007199254740993"),
            "{text}"
        );
    }
}

#[test]
fn missing_toolchain_is_a_saved_failure() {
    let (dir, output) = compare(
        "out lamp: bit; start Run { always { lamp := 1; } ref Run; }",
        "[{}]",
        "c",
        Some(("CC", "/no/such/takt-744-cc")),
    );
    assert!(!output.status.success());
    let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
    assert!(report.contains("/no/such/takt-744-cc"), "{report}");
    assert!(!report.contains("matched"), "{report}");
}

#[test]
fn excluded_forms_fail_explicitly() {
    for (source, reason) in [
        (
            "out lamp: bit; extern fn value() -> bit; start Run { always { lamp := value(); } }",
            "extern",
        ),
        (
            "out lamp: bit; start Run { always { assembly \"c\" { lamp := 1; } } }",
            "assembly",
        ),
    ] {
        let (_, output) = compare(source, "[{}]", "c", None);
        assert!(!output.status.success());
        assert!(
            String::from_utf8_lossy(&output.stderr).contains(reason),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    let (_, output) = compare("start Run;", "[{}]", "unsupported", None);
    assert!(!output.status.success());
}

#[test]
fn irregular_time_and_nested_models_match() {
    let source = "model Child { out flag: bit; start Waiting { ref Done: after 3ms; } state Done { always { flag := 1; } ref Done; } } start Main = Child;";
    for target in ["c", "rust", "st", "sv"] {
        let (_, output) = compare(
            source,
            r#"[{},{"time_ms":2},{"time_ms":1},{"time_ms":7},{}]"#,
            target,
            None,
        );
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[cfg(unix)]
#[test]
fn divergent_backend_reports_first_tick_instance_and_port() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let compiler = dir.path().join("cc");
    // Подмена компилятора имитирует испорченный backend через обычный протокол драйвера.
    std::fs::write(&compiler, "#!/bin/sh\ncat > driver <<'DRIVER'\n#!/bin/sh\nprintf 'TAKT 1 1\\nTAKT 2 1\\nTAKT 3 0\\n'\nDRIVER\nchmod +x driver\n").unwrap();
    std::fs::set_permissions(&compiler, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (result, output) = compare(
        "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }",
        r#"[{"in_ports":{"button":1}},{"in_ports":{"button":0}},{}]"#,
        "c",
        Some(("CC", compiler.to_str().unwrap())),
    );
    assert!(!output.status.success());
    let report: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(result.path().join("report/report.json")).unwrap(),
    )
    .unwrap();
    let difference = &report[0]["difference"];
    assert_eq!(report[0]["status"], "different");
    assert_eq!(difference["tick"], 2);
    assert_eq!(difference["port"], "lamp");
    assert!(difference["instance"].as_str().unwrap().contains("["));
    assert_eq!(difference["expected"]["value"], 0);
    assert_eq!(difference["actual"]["value"], 1);
}

#[test]
fn invalid_and_empty_scenarios_are_failures() {
    let source = "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }";
    for scenario in [
        "[]",
        r#"[{"in_ports":{"missing":1}}]"#,
        r#"[{"in_ports":{"button":"bad"}}]"#,
        r#"[{"time_ms":-1}]"#,
        r#"[{},{"time_ms":-1}]"#,
        r#"[{"guard":{"out":{"lamp":1}}}]"#,
    ] {
        let (_, output) = compare(source, scenario, "c", None);
        assert!(
            !output.status.success(),
            "неверный сценарий принят: {scenario}"
        );
    }
}

#[test]
fn u64_and_internal_struct_match_plc_and_rtl() {
    let source = "struct Pair { x: u64, y: u8 } model Child { in number: u64; out result: u64; var record: Pair := {0, 1}; start Run { always { record.x := number; result := record.x; } ref Run; } } start Main = Child;";
    for target in ["st", "sv"] {
        let (_, output) = compare(
            source,
            r#"[{"in_ports":{"number":18446744073709551615}},{"in_ports":{"number":9007199254740993}}]"#,
            target,
            None,
        );
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[test]
fn plc_struct_output_keeps_exact_fields() {
    let source = "struct Pair { x: u64, y: i16 } out payload: Pair; start Run { always { payload.x := 18446744073709551615; payload.y := -17; } ref Run; }";
    let (dir, output) = compare(source, "[{},{}]", "st", None);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let text = std::fs::read_to_string(dir.path().join("report/st/trace.json")).unwrap();
    assert!(text.contains("18446744073709551615") && text.contains("-17") && text.contains("Pair"));
}
