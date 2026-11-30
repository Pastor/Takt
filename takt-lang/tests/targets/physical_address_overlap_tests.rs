//! Перекрытия выходов проверяются по итоговой карте каждой адресной цели.
use std::process::Command;

fn compile(source: &str, target: &str, map: Option<&str>) -> std::process::Output {
    compile_with_options(source, target, map, &[])
}

fn compile_with_options(
    source: &str,
    target: &str,
    map: Option<&str>,
    options: &[&str],
) -> std::process::Output {
    let directory = tempfile::tempdir().unwrap();
    let input = directory.path().join("overlap.takt");
    std::fs::write(&input, source).unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_taktc"));
    command
        .args(["--lang", "en", "compile", "-t", target])
        .args(options);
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
    let source = include_str!("../data/physical_overlap/overlapping_outputs.takt");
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

fn refused(source: &str, target: &str, map: Option<&str>) -> String {
    let result = compile(source, target, map);
    let stderr = String::from_utf8(result.stderr).unwrap();
    assert!(!result.status.success(), "{target} accepted: {stderr}");
    assert!(stderr.contains("SE-139"), "{target}: {stderr}");
    stderr
}

fn accepted(source: &str, target: &str, map: Option<&str>) {
    let result = compile(source, target, map);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(result.status.success(), "{target}: {stderr}");
    assert!(!stderr.contains("SE-139"), "{target}: {stderr}");
}

#[test]
fn physical_overlap_bits_preserve_disjoint_fields_and_readers() {
    let disjoint = "out first: bit at 0x100:1; out second: bit at 0x100:2; \
                    in reader: bit at 0x100:1; in another: bit at 0x100:1; \
                    start S { always { first := reader; second := another; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        accepted(disjoint, target, None);
        refused(
            &disjoint.replace("second: bit at 0x100:2", "second: bit at 0x100:1"),
            target,
            None,
        );
    }
}

#[test]
fn physical_overlap_wide_and_bit_slice_follow_each_target() {
    let source = "out wide: u16 at 0x100; out flag: bit at 0x100:12; \
                  start S { always { wide := 1; flag := true; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        refused(source, target, None);
    }
    accepted(&source.replace(":12", ":16"), "sv-mmio", None);
}

#[test]
fn physical_overlap_numeric_bit_offsets_are_ignored_only_by_c_and_st() {
    let source = "out low: u8 at 0x100:0; out high: u8 at 0x100:8; \
                  start S { always { low := 1; high := 2; } }";
    accepted(source, "sv-mmio", None);
    refused(source, "c-hal", None);
    refused(source, "st-at", None);
}

#[test]
fn physical_overlap_external_map_both_creates_and_removes_collision() {
    let source = "out first: u8 at 0x100; out second: u8; address second = 0x200; \
                  start S { always { first := 1; second := 2; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        accepted(source, target, None);
        let stderr = refused(source, target, Some("second = 0x100;"));
        assert!(stderr.contains("external map"), "{stderr}");
        assert!(stderr.contains("overlap.takt:1:"), "{stderr}");
        let colliding = source.replace("address second = 0x200", "address second = 0x100");
        accepted(&colliding, target, Some("second = 0x200;"));
    }
}

#[test]
fn physical_overlap_repeated_instances_and_different_declarations() {
    let different = "model A { out port: u8 at 0x100; start S { always { port := 1; } } } \
                     model B { out port: u8 at 0x100; start S { always { port := 2; } } } \
                     start Main = A | B;";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        let stderr = refused(different, target, None);
        assert!(
            stderr.contains(":A.port") && stderr.contains(":B.port"),
            "{stderr}"
        );
        let repeated = different.replace("A | B", "A | A");
        let stderr = refused(&repeated, target, None);
        assert!(
            stderr.contains("Main[0]:A.port") && stderr.contains("Main[1]:A.port"),
            "{stderr}"
        );
    }
}

#[test]
fn physical_overlap_sequential_and_state_instances_are_conservative() {
    let source = "model A { out port: u8 at 0x100; start S { always { port := 1; } } } \
                  start Main = A + A;";
    refused(source, "c-hal", None);
    refused(
        &source.replace("start Main = A + A;", "start Main = A; state Later = A;"),
        "c-hal",
        None,
    );
}

#[test]
fn physical_overlap_c_array_uses_element_stride_and_adjacency_is_legal() {
    let source = "out wide: [u16; 3] at 0x100; out narrow: u8 at 0x105; \
                  start S { always { wide[0] := 1; narrow := 2; } }";
    refused(source, "c-hal", None);
    accepted(&source.replace("0x105", "0x106"), "c-hal", None);
    let source = "out wide: u32 at 0x100; out narrow: u8 at 0x104; \
                  start S { always { wide := 1; narrow := 2; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        accepted(source, target, None);
    }
}

#[test]
fn physical_overlap_sv_addresses_are_register_numbers_not_bytes() {
    let source = "out wide: u32 at 0x100; out narrow: u8 at 0x101; \
                  start S { always { wide := 1; narrow := 2; } }";
    refused(source, "c-hal", None);
    accepted(source, "sv-mmio", None);
    accepted(source, "st-at", None);
}

#[test]
fn physical_overlap_input_alias_and_inout_spaces() {
    let source = "out writer: u8 at 0x100; in reader: u8 at 0x100; \
                  in another: u8 at 0x100; start S { always { writer := reader + another; } }";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        accepted(source, target, None);
    }
    let source = "out writer: u8 at 0x100; inout memory: u8 at 0x100; \
                  start S { always { writer := 1; memory := 2; } }";
    refused(source, "c-hal", None);
    accepted(source, "st-at", None);
}

#[test]
fn physical_overlap_unknown_address_does_not_become_zero() {
    let source = "out first: u8 at 0; out second: u8; address second = UNRESOLVED; \
                  start S { always { first := 1; second := 2; } }";
    let result = compile(source, "c-hal", None);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(
        !result.status.success() && !stderr.contains("SE-139"),
        "{stderr}"
    );
    assert!(stderr.contains("SE-054"), "{stderr}");
}

#[test]
fn physical_overlap_validate_warns_without_target_and_plain_compile_stays_legal() {
    let source = "out first: u8 at 0x100; out second: u8 at 0x100; \
                  start S { always { first := 1; second := 2; } }";
    let diagnostics = takt_lang::collect_compile_diagnostics("overlap.takt", source, &[], false);
    let warning = diagnostics
        .iter()
        .find(|d| d.code.as_deref() == Some("SE-139"))
        .unwrap();
    assert_eq!(warning.level, takt_lang::diagnostics::Level::Warning);
    assert!(warning.message.contains("раскладку") || warning.message.contains("layout"));
    for target in ["c", "st", "rust", "sv"] {
        accepted(source, target, None);
    }
}

#[test]
fn physical_overlap_float_width_matches_hal_storage() {
    let source = "out first: float at 0x100; out second: u8 at 0x104; \
                  start S { always { first := 1.0; second := 2; } }";
    refused(source, "c-hal", None);
    let result = compile_with_options(source, "c-hal", None, &["--float-width=32"]);
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let result = compile_with_options(
        source,
        "c-hal",
        None,
        &["--float-as-q=4.4", "--float-embedded"],
    );
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
}

#[test]
fn physical_overlap_float_lowering_is_checked_before_mmio_emission() {
    let source = "out first: float at 0x100; out second: bit at 0x100:7; \
                  start S { always { first := 1.0; second := true; } }";
    let result = compile_with_options(source, "sv-mmio", None, &["--float-as-q=4.4"]);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(
        !result.status.success() && stderr.contains("SE-139"),
        "{stderr}"
    );
}

#[test]
fn physical_overlap_intentional_alias_has_no_implicit_bypass() {
    let source = "out first: u8 at 0x100; out second: u8 at 0x100; \
                  start S { always { first := 1; second := 2; } }";
    let result = compile_with_options(
        source,
        "c-hal",
        None,
        &["--allow-multiple-writers", "--quiet"],
    );
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(
        !result.status.success() && stderr.contains("SE-139"),
        "{stderr}"
    );
}

#[test]
fn physical_overlap_byte_order_dependency_is_visible_but_not_an_error() {
    let source = "out first: bit at 0x100:8; out second: bit at 0x101:0; \
                  start S { always { first := true; second := false; } }";
    let result = compile(source, "c-hal", None);
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(result.status.success(), "{stderr}");
    assert!(
        stderr.contains("SE-139") && stderr.contains("byte order"),
        "{stderr}"
    );
}

#[test]
fn physical_overlap_unused_definition_does_not_own_a_live_output() {
    let source = "out live: u8 at 0x100; \
                  model Unused { out port: u8 at 0x100; start S; } \
                  start Main { always { live := 1; } }";
    accepted(source, "c-hal", None);
}

#[test]
fn physical_overlap_specialized_instances_are_not_lost_from_the_map() {
    let source = "model A { parameter value: u8 := 1; out port: u8 at 0x100; \
                  start S { always { port := value; } } } \
                  start Main = A(value := 1) | A(value := 2);";
    for target in ["c-hal", "st-at", "sv-mmio"] {
        let result = compile_with_options(source, target, None, &["--parameters=specialize"]);
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(
            !result.status.success() && stderr.contains("SE-139"),
            "{target}: {stderr}"
        );
    }
}

#[test]
fn physical_overlap_cli_preserves_both_imported_and_local_positions() {
    let directory = tempfile::tempdir().unwrap();
    let library = directory.path().join("library.takt");
    std::fs::write(
        &library,
        "model A { out port: u8 at 0x100; start S { always { port := 1; } } }",
    )
    .unwrap();
    let input = directory.path().join("main.takt");
    std::fs::write(
        &input,
        "import { A } from \"library.takt\";\nout local: u8 at 0x200;\nstart Main = A;",
    )
    .unwrap();
    let map = directory.path().join("ports.map");
    std::fs::write(&map, "local = 0x100;").unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_taktc"))
        .args(["--lang", "en", "compile", "-t", "c-hal", "--address-map"])
        .arg(&map)
        .arg(&input)
        .arg("-o")
        .arg(directory.path().join("out"))
        .output()
        .unwrap();
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(
        !result.status.success() && stderr.contains("SE-139"),
        "{stderr}"
    );
    assert!(
        stderr.contains("main.takt:2:1") && stderr.contains("library.takt:1:11"),
        "{stderr}"
    );
    assert!(stderr.contains("external map"), "{stderr}");
}
