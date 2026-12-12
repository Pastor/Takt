//! Массивный сценарий проверяет каждый индекс и сохранность частичной записи.
use std::process::Command;
fn run(
    source: &str,
    scenario: &str,
    targets: &[&str],
) -> (tempfile::TempDir, std::process::Output) {
    let dir = tempfile::tempdir().unwrap();
    let model = dir.path().join("probe.takt");
    let input = dir.path().join("scenario.json");
    std::fs::write(&model, source).unwrap();
    std::fs::write(&input, scenario).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_takt-sim"));
    if !targets.is_empty() {
        cmd.arg("compare-scenario");
    }
    cmd.arg(&model).arg("-s").arg(&input);
    for target in targets {
        cmd.args(["--target", target]);
    }
    if !targets.is_empty() {
        cmd.arg("-o").arg(dir.path().join("report"));
    }
    (dir, cmd.output().unwrap())
}
fn success(output: &std::process::Output) {
    assert!(
        output.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}
#[test]
fn array_contract_partial_and_full_snapshots_native() {
    let source = "const COUNT:u8:=2; in samples:[u8;COUNT]; out values:[u8;COUNT]:={19,37}; var tick:u8; start Run { always { if tick = 0 { values[1] := samples[0]; } else { values := samples; } tick := tick + 1; } ref Run; }";
    let scenario = r#"[{"in_ports":{"samples":[3,9]},"guard":{"out":{"values":[19,3]}}},{"in_ports":{"samples":[11,7]},"guard":{"out":{"values":[11,7]}}},{"in_ports":{"samples":[8,23]},"guard":{"out":{"values":[8,23]}}}]"#;
    for target in ["c", "rust", "st", "sv"] {
        let (dir, out) = run(source, scenario, &[target]);
        success(&out);
        let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
        assert!(report.contains("matched"), "{target}: {report}");
    }
}
#[test]
fn array_contract_signed_and_large_values_keep_each_index() {
    let source = "in samples:[i64;2]; out values:[i64;2]; start Run { always { values[0]:=samples[1]; values[1]:=samples[0]; } ref Run; }";
    for target in ["c", "rust"] {
        let (_, out) = run(
            source,
            r#"[{"in_ports":{"samples":[-9,9007199254740993]}},{"in_ports":{"samples":[9223372036854775807,-17]}}]"#,
            &[target],
        );
        success(&out);
    }
}
#[test]
fn array_contract_packed_bool_defaults_explicit_and_aggregate() {
    for init in ["", ":=0", ":={false,false}"] {
        let source = format!(
            "in enabled:[bool;2]; var bits:[bool;2]{init}; out feedback:[bool;2]{init}; start Run {{ always {{ bits[0]:=enabled[1]; bits[1]:=enabled[0]; feedback:=bits; }} ref Run; }}"
        );
        for target in ["c", "rust", "st", "sv"] {
            let (_, out) = run(
                &source,
                r#"[{"in_ports":{"enabled":1}},{"in_ports":{"enabled":2},"guard":{"out":{"feedback":1}}},{"in_ports":{"enabled":0},"guard":{"out":{"feedback":0}}}]"#,
                &[target],
            );
            success(&out);
        }
    }
}
#[test]
fn array_contract_negative_guard_observes_later_element() {
    let source = "out values:[u8;2]:={5,9}; start Run { always {} ref Run; }";
    for expected in ["[5,8]", "[5]", "[9,5]"] {
        let (_, out) = run(
            source,
            &format!("[{{\"guard\":{{\"out\":{{\"values\":{expected}}}}}}}]"),
            &[],
        );
        assert!(!out.status.success(), "{expected}");
    }
}
#[test]
fn array_contract_nested_struct_guard_checks_fields_and_types() {
    let source = "struct Sample { count:u8, cells:[u8;2] } var sample:Sample:={7,{2,9}}; start Run { always {} ref Run; }";
    let (_, out) = run(
        source,
        r#"[{"guard":{"vars":{"sample":{"cells":[2,9],"count":7}}}}]"#,
        &[],
    );
    success(&out);
    for expected in [
        r#"{"cells":[2,8],"count":7}"#,
        r#"{"cells":[2,9],"count":true}"#,
        r#"{"cells":[2,9]}"#,
    ] {
        let (_, out) = run(
            source,
            &format!("[{{\"guard\":{{\"vars\":{{\"sample\":{expected}}}}}}}]"),
            &[],
        );
        assert!(!out.status.success(), "{expected}");
    }
}

#[test]
fn array_contract_narrowing_is_applied_to_each_output_element() {
    let source = "in samples:[u16;2]; out values:[u8;2]; var first:bool:=true; start Run { always { if first { values[0]:=samples[0]; values[1]:=samples[1]; first:=false; } else { values:=samples; } } ref Run; }";
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(
            source,
            r#"[{"in_ports":{"samples":[257,511]},"guard":{"out":{"values":[1,255]}}},{"in_ports":{"samples":[258,510]},"guard":{"out":{"values":[2,254]}}}]"#,
            &[target],
        );
        success(&out);
    }
}
#[test]
fn array_contract_nonzero_aggregate_initializes_packed_bits() {
    let source = "var bits:[bool;2]:={true,false}; out feedback:[bool;2]:={false,true}; start Run { always { feedback:=bits; bits[1]:=true; } ref Run; }";
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(
            source,
            r#"[{"guard":{"out":{"feedback":1}}},{"guard":{"out":{"feedback":3}}}]"#,
            &[target],
        );
        success(&out);
    }
}
#[test]
fn array_contract_nested_numeric_input_is_saved_error() {
    let (dir, out) = run(
        "in samples:[[u8;2];2]; out value:u8; start Run { always { value:=samples[0][0]; } ref Run; }",
        r#"[{"in_ports":{"samples":[[1,2],[3,4]]}}]"#,
        &["c"],
    );
    assert!(!out.status.success());
    assert!(dir.path().join("report/report.json").is_file());
}
#[test]
fn array_contract_wrong_input_length_remains_an_error() {
    let (_, out) = run(
        "in samples:[u8;2]; out value:u8; start Run { always { value:=samples[0]; } ref Run; }",
        r#"[{"in_ports":{"samples":[1]}}]"#,
        &["c"],
    );
    assert!(!out.status.success());
}

#[test]
fn array_contract_c_hal_index_boundary_is_explicit() {
    let source = "const COUNT:u16:=256; in samples:[u8;COUNT]; out value:u8; start Run { always { value:=samples[255]; } ref Run; }";
    let mut samples = vec![0u8; 256];
    samples[255] = 123;
    let scenario =
        serde_json::json!([{"in_ports":{"samples":samples},"guard":{"out":{"value":123}}}])
            .to_string();
    for target in ["c", "rust"] {
        let (_, out) = run(source, &scenario, &[target]);
        success(&out);
    }
    let source = source.replace("256;", "257;");
    let samples = vec![0u8; 257];
    let (dir, out) = run(
        &source,
        &serde_json::json!([{"in_ports":{"samples":samples}}]).to_string(),
        &["c"],
    );
    assert!(!out.status.success());
    let report = std::fs::read_to_string(dir.path().join("report/report.json")).unwrap();
    assert!(report.contains("CC-015"), "{report}");
}

#[test]
fn array_contract_comparisons_write_packed_flags() {
    let source = include_str!("../../../takt-wasm/tests/data/arrays/contracts.takt");
    let scenario = include_str!("../../../takt-wasm/tests/data/arrays/contracts.json");
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(source, scenario, &[target]);
        success(&out);
    }
}

#[test]
fn array_contract_inherited_named_indices_reach_every_target() {
    let source = "const COUNT:u8:=2; const FIRST:u8:=0; const SECOND:u8:=1; in samples:[u8;COUNT]; out values:[u8;COUNT]; model Worker { start Run { always { values[FIRST]:=samples[SECOND]; values[SECOND]:=samples[FIRST]; } ref Run; } } start Main=Worker;";
    let scenario = r#"[{"in_ports":{"samples":[3,9]},"guard":{"out":{"values":[9,3]}}},{"in_ports":{"samples":[8,5]},"guard":{"out":{"values":[5,8]}}}]"#;
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(source, scenario, &[target]);
        success(&out);
    }
}
#[test]
fn array_contract_local_array_shadows_inherited_port() {
    let source = "in data:[u8;2]; out root_value:u8; out local_value:u8; model Reader { start Run { always { root_value:=data[1]; } ref Run; } } model Local { var data:[u8;2]:={7,9}; start Run { always { local_value:=data[0]; } ref Run; } } start Main=Reader|Local;";
    let scenario = r#"[{"in_ports":{"scenario::data":[2,4]},"guard":{"out":{"root_value":4,"local_value":7}}}]"#;
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(source, scenario, &[target]);
        success(&out);
    }
}
#[test]
fn array_contract_named_index_in_condition_is_rewritten() {
    let source = "const FIRST:u8:=0; in samples:[u8;2]; out active:bool; cond Ready=samples[FIRST]>0; start Run { always { if Ready { active:=true; } else { active:=false; } } ref Run; }";
    let scenario = r#"[{"in_ports":{"samples":[1,0]},"guard":{"out":{"active":true}}},{"in_ports":{"samples":[0,8]},"guard":{"out":{"active":false}}}]"#;
    for target in ["c", "rust", "st", "sv"] {
        let (_, out) = run(source, scenario, &[target]);
        success(&out);
    }
}

#[test]
fn array_contract_unused_leaf_still_validates_the_complete_input() {
    let source = "in samples:[u8;2]; out active:bool; start Run { always { active:=samples[0]>0; } ref Run; }";
    for values in ["[1]", "[1,256]", "[1,-1]", "[1,0,0]"] {
        for target in ["st", "sv"] {
            let (_, output) = run(
                source,
                &format!("[{{\"in_ports\":{{\"samples\":{values}}}}}]"),
                &[target],
            );
            assert!(
                !output.status.success(),
                "{target}: unused element must still be checked: {values}"
            );
        }
    }
}
