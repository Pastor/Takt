//! Ошибка и явное понижение до warning наблюдаются через CLI.
use std::process::Command;

const SOURCE: &str = "var shared: u8 := 0;\n\
model A { start S { always { shared := 1; } } }\n\
model B { start S { always { shared := 2; } } }\n\
start Main = A | B;";

fn compile(tag: &str, source: &str, args: &[&str]) -> (std::process::Output, bool) {
    let directory = tempfile::Builder::new().prefix(tag).tempdir().unwrap();
    let input = directory.path().join("writers.takt");
    let output = directory.path().join("out");
    std::fs::write(&input, source).unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_taktc"))
        .args(["--lang", "en", "compile"])
        .args(args)
        .arg(input)
        .arg("-o")
        .arg(&output)
        .output()
        .unwrap();
    (result, output.join("writers.c").exists())
}

#[test]
fn strict_cli_refuses_generation_and_names_writers() {
    let (result, generated) = compile("writers-strict", SOURCE, &[]);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(!result.status.success(), "{stderr}");
    assert!(!generated);
    assert!(
        stderr.contains("SE-133") && stderr.contains("multiple writers"),
        "{stderr}"
    );
    assert!(stderr.contains(":A") && stderr.contains(":B"), "{stderr}");
}

#[test]
fn flag_generates_code_and_prints_exactly_one_warning() {
    let (result, generated) = compile("writers-relaxed", SOURCE, &["--allow-multiple-writers"]);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(result.status.success() && generated, "{stderr}");
    assert_eq!(stderr.matches("SE-133").count(), 1, "{stderr}");
    assert!(
        stderr.contains("Warning") || stderr.contains("warning"),
        "{stderr}"
    );
}

#[test]
fn quiet_retains_exit_policy_and_suppresses_warning() {
    let (result, generated) = compile(
        "writers-quiet",
        SOURCE,
        &["--allow-multiple-writers", "--quiet"],
    );
    assert!(result.status.success() && generated);
    assert!(result.stderr.is_empty(), "{:?}", result.stderr);
    let (result, generated) = compile("writers-quiet-strict", SOURCE, &["--quiet"]);
    assert!(!result.status.success() && !generated);
    assert!(String::from_utf8_lossy(&result.stderr).contains("SE-133"));
}

#[test]
fn flag_does_not_relax_unrelated_errors() {
    let source = SOURCE.replace(
        "var shared: u8 := 0;",
        "var shared: u8 := 0; var bad: bit := 3;",
    );
    let (result, generated) = compile(
        "writers-other-error",
        &source,
        &["--allow-multiple-writers"],
    );
    assert!(!result.status.success() && !generated);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(!stderr.contains("Error [SE-133]"), "{stderr}");
    assert!(stderr.contains("SE-"), "{stderr}");
}
