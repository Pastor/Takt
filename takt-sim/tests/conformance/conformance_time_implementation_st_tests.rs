//! TAKT-734: исполнение ST через MatIEC/cc, без допуска сдвига сканов.
use super::conformance_time_implementation_tests::{AFTER, Case, EVERY, TICKS, parse_trace, simulate};
use std::path::{Path, PathBuf};
use std::process::Command;

fn st_trace(case: &Case, dir: &Path) -> Vec<[i128; 2]> {
    let prefix = std::env::var_os("IEC2C_PREFIX")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap()).join(".local"));
    let lib = prefix.join("share/matiec/lib");
    let source = std::fs::read_to_string(case.fixture).expect("фикстура");
    takt_lang::compile_to_st("impl_time.takt", &source, dir.to_str().unwrap(), &[], &Default::default())
        .expect("порождение ST");
    let transpile = Command::new(prefix.join("bin/iec2c"))
        .arg("-I").arg(&lib).arg(dir.join("impl_time.st"))
        .current_dir(dir).output().expect("MatIEC обязателен для регрессии TAKT-734");
    assert!(transpile.status.success(), "MatIEC: {}", String::from_utf8_lossy(&transpile.stderr));
    let child = if case.module == AFTER.module { "HEATER0.H" } else { "TICKER0.T" };
    let harness = format!(r#"#include <stdio.h>
#include "iec_std_lib.h"
#include "accessor.h"
TIME __CURRENT_TIME;
BOOL __DEBUG = 0;
#include "POUS.h"
#include "POUS.c"
int main(void) {{
    IMPLTIME_data__ fb = {{0}};
    IMPLTIME_init__(&fb, __BOOL_LITERAL(FALSE));
    for (int i = 0; i < {TICKS}; i++) {{
        __CURRENT_TIME.tv_sec = 0;
        __CURRENT_TIME.tv_nsec = i * 1000000L;
        IMPLTIME_body__(&fb);
        printf("TICK %lld %lld\n", (long long)fb.HOST0.{child}.value, (long long)fb.HOST0.O.value);
    }}
}}
"#);
    std::fs::write(dir.join("harness.c"), harness).unwrap();
    let build = Command::new("cc").args(["-std=c99", "-w", "-I"])
        .arg(lib.join("C")).arg("-I").arg(dir).arg(dir.join("harness.c"))
        .arg("-o").arg(dir.join("run")).output().expect("cc обязателен");
    assert!(build.status.success(), "cc: {}", String::from_utf8_lossy(&build.stderr));
    let run = Command::new(dir.join("run")).output().expect("исполнение ST");
    assert!(run.status.success());
    parse_trace(&run.stdout)
}

fn check(case: &Case) {
    let dir = tempfile::tempdir().unwrap();
    let expected = simulate(case);
    let actual = st_trace(case, dir.path());
    assert_eq!(actual, expected, "{}: трасса ST", case.fixture);
}

#[test]
fn after_in_state_implementation_matches_generated_st() { check(&AFTER); }

#[test]
fn every_in_state_implementation_matches_generated_st() { check(&EVERY); }
