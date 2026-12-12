//! Полная библиотека без start: одна общая переменная, явный запуск и верный C.

use std::path::Path;
use std::process::Command;
use takt_sim::{TickResult, Value};

const LIBRARY: &str = r#"
var counter: u8 := 0;
out seen: u8;
fn increment(value: u8) -> u8 { return value + 1; }
cond BelowLimit = counter < 4;
model Counter {
    start Counting {
        always { counter := increment(counter); }
        ref Counting: BelowLimit;
    }
}
model Display { start Publishing { always { seen := counter; } } }
model Unused { start Wrong { always { counter := 99; } } }
"#;

fn reference(dir: &Path, source: &str) -> Vec<i128> {
    let (ast, _) = takt_lang::parse(source, 0).expect("разбор потребителя");
    let model = takt_lang::semantic::tree::construct_model(
        &ast,
        None,
        &[dir.to_string_lossy().into_owned()],
    )
    .expect("построение композиции");
    let mut unit = takt_sim::build_unit(model).expect("построение эталона");
    (0..3)
        .map(|_| {
            let tick = unit.tick();
            assert!(!matches!(tick, TickResult::Failed(_)), "{tick:?}");
            match unit.variable("seen") {
                Some(Value::Number(value)) => value,
                other => panic!("неверное значение seen: {other:?}"),
            }
        })
        .collect()
}

fn native_c(dir: &Path, source: &str) -> Vec<i128> {
    takt_lang::compile_to_c(
        "library_app",
        source,
        dir.to_str().expect("путь UTF-8"),
        &[dir.to_string_lossy().into_owned()],
        &takt_lang::GenerateOptions::default(),
    )
    .expect("генерация C");
    std::fs::write(
        dir.join("driver.c"),
        r#"#include <stdio.h>
#include "library_app.h"
static long last_seen;
static void write_number(LibraryApp_Out_NumericPort port, uint8_t index, int64_t value, void *user) {
    (void)port; (void)index; (void)user;
    last_seen = (long)value;
}
int main(void) {
    LibraryApp model = {0};
    model.write_numeric = write_number;
    LibraryApp_init(&model);
    for (int tick = 0; tick < 3; ++tick) {
        LibraryApp_tick(&model);
        printf("%ld\n", last_seen);
    }
    return 0;
}
"#,
    )
    .expect("запись драйвера");
    let binary = dir.join("library_app_run");
    let compile = Command::new("cc")
        .args(["-std=c11", "-Wall", "-Werror", "-I"])
        .arg(dir)
        .arg(dir.join("library_app.c"))
        .arg(dir.join("driver.c"))
        .arg("-o")
        .arg(&binary)
        .output()
        .expect("запуск C-компилятора");
    assert!(
        compile.status.success(),
        "{}",
        String::from_utf8_lossy(&compile.stderr)
    );
    let run = Command::new(binary).output().expect("запуск C");
    assert!(run.status.success());
    String::from_utf8_lossy(&run.stdout)
        .lines()
        .map(|line| line.parse().expect("значение seen"))
        .collect()
}

#[test]
fn whole_library_matches_reference_in_c_for_plain_alias_and_transitive_imports() {
    if Command::new("cc").arg("--version").output().is_err() {
        eprintln!("[ПРОПУСК] native C: компилятор cc не найден");
        return;
    }
    for import in [
        "import \"devices.takt\";",
        "import \"devices.takt\" as Hardware;",
        "import \"middle.takt\";",
    ] {
        let dir = tempfile::tempdir().expect("каталог пробы");
        std::fs::write(dir.path().join("devices.takt"), LIBRARY).expect("библиотека");
        std::fs::write(dir.path().join("middle.takt"), "import \"devices.takt\";")
            .expect("промежуточная библиотека");
        let source = format!("{import}\nstart Main = Counter | Display;");
        let trace = reference(dir.path(), &source);
        assert_eq!(trace, [1, 2, 3], "{import}");
        assert_eq!(native_c(dir.path(), &source), trace, "{import}");
    }
}

#[test]
fn importing_a_library_does_not_run_any_of_its_models() {
    let dir = tempfile::tempdir().expect("каталог пробы");
    std::fs::write(dir.path().join("devices.takt"), LIBRARY).expect("библиотека");
    let source = "import \"devices.takt\"; start Main { always { seen := counter; } }";
    assert_eq!(reference(dir.path(), source), [0, 0, 0]);
}
