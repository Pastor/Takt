//! Потактовая сверка времени вложенной реализации через MatIEC/cc.
use super::conformance_time_implementation_tests::{
    AFTER, Case, EVERY, TICKS, TIMES, generated_c, generated_rust, simulate,
};
use std::path::{Path, PathBuf};
use std::process::Command;

type States = [String; 2];

fn st_trace(
    case: &Case,
    dir: &Path,
    fsm: takt_lang::generator::FsmForm,
) -> (Vec<[i128; 2]>, Vec<States>) {
    let prefix = std::env::var_os("IEC2C_PREFIX")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap()).join(".local"));
    let lib = prefix.join("share/matiec/lib");
    let source = std::fs::read_to_string(case.fixture).expect("фикстура");
    let mut options = takt_lang::generator::GenerateOptions::default();
    options.fsm = fsm;
    takt_lang::compile_to_st(
        "impl_time.takt",
        &source,
        dir.to_str().unwrap(),
        &[],
        &options,
    )
    .expect("порождение ST");
    let transpile = Command::new(prefix.join("bin/iec2c"))
        .arg("-I")
        .arg(&lib)
        .arg(dir.join("impl_time.st"))
        .current_dir(dir)
        .output()
        .expect("MatIEC обязателен для регрессии TAKT-734");
    assert!(
        transpile.status.success(),
        "MatIEC: {}",
        String::from_utf8_lossy(&transpile.stderr)
    );
    let (child, port) = if case.module == AFTER.module {
        ("HEATER0", "H")
    } else {
        ("TICKER0", "T")
    };
    let times = case.times.map(|t| t.to_string()).join(", ");
    let harness = format!(
        r#"#include <stdio.h>
#include "iec_std_lib.h"
#include "accessor.h"
TIME __CURRENT_TIME;
BOOL __DEBUG = 0;
#include "POUS.h"
#include "POUS.c"
int main(void) {{
    IMPLTIME_data__ fb = {{0}};
    IMPLTIME_init__(&fb, __BOOL_LITERAL(FALSE));
    const long times[] = {{{times}}};
    for (int i = 0; i < {TICKS}; i++) {{
        __CURRENT_TIME.tv_sec = times[i] / 1000;
        __CURRENT_TIME.tv_nsec = (times[i] % 1000) * 1000000L;
        IMPLTIME_body__(&fb);
        printf("TICK %lld %lld %u %u\n", (long long)fb.HOST0.{child}.{port}.value, (long long)fb.HOST0.O.value, (unsigned)fb.HOST0.STATE.value, (unsigned)fb.HOST0.{child}.STATE.value);
    }}
}}
"#
    );
    std::fs::write(dir.join("harness.c"), harness).unwrap();
    let build = Command::new("cc")
        .args(["-std=c99", "-w", "-I"])
        .arg(lib.join("C"))
        .arg("-I")
        .arg(dir)
        .arg(dir.join("harness.c"))
        .arg("-o")
        .arg(dir.join("run"))
        .output()
        .expect("cc обязателен");
    assert!(
        build.status.success(),
        "cc: {}",
        String::from_utf8_lossy(&build.stderr)
    );
    let run = Command::new(dir.join("run"))
        .output()
        .expect("исполнение ST");
    assert!(run.status.success());
    let mut ports = Vec::new();
    let mut states = Vec::new();
    let children: &[&str] = if case.fixture.ends_with("time_implementation_reentry.takt") {
        &["W", "Pause", "Stop", "W", "Stop"]
    } else if case.module == AFTER.module {
        &["W", "D", "W", "D"]
    } else {
        &["W", "Stop", "W", "Stop"]
    };
    for line in String::from_utf8_lossy(&run.stdout).lines() {
        let values: Vec<i128> = line
            .strip_prefix("TICK ")
            .unwrap()
            .split_whitespace()
            .map(|v| v.parse().unwrap())
            .collect();
        assert_eq!(values.len(), 4, "строка трассы: {line}");
        ports.push([values[0], values[1]]);
        let host = usize::try_from(values[2]).unwrap();
        // END у ST - синтетический номер; эталон хранит имя терминального
        // состояния. INIT под-FB соответствует выбранному стартовому W,
        // чей enter ещё не исполнялся (как у эталона).
        states.push([
            ["", "Done", "Idle", "Work", "Done"][host].to_string(),
            if host == 3 {
                children[usize::try_from(values[3]).unwrap()]
            } else {
                ""
            }
            .to_string(),
        ]);
    }
    (ports, states)
}

fn check(case: &Case) {
    use takt_lang::generator::FsmForm;
    let expected = simulate(case);
    let expected_states = reference_states(case);
    for fsm in [FsmForm::Switch, FsmForm::Table] {
        let dir = tempfile::tempdir().unwrap();
        let (actual, states) = st_trace(case, dir.path(), fsm);
        eprintln!(
            "{} {fsm:?} ports={actual:?} states={states:?}",
            case.fixture
        );
        assert_eq!(actual, expected, "{} {fsm:?}: порты ST", case.fixture);
        assert_eq!(
            states, expected_states,
            "{} {fsm:?}: состояния ST",
            case.fixture
        );
    }
}

#[test]
fn after_in_state_implementation_matches_generated_st() {
    check(&AFTER);
}

#[test]
fn every_in_state_implementation_matches_generated_st() {
    check(&EVERY);
}

#[test]
fn nested_time_reentry_resets_and_self_transition_continues() {
    let case = Case {
        fixture: "tests/data/eval/time_implementation_reentry.takt",
        times: TIMES,
        ..AFTER
    };
    check_all(&case);
}

#[test]
fn nested_every_keeps_period_phase_when_scans_skip_deadlines() {
    let case = Case {
        times: [
            0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
        ],
        ..EVERY
    };
    check_all(&case);
}

fn check_all(case: &Case) {
    let reference = simulate(case);
    let c_dir = tempfile::tempdir().unwrap();
    assert_eq!(generated_c(case, c_dir.path()), reference, "контроль C");
    let rust_dir = tempfile::tempdir().unwrap();
    assert_eq!(
        generated_rust(case, rust_dir.path()),
        reference,
        "контроль Rust"
    );
    check(case);
}

fn reference_states(case: &Case) -> Vec<States> {
    let source = std::fs::read_to_string(case.fixture).unwrap();
    let (ast, _) = takt_lang::parse(&source, 0).unwrap();
    let model = takt_lang::semantic::tree::construct_model(&ast, None, &[]).unwrap();
    let mut unit = takt_sim::build_unit(model).unwrap();
    case.times
        .iter()
        .map(|&time| {
            unit.set_time_ns(i64::try_from(time).unwrap() * 1_000_000);
            assert!(!matches!(unit.tick(), takt_sim::TickResult::Failed(_)));
            let active = unit.active_instances();
            let state_of = |model: &str| {
                active
                    .iter()
                    .find(|s| s.model.as_deref() == Some(model))
                    .map(|s| s.state.clone())
                    .unwrap_or_default()
            };
            [
                state_of("Host"),
                state_of(if case.module == AFTER.module {
                    "Heater"
                } else {
                    "Ticker"
                }),
            ]
        })
        .collect()
}

#[test]
fn completed_implementation_continues_when_parent_reenters() {
    check_all(&Case {
        fixture: "tests/data/eval/time_implementation_resume.takt",
        times: TIMES,
        ..AFTER
    });
}

#[test]
fn clock_origin_does_not_change_nested_time() {
    check(&Case {
        times: TIMES.map(|t| t + 1234),
        ..AFTER
    });
    check(&Case {
        times: TIMES.map(|t| t + 1234),
        ..EVERY
    });
}
