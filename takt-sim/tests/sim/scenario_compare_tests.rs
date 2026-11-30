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
    for target in ["st", "sv"] {
        let (dir, output) = compare(source, "[{},{}]", target, None);
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let text = std::fs::read_to_string(dir.path().join(format!("report/{target}/trace.json")))
            .unwrap();
        assert!(
            text.contains("18446744073709551615") && text.contains("-17") && text.contains("Pair")
        );
    }
}

#[test]
fn an_existing_user_scenario_matches_every_target() {
    let source =
        std::fs::read_to_string("../book/src/15-simulation/examples/watchdog.takt").unwrap();
    let scenario =
        std::fs::read_to_string("../book/src/15-simulation/examples/watchdog-sim.json").unwrap();
    for target in ["c", "rust", "st", "sv"] {
        let (_, output) = compare(&source, &scenario, target, None);
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[test]
fn signed_inputs_enums_and_start_entry_are_preserved() {
    let source = "enum Mode { Low = -5, High = 7 } in number: i16; out observed: i16; out mode: Mode; start Run { always { observed := number; mode := Low; } ref Run; }";
    for target in ["c", "rust", "st", "sv"] {
        let (_, output) = compare(source, r#"[{"in_ports":{"number":-17}},{}]"#, target, None);
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[cfg(unix)]
#[test]
fn a_corrupted_generated_driver_is_detected_after_real_compilation() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let compiler = dir.path().join("cc");
    std::fs::write(&compiler, "#!/bin/sh\nsed 's/= (uint64_t)val/= (uint64_t)!val/' driver.c > changed.c\ncp changed.c driver.c\nexec /usr/bin/cc \"$@\"\n").unwrap();
    std::fs::set_permissions(&compiler, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (result, output) = compare(
        "in button: bit; out lamp: bit; start Run { always { lamp := button; } ref Run; }",
        r#"[{"in_ports":{"button":1}},{}]"#,
        "c",
        Some(("CC", compiler.to_str().unwrap())),
    );
    assert!(!output.status.success());
    let report: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(result.path().join("report/report.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(report[0]["status"], "different");
    assert_eq!(report[0]["difference"]["tick"], 1);
    assert_eq!(report[0]["difference"]["port"], "lamp");
}

#[test]
fn entry_reads_first_scenario_input_or_reports_target_limit() {
    let source =
        "in number: i16; out observed: i16; start Run { enter { observed := number; } ref Run; }";
    for target in ["c", "rust", "st"] {
        let (_, output) = compare(source, r#"[{"in_ports":{"number":-17}},{}]"#, target, None);
        assert!(
            output.status.success(),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    let (_, output) = compare(source, r#"[{"in_ports":{"number":-17}}]"#, "sv", None);
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("SV-008"));
}

#[test]
fn absent_tools_for_every_target_are_explicit_errors() {
    for (target, variable) in [
        ("c", "CC"),
        ("rust", "RUSTC"),
        ("st", "IEC2C"),
        ("sv", "VERILATOR"),
    ] {
        let (dir, output) = compare(
            "out result: u64; start Run { always { result := 9; } ref Run; }",
            "[{}]",
            target,
            Some((variable, "/no/such/takt-744-tool")),
        );
        assert!(!output.status.success(), "{target}");
        let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
        assert!(
            report.contains("/no/such/takt-744-tool") && report.contains("error"),
            "{report}"
        );
    }
}

#[test]
fn unsupported_forms_and_generator_warnings_are_not_successes() {
    for (source, target, reason) in [
        (
            "model Child { out result: u8; start Run { always { result := 1; } ref Run; } } start Main = Child + Child;",
            "c",
            "повторные",
        ),
        (
            "out result: float; start Run { always { result := 1.0; } ref Run; }",
            "c",
            "Неподдержанный тип",
        ),
        (
            "struct Pair { x: u64, y: i16 } out payload: Pair; start Run { always { payload.x := 9; } ref Run; }",
            "rust",
            "составного порта",
        ),
        (
            "var count: u8 := 0; out result: u8; invariant Safe = count < 9; start Run { always { count := count + 1; result := count; } ref Run; }",
            "st",
            "ST-022",
        ),
    ] {
        let (_, output) = compare(source, "[{},{}]", target, None);
        assert!(!output.status.success(), "{target}: {source}");
        assert!(
            String::from_utf8_lossy(&output.stderr).contains(reason),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[cfg(unix)]
#[test]
fn adjacent_large_unsigned_values_must_differ() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let compiler = dir.path().join("cc");
    std::fs::write(&compiler, "#!/bin/sh\ncat > driver <<'DRIVER'\n#!/bin/sh\nprintf 'TAKT 1 9007199254740992\\n'\nDRIVER\nchmod +x driver\n").unwrap();
    std::fs::set_permissions(&compiler, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (result, output) = compare(
        "out result: u64; start Run { always { result := 9007199254740993; } ref Run; }",
        "[{}]",
        "c",
        Some(("CC", compiler.to_str().unwrap())),
    );
    assert!(!output.status.success());
    let report: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(result.path().join("report/report.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(report[0]["status"], "different");
    assert_eq!(
        report[0]["difference"]["expected"]["value"],
        serde_json::json!(9007199254740993_u64)
    );
    assert_eq!(
        report[0]["difference"]["actual"]["value"],
        serde_json::json!(9007199254740992_u64)
    );
}

#[test]
fn state_implementation_timers_use_the_same_user_path() {
    let scenario = serde_json::to_string(&vec![serde_json::json!({}); 20]).unwrap();
    for fixture in [
        "time_in_implementation.takt",
        "every_in_implementation.takt",
    ] {
        let source = std::fs::read_to_string(format!("tests/data/eval/{fixture}")).unwrap();
        for target in ["c", "rust", "st", "sv"] {
            let (_, output) = compare(&source, &scenario, target, None);
            assert!(
                output.status.success(),
                "{fixture}/{target}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }
}

#[test]
fn a_tick_profile_after_two_ticks_matches_every_target() {
    let source = "clock 1kHz; out result: bit; start Waiting { ref Done: after 2t; } state Done { always { result := 1; } ref Done; }";
    // Эталон до правки теста: переход на третьем такте, запись Done на четвёртом.
    let expected: Vec<_> = [0, 0, 0, 1]
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            serde_json::json!({
                "tick": index + 1,
                "now_ns": index * 1_000_000,
                "ports": {"1:result": {
                    "instance": "scenario[1]", "source": "scenario::result",
                    "port": "result", "type": "bit", "signed": false, "value": value
                }}
            })
        })
        .collect();
    for target in ["c", "rust", "st", "sv"] {
        let (dir, output) = compare(source, "[{},{},{},{}]", target, None);
        assert_eq!(
            output.status.code(),
            Some(0),
            "{target}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let read = |path: &str| -> serde_json::Value {
            serde_json::from_str(
                &std::fs::read_to_string(dir.path().join("report").join(path)).unwrap(),
            )
            .unwrap()
        };
        assert_eq!(
            read("report.json"),
            serde_json::json!([{
                "target": target, "status": "matched", "error": null, "difference": null
            }]),
            "{target}"
        );
        let reference = read("reference.json");
        assert_eq!(reference, serde_json::json!(expected), "{target}");
        assert_eq!(read(&format!("{target}/trace.json")), reference, "{target}");
    }
}

#[test]
fn a_tick_profile_refuses_irregular_clock_instead_of_comparing_different_inputs() {
    let source = "clock 1kHz; out result: bit; start Waiting { ref Done: after 2t; } state Done { always { result := 1; } ref Done; }";
    for target in ["c", "rust", "st", "sv"] {
        for scenario in [r#"[{},{"time_ms":2}]"#, r#"[{},{"time_ms":0}]"#] {
            let (dir, output) = compare(source, scenario, target, Some(("TAKT_LANG", "ru")));
            assert_eq!(output.status.code(), Some(1), "{target}: {scenario}");
            let report: serde_json::Value = serde_json::from_str(
                &std::fs::read_to_string(dir.path().join("report/report.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(report["status"], "error", "{target}: {report}");
            let error = report["error"].as_str().unwrap();
            assert!(
                error.contains("time_ms не соответствует периоду профиля такты"),
                "{target}: {report}"
            );
            assert!(String::from_utf8_lossy(&output.stderr).contains(error));
            // Отказ профиля до сравнения: эталон и трасса цели не создаются.
            assert!(!dir.path().join("report/reference.json").exists());
            assert!(!dir.path().join("report").join(target).exists());
        }
    }
}

#[test]
fn explicit_tick_frequency_keeps_cli_exit_contract() {
    for (hz, expected_code) in [("0", 2), ("1000000001", 1), ("1000", 0)] {
        let dir = tempfile::tempdir().unwrap();
        let model = dir.path().join("probe.takt");
        let scenario = dir.path().join("scenario.json");
        std::fs::write(
            &model,
            "out result: bit; start Run { always { result := 1; } ref Run; }",
        )
        .unwrap();
        std::fs::write(&scenario, "[{},{}]").unwrap();
        let report = dir.path().join("report");
        let output = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
            .arg("compare-scenario")
            .arg(&model)
            .arg("-s")
            .arg(&scenario)
            .args(["--target", "c", "--tick-hz", hz, "--output"])
            .arg(&report)
            .output()
            .unwrap();
        assert_eq!(
            output.status.code(),
            Some(expected_code),
            "{hz}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        if expected_code == 2 {
            assert!(!report.exists());
            assert!(String::from_utf8_lossy(&output.stderr).contains("--tick-hz"));
        } else {
            let text = std::fs::read_to_string(report.join("report.json")).unwrap();
            if expected_code == 0 {
                assert!(text.contains("matched"), "{text}");
            } else {
                assert!(
                    text.contains("Частота выше наносекундного разрешения"),
                    "{text}"
                );
            }
        }
    }
}

#[test]
fn scenario_comparison_messages_follow_ru_en_catalogues() {
    let source = "out result: u64; start Run { always { result := 9007199254740993; } ref Run; }";
    for explicit_flag in [false, true] {
        for (lang, matched, unsupported, missing) in [
            (
                "ru",
                "Сценарий совпал",
                "Неподдержанный тип порта",
                "инструмент обязателен",
            ),
            (
                "en",
                "Scenario matched",
                "Unsupported port type",
                "tool is required",
            ),
        ] {
            for (model, target, tool, expected, code) in [
                (source, "c", None, matched, 0),
                (
                    "out result: float; start Run { always { result := 1.0; } ref Run; }",
                    "c",
                    None,
                    unsupported,
                    1,
                ),
                (source, "c", Some("CC"), missing, 1),
                (source, "rust", Some("RUSTC"), missing, 1),
                (source, "st", Some("IEC2C"), missing, 1),
                (source, "sv", Some("VERILATOR"), missing, 1),
            ] {
                let dir = tempfile::tempdir().unwrap();
                let model_path = dir.path().join("probe.takt");
                let scenario = dir.path().join("scenario.json");
                std::fs::write(&model_path, model).unwrap();
                std::fs::write(&scenario, "[{},{}]").unwrap();
                let mut cmd = Command::new(env!("CARGO_BIN_EXE_takt-sim"));
                cmd.arg("compare-scenario")
                    .arg(&model_path)
                    .arg("-s")
                    .arg(&scenario)
                    .args(["--target", target, "--output"])
                    .arg(dir.path().join("report"))
                    .env("TAKT_LANG", if explicit_flag { "ru" } else { lang });
                if explicit_flag {
                    cmd.args(["--lang", lang]);
                }
                if let Some(tool) = tool {
                    cmd.env(tool, "/no/such/takt-744-localized-tool");
                }
                let output = cmd.output().unwrap();
                assert_eq!(
                    output.status.code(),
                    Some(code),
                    "{lang}: {}",
                    String::from_utf8_lossy(&output.stderr)
                );
                let text = format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                );
                assert!(text.contains(expected), "{lang}: {text}");
                let report: serde_json::Value = serde_json::from_slice(
                    &std::fs::read(dir.path().join("report/report.json")).unwrap(),
                )
                .unwrap();
                assert_eq!(
                    report[0]["status"],
                    if code == 0 { "matched" } else { "error" }
                );
                if code == 0 {
                    let frames: serde_json::Value = serde_json::from_slice(
                        &std::fs::read(dir.path().join("report/c/trace.json")).unwrap(),
                    )
                    .unwrap();
                    assert_eq!(
                        frames[0]["ports"]
                            .as_object()
                            .unwrap()
                            .values()
                            .next()
                            .unwrap()["value"],
                        serde_json::json!(9007199254740993_u64)
                    );
                } else {
                    assert!(report[0]["error"].as_str().unwrap().contains(expected));
                    if let Some(tool) = tool {
                        assert!(
                            report[0]["error"]
                                .as_str()
                                .unwrap()
                                .contains("/no/such/takt-744-localized-tool")
                        );
                        assert!(
                            dir.path()
                                .join(format!(
                                    "report/{target}/{}.command.json",
                                    if tool == "IEC2C" {
                                        "transpile"
                                    } else {
                                        "build"
                                    }
                                ))
                                .is_file()
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn scenario_comparison_profile_errors_follow_ru_en_catalogues() {
    let clocked = "clock 1kHz; out result: bit; start Run { always { result := 1; } ref Run; }";
    for (lang, header, profile, target_error) in [
        (
            "ru",
            "Ошибка сверки:",
            "time_ms не соответствует периоду профиля",
            "Неподдержанные цели",
        ),
        (
            "en",
            "Comparison error:",
            "time_ms does not match the tick profile period",
            "Unsupported targets",
        ),
    ] {
        for (source, steps, target, expected) in [
            (clocked, r#"[{},{"time_ms":2}]"#, "c", profile),
            (clocked, "[{}]", "unknown-target", target_error),
        ] {
            let (dir, output) = compare(source, steps, target, Some(("TAKT_LANG", lang)));
            assert_eq!(output.status.code(), Some(1));
            let text = String::from_utf8_lossy(&output.stderr);
            assert!(
                text.contains(header) && text.contains(expected),
                "{lang}: {text}"
            );
            let report: serde_json::Value = serde_json::from_slice(
                &std::fs::read(dir.path().join("report/report.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(report["status"], "error");
            assert!(report["error"].as_str().unwrap().contains(expected));
        }
    }
}
