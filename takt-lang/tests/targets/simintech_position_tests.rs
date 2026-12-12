//! Отказ DLL-адаптера указывает на объявление неподдержанного порта.
use std::path::{Path, PathBuf};
use std::process::Command;
use takt_lang::compile::{CompileInput, Target, compile_texts};
use takt_lang::diagnostics::{Diagnostic, Location};
use takt_lang::generator::GenerateOptions;

struct Fixture {
    main: PathBuf,
    owner: PathBuf,
    source: String,
}

fn fixture(dir: &Path, ty: &str, imported: bool) -> Fixture {
    let main = dir.join("probe.takt");
    let (owner, source) = if imported {
        std::fs::write(&main, "import \"ports.takt\";\n\nstart Main = Device;\n").unwrap();
        (
            dir.join("ports.takt"),
            format!(
                "\n\nmodel Device {{\n    in accepted: i32;\n\n      in rejected: {ty};\n    start Run;\n}}\n"
            ),
        )
    } else {
        (
            main.clone(),
            format!(
                "model Probe {{\n    in accepted: i32;\n\n        in rejected: {ty};\n    start Run;\n}}\nstart Main = Probe;\n"
            ),
        )
    };
    std::fs::write(&owner, &source).unwrap();
    Fixture {
        main,
        owner,
        source,
    }
}

fn expected_start(source: &str) -> usize {
    source.find("in rejected:").unwrap()
}

fn assert_declaration(diagnostic: &Diagnostic, input: &Fixture) {
    assert_eq!(diagnostic.code.as_deref(), Some("CC-027"));
    let Location::Source(_, start, end) = diagnostic.loc else {
        panic!("port declaration position is missing: {diagnostic:?}");
    };
    let start = start as usize;
    assert_eq!(start, expected_start(&input.source));
    assert_eq!(
        &input.source[start..end as usize],
        input.source[start..]
            .lines()
            .next()
            .unwrap()
            .strip_suffix(';')
            .unwrap()
    );
    assert_eq!(Path::new(diagnostic.file.as_deref().unwrap()), input.owner);
    assert!(diagnostic.message.contains("rejected"));
}

#[test]
fn simintech_library_refusals_keep_each_port_declaration() {
    for imported in [false, true] {
        for ty in [
            "u64",
            "[u64; 2]",
            "[i32; 257]",
            "float",
            "duration",
            "q(8,8)",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let input = fixture(dir.path(), ty, imported);
            let source = std::fs::read_to_string(&input.main).unwrap();
            let mut options = GenerateOptions::default();
            options.simintech = true;
            let diagnostic = compile_texts(
                Target::C,
                &CompileInput::new(
                    input.main.to_str().unwrap(),
                    &source,
                    &[dir.path().to_str().unwrap().to_owned()],
                    &options,
                ),
            )
            .unwrap_err();
            assert_declaration(&diagnostic, &input);
        }
    }
}

#[test]
fn simintech_cli_prints_the_owning_file_line_and_column() {
    for imported in [false, true] {
        for ty in ["u64", "[u64; 2]", "float"] {
            let dir = tempfile::tempdir().unwrap();
            let input = fixture(dir.path(), ty, imported);
            let output = Command::new(env!("CARGO_BIN_EXE_taktc"))
                .args(["--lang=ru", "compile", "-t", "c", "--simintech"])
                .arg(&input.main)
                .arg("-o")
                .arg(dir.path().join("out"))
                .output()
                .unwrap();
            assert!(!output.status.success());
            let stderr = String::from_utf8(output.stderr).unwrap();
            let line = stderr
                .lines()
                .find(|line| line.contains("[CC-027]"))
                .unwrap();
            let before = &input.source[..expected_start(&input.source)];
            let line_number = before.bytes().filter(|byte| *byte == b'\n').count() + 1;
            let column = before.rsplit('\n').next().unwrap().len() + 1;
            assert!(
                line.starts_with(&format!(
                    "{}:{line_number}:{column}: ",
                    input.owner.display()
                )),
                "wrong declaration position: {line}"
            );
        }
    }
}
