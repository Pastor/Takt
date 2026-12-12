//! DLL-контракт SimInTech: комплект, фазы расчёта и независимость экземпляров.
use takt_lang::compile::{CompileInput, Target, compile_texts};
use takt_lang::compile_cli::{generate_options, parse_compile_args};

const MODEL: &str = "model Probe { in enabled: bool; out count: i32; var n: i32 := 0; start Cycle { always { if enabled { n := n + 1; } count := n; } } } start Main = Probe;";

fn emit(args: &[&str]) -> takt_lang::generator::Output {
    emit_model(MODEL, args)
}

fn emit_model(source: &str, args: &[&str]) -> takt_lang::generator::Output {
    let args = args
        .iter()
        .map(|s| s.to_string())
        .chain(["probe.takt".into()])
        .collect::<Vec<_>>();
    let opts = parse_compile_args(&args).unwrap();
    compile_texts(
        Target::C,
        &CompileInput::new("probe.takt", source, &[], &generate_options(&opts)),
    )
    .unwrap()
}

#[test]
fn simintech_bundle_preserves_plain_c() {
    let plain = emit(&[]);
    let dll = emit(&["--simintech"]);
    assert_eq!(&dll.files[..2], &plain.files[..]);
    assert_eq!(dll.files.len(), 6);
    assert!(!dll.files.iter().any(|f| f.name.ends_with(".inc")));
    assert!(dll.files[2].text.contains("#include \"probe.c\""));
    for suffix in [
        "_simintech.c",
        "_simintech.h",
        "_simintech.def",
        "_simintech.md",
    ] {
        assert!(
            dll.files.iter().any(|f| f.name.ends_with(suffix)),
            "{suffix}"
        );
    }
    assert_eq!(dll.files, emit(&["--simintech"]).files);
}

#[test]
fn simintech_channel_table_and_parameters_follow_message_language() {
    use takt_lang::diagnostics::lang;

    for (language, header, parameters) in [
        (
            "ru",
            "| Канал SimInTech | Порт Takt | Тип ABI |",
            "Параметры блока:",
        ),
        (
            "en",
            "| SimInTech channel | Takt port | ABI type |",
            "Block parameters:",
        ),
    ] {
        lang::activate(lang::parse(language).unwrap());
        let output = emit(&["--simintech"]);
        let documentation = &output
            .files
            .iter()
            .find(|file| file.name == "probe_simintech.md")
            .unwrap()
            .text;
        assert!(
            documentation.contains(header),
            "{language}: {documentation}"
        );
        assert!(documentation.contains(".enabled[0]"));
        assert!(documentation.contains(".count[0]"));
        assert!(documentation.contains(&format!(
            "{parameters} nport=1, outdims=[1], dllnames=probe.dll."
        )));
    }
}

#[test]
fn simintech_c_contract_and_phases() {
    run_c(MODEL, &["--simintech"], include_str!("simintech_harness.c"));
}

fn run_c(source: &str, args: &[&str], harness: &str) {
    let dir = tempfile::tempdir().unwrap();
    for file in emit_model(source, args).files {
        std::fs::write(dir.path().join(file.name), file.text).unwrap();
    }
    std::fs::write(dir.path().join("harness.c"), harness).unwrap();
    let mut compiler = std::process::Command::new("cc");
    if std::env::var_os("TAKT_SIT_PACKED").is_some() {
        compiler.arg("-DSIT_PACKED_ABI");
    }
    if std::env::var_os("TAKT_SIT_SANITIZE").is_some() {
        compiler.arg("-fsanitize=address,undefined");
    }
    let adapter = compiler
        .current_dir(dir.path())
        .args([
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-DNDEBUG",
            "-c",
            "probe_simintech.c",
            "-o",
            "adapter.o",
        ])
        .output()
        .expect("C compiler");
    assert!(
        adapter.status.success(),
        "{}",
        String::from_utf8_lossy(&adapter.stderr)
    );
    let mut compiler = std::process::Command::new("cc");
    if std::env::var_os("TAKT_SIT_PACKED").is_some() {
        compiler.arg("-DSIT_PACKED_ABI");
    }
    if std::env::var_os("TAKT_SIT_SANITIZE").is_some() {
        compiler.arg("-fsanitize=address,undefined");
    }
    // Mach-O chained fixups cannot encode pointers in 52-byte packed records.
    // PE relocations allow them; use ordinary relocations for the native test.
    if cfg!(target_os = "macos") && std::env::var_os("TAKT_SIT_PACKED").is_some() {
        compiler.arg("-Wl,-no_fixup_chains");
    }
    let output = compiler
        .current_dir(dir.path())
        .args([
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "harness.c",
            "adapter.o",
            "-pthread",
            "-lm",
            "-o",
            "harness",
        ])
        .output()
        .expect("C compiler");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let run = std::process::Command::new(dir.path().join("harness"))
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
}

#[test]
fn simintech_rejects_other_targets_even_through_library_api() {
    let mut options = takt_lang::generator::GenerateOptions::default();
    options.simintech = true;
    for target in Target::ALL.into_iter().filter(|t| *t != Target::C) {
        let error = compile_texts(
            target,
            &CompileInput::new("probe.takt", MODEL, &[], &options),
        )
        .unwrap_err();
        assert_eq!(error.code.as_deref(), Some("CC-026"));
    }
}

#[test]
fn simintech_guard_failure_does_not_abort_or_commit() {
    run_c(
        "out count: i32 := 0; var n: i32 := 0; invariant Safe = n < 3; start Cycle { always { n := n + 1; count := n; } }",
        &["--simintech"],
        include_str!("simintech_guard_harness.c"),
    );
}

#[test]
fn simintech_timer_matches_direct_c_on_model_time() {
    run_c(
        "out done: bool := false; start Waiting { ref Ready: after 10ms; } state Ready { enter { done := true; } }",
        &["--simintech"],
        include_str!("simintech_timer_harness.c"),
    );
}

#[test]
fn simintech_refuses_precision_loss_and_unsupported_carriers() {
    for ty in ["float", "u64", "duration", "q(8,8)"] {
        let source = format!("in value: {ty}; start Run {{ }}");
        let mut options = takt_lang::generator::GenerateOptions::default();
        options.simintech = true;
        let err = compile_texts(
            Target::C,
            &CompileInput::new("probe.takt", &source, &[], &options),
        )
        .unwrap_err();
        assert_eq!(err.code.as_deref(), Some("CC-027"), "{ty}: {err:?}");
    }
}

#[test]
fn simintech_typed_vector_channels() {
    run_c(
        "enum Mode { Idle, Active } in bits: [bool;3]; in nums: [i16;2]; in real: float; in mode: Mode; out result: i32; start Run { always { if bits[1] { if mode = Active { result := nums[1] + (real as i16); } } } }",
        &["--simintech", "--float-width=32"],
        include_str!("simintech_types_harness.c"),
    );
}

#[test]
fn simintech_model_without_ports_compiles() {
    run_c(
        "start Run {}",
        &["--simintech"],
        r#"
#include "probe_simintech.h"
#include <assert.h>
#include <stdlib.h>
int main(void) {
    int n[10]; void *p[5], *obj; unsigned int hash;
    assert(INFO_FUNC(n,n+1,n+2,n+3,n+4,n+5,n+6,n+7,n+8,n+9,
        p,p+1,p+2,p+3,p+4,NULL,&hash,NULL,&obj) == 0);
    assert(n[0] == 0 && p[0] == NULL);
    void *s = calloc(1,n[5]), *l = calloc(1,n[7]);
    assert(INIT_FUNC(0.01,0,NULL,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    assert(RUN_FUNC(3,0.01,0,NULL,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    assert(STATE_FUNC(6,0.01,0,NULL,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    free(s); free(l); return 0;
}
"#,
    );
}

#[test]
fn simintech_instances_are_independent_across_threads() {
    run_c(
        MODEL,
        &["--simintech"],
        include_str!("simintech_threads_harness.c"),
    );
}

#[test]
fn simintech_exact_numeric_carriers() {
    for (prefix, ty, ctype, value, abi_type) in [
        ("", "q(16,16)", "int32_t", "98304", 5),
        ("", "i64", "int64_t", "INT64_MIN", 6),
        ("", "u32", "uint32_t", "UINT32_MAX", 14),
        (
            "enum Mode { Low = -2, High = 7 }",
            "Mode",
            "int8_t",
            "-2",
            11,
        ),
    ] {
        let model = format!(
            "{prefix} in value: {ty}; out echo: {ty}; start Run {{ always {{ echo := value; }} }}"
        );
        let harness = format!(
            r#"
#include "probe_simintech.h"
#include <assert.h>
#include <stdlib.h>
int main(void) {{
    int n[10]; void *p[5], *obj; unsigned int hash;
    assert(INFO_FUNC(n,n+1,n+2,n+3,n+4,n+5,n+6,n+7,n+8,n+9,
        p,p+1,p+2,p+3,p+4,NULL,&hash,NULL,&obj) == 0);
    const sit_var_info *meta = p[0];
    assert(n[0] == 2 && meta[0].data_type == {abi_type});
    {ctype} input = {value}, output = 0;
    void *a[] = {{ &input, &output }};
    void *s = calloc(1,n[5]), *l = calloc(1,n[7]);
    assert(INIT_FUNC(0.01,0,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    for (int i = 0; i < 3; ++i) {{
        assert(RUN_FUNC(3,0.01,i*0.01,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
        assert(STATE_FUNC(6,0.01,i*0.01,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    }}
    assert(input == output);
    free(s); free(l); return 0;
}}
"#
        );
        run_c(&model, &["--simintech"], &harness);
    }
}

#[test]
fn simintech_inout_reads_the_value_written_in_the_same_tick() {
    run_c(
        "inout value: i32; start Run { always { value := value + 1; value := value + 1; } }",
        &["--simintech"],
        r#"
#include "probe_simintech.h"
#include <assert.h>
#include <stdlib.h>
int main(void) {
    int n[10]; void *p[5], *obj; unsigned int hash;
    assert(INFO_FUNC(n,n+1,n+2,n+3,n+4,n+5,n+6,n+7,n+8,n+9,
        p,p+1,p+2,p+3,p+4,NULL,&hash,NULL,&obj) == 0);
    int32_t input = 4, output = 0;
    void *a[] = {&input, &output};
    void *s = calloc(1,n[5]), *l = calloc(1,n[7]);
    assert(INIT_FUNC(0.01,0,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    for (int i = 0; i < 3; ++i) {
        for (int repeat = 0; repeat < 3; ++repeat)
            assert(RUN_FUNC(3,0.01,i*0.01,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
        assert(STATE_FUNC(6,0.01,i*0.01,a,NULL,NULL,NULL,NULL,s,NULL,l,NULL,NULL) == 0);
    }
    assert(output == 6);
    free(s); free(l); return 0;
}
"#,
    );
}
