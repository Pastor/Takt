//! Упакованные условия читают тот же разряд после импорта и композиции.
use std::process::{Command, Output};

fn fixture(init: &str, size: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("bus.takt"), format!(
        "const COUNT:u8:=2; const FIRST:u8:=0; const LAST:u8:=1; in faults:[bool;{size}]; var flags:[bool;{size}]{init}; out first:bool; out last:bool;"
    )).unwrap();
    std::fs::write(
        dir.path().join("control.takt"),
        "import \"bus.takt\"; start Control { always {} ref Control; }",
    )
    .unwrap();
    std::fs::write(dir.path().join("cabin.takt"),
        "import * as Control from \"control.takt\"; model Drive { cond First=faults[FIRST]; cond Last=flags[(LAST)]; start Run { always { flags:=faults; if First { first:=true; } else { first:=false; } if Last { last:=true; } else { last:=false; } } ref Run; } } start System=Control|Drive;").unwrap();
    std::fs::write(
        dir.path().join("scenario.json"),
        r#"[
        {"guard":{"out":{"first":false,"last":false}}},
        {"in_ports":{"faults":1},"guard":{"out":{"first":true,"last":false}}},
        {"in_ports":{"faults":2},"guard":{"out":{"first":false,"last":true}}},
        {"in_ports":{"faults":3},"guard":{"out":{"first":true,"last":true}}},
        {"in_ports":{"faults":0},"guard":{"out":{"first":false,"last":false}}}
    ]"#,
    )
    .unwrap();
    dir
}

fn success(output: &Output) {
    assert!(
        output.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn imported_named_packed_conditions_execute_all_bits_and_initializers() {
    for size in ["2", "COUNT"] {
        for init in ["", ":=0", ":={false,false}"] {
            let dir = fixture(init, size);
            let output = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
                .arg(dir.path().join("cabin.takt"))
                .arg("-s")
                .arg(dir.path().join("scenario.json"))
                .output()
                .unwrap();
            success(&output);
        }
    }
}

#[test]
fn imported_named_packed_conditions_match_generated_targets() {
    let dir = fixture(":=0", "COUNT");
    for target in ["c", "rust", "st", "sv"] {
        let report = dir.path().join(target);
        let output = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
            .arg("compare-scenario")
            .arg(dir.path().join("cabin.takt"))
            .arg("-s")
            .arg(dir.path().join("scenario.json"))
            .args(["--target", target])
            .arg("-o")
            .arg(&report)
            .output()
            .unwrap();
        success(&output);
        let result: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(report.join("report.json")).unwrap())
                .unwrap();
        assert_eq!(result[0]["status"], "matched", "{result}");
    }
}
