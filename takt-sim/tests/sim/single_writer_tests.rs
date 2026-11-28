//! Явное понижение SE-133 не отменяет проверку и остальные ошибки.
use std::process::Command;
use takt_lang::diagnostics::{FileTable, Level};

const SOURCE: &str =
    include_str!("../../../takt-lang/tests/data/semantic/invalid/multiple_shared_writers.takt");

fn command(source: &str, flags: &[&str]) -> std::process::Output {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("writers.takt");
    std::fs::write(&file, source).unwrap();
    Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .arg(file)
        .args(["--lang", "en", "-n", "1"])
        .args(flags)
        .output()
        .unwrap()
}

#[test]
fn simulation_cli_is_strict_by_default_and_warns_with_explicit_flag() {
    let strict = command(SOURCE, &[]);
    assert!(!strict.status.success());
    assert!(String::from_utf8_lossy(&strict.stderr).contains("SE-133"));
    let relaxed = command(SOURCE, &["--allow-multiple-writers"]);
    let stderr = String::from_utf8_lossy(&relaxed.stderr);
    assert!(relaxed.status.success(), "{stderr}");
    assert_eq!(stderr.matches("SE-133").count(), 1, "{stderr}");
    assert!(
        stderr.contains("Warning") || stderr.contains("warning"),
        "{stderr}"
    );
    assert!(!relaxed.stdout.is_empty());
}

#[test]
fn simulation_flag_keeps_unrelated_errors_fatal() {
    let source = SOURCE.replace(
        "var shared: u8 := 0;",
        "var shared: u8 := 0; var bad: bit := 3;",
    );
    let result = command(&source, &["--allow-multiple-writers"]);
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("SE-"));
}

#[test]
fn construction_api_returns_warning_and_executable_model() {
    let (ast, _) = takt_lang::parse(SOURCE, 0).unwrap();
    let mut files = FileTable::new("writers.takt");
    let mut options = takt_lang::GenerateOptions::default();
    let strict = takt_lang::pipeline::construct_model_with_options(&ast, &[], &mut files, &options);
    assert_eq!(strict.unwrap_err().code.as_deref(), Some("SE-133"));
    options.allow_multiple_writers = true;
    let (model, warnings) =
        takt_lang::pipeline::construct_model_with_options(&ast, &[], &mut files, &options).unwrap();
    assert_eq!(warnings.len(), 1);
    assert_eq!(warnings[0].level, Level::Warning);
    assert_eq!(warnings[0].file.as_deref(), Some("writers.takt"));
    let mut unit = takt_sim::build_unit(model).unwrap();
    assert!(!matches!(unit.tick(), takt_sim::TickResult::Failed(_)));
    assert_eq!(unit.variable("shared"), Some(takt_sim::Value::Number(2)));
}

#[test]
fn export_run_cli_and_api_preserve_warning_without_failing_the_export() {
    use takt_sim::export::{Format, Request, export};
    let directory = tempfile::tempdir().unwrap();
    let model = directory.path().join("line.takt");
    let source = include_str!("../data/export/model/line.takt");
    std::fs::write(
        &model,
        format!(
            "var shared: u8 := 0;\n{}",
            source.replace("t := t + 1;", "t := t + 1; shared := 1;")
        ),
    )
    .unwrap();
    std::fs::write(
        directory.path().join("line.takt-ui"),
        include_str!("../data/export/model/line.takt-ui"),
    )
    .unwrap();
    let output = directory.path().join("out");
    let strict = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .arg("export")
        .arg(&model)
        .args([
            "--view", "run", "--format", "svg", "--steps", "1", "--sheet", "/",
        ])
        .arg("-o")
        .arg(&output)
        .output()
        .unwrap();
    assert!(!strict.status.success());
    assert!(String::from_utf8_lossy(&strict.stderr).contains("SE-133"));
    let relaxed = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .arg("export")
        .arg(&model)
        .args([
            "--view",
            "run",
            "--format",
            "svg",
            "--steps",
            "1",
            "--sheet",
            "/",
            "--allow-multiple-writers",
        ])
        .arg("-o")
        .arg(&output)
        .output()
        .unwrap();
    let stderr = String::from_utf8_lossy(&relaxed.stderr);
    assert!(relaxed.status.success(), "{stderr}");
    assert_eq!(stderr.matches("SE-133").count(), 1, "{stderr}");
    assert!(output.join("line.run.svg").is_file());

    let project = takt_project::load(&model).unwrap();
    let mut request = Request {
        view: Some(takt_scheme::style::View::Run),
        formats: [Format::Svg].into_iter().collect(),
        background: takt_scheme::raster::Background::Fill,
        legend: false,
        model: None,
        sheet: Some("/".into()),
        pause_ms: 1,
        scenario: None,
        steps: Some(1),
        tick_ms: None,
        search: Vec::new(),
        allow_multiple_writers: false,
    };
    assert!(export(&project, &request).unwrap_err().contains("SE-133"));
    request.allow_multiple_writers = true;
    let result = export(&project, &request).unwrap();
    assert_eq!(result.files.len(), 1);
    assert_eq!(result.warnings.len(), 1);
    assert_eq!(result.warnings[0].code.as_deref(), Some("SE-133"));
    assert_eq!(result.warnings[0].level, Level::Warning);
    assert!(result.notes.is_empty());
}
