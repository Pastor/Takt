//! Перекрытия выходов проверяются по итоговой карте каждой адресной цели.
use std::process::Command;

fn compile(source: &str, target: &str, map: Option<&str>) -> std::process::Output {
    let directory = tempfile::tempdir().unwrap();
    let input = directory.path().join("overlap.takt");
    std::fs::write(&input, source).unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_taktc"));
    command.args(["--lang", "en", "compile", "-t", target]);
    if let Some(map) = map {
        let path = directory.path().join("ports.map");
        std::fs::write(&path, map).unwrap();
        command.arg("--address-map").arg(path);
    }
    command
        .arg(&input)
        .arg("-o")
        .arg(directory.path().join("out"));
    command.output().unwrap()
}

#[test]
fn physical_overlap_exact_outputs_refused_by_address_targets() {
    let source = "out first: u8 at 0x100; out second: u8 at 0x100; \
                  start S { always { first := 1; second := 2; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        let result = compile(source, target, None);
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(
            !result.status.success(),
            "{target} accepted overlapping outputs: {stderr}"
        );
        assert!(stderr.contains("SE-139"), "{target}: {stderr}");
        assert!(
            stderr.contains("first") && stderr.contains("second"),
            "{stderr}"
        );
    }
}

#[test]
fn physical_overlap_partial_byte_range_is_refused() {
    let source = "out wide: u32 at 0x100; out narrow: u8 at 0x103; \
                  start S { always { wide := 1; narrow := 2; } }";
    let result = compile(source, "c-hal", None);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(
        !result.status.success() && stderr.contains("SE-139"),
        "{stderr}"
    );
}
