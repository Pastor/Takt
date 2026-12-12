//! Заметки диагностики доезжают до пользователя эталона.
//!
//! # Что здесь проверяется
//!
//! Формат диагностики - свойство самой диагностики, а не бинарника. Печать заметок жила
//! **только** в `format_compile_error`, а `takt-sim` строил текст своей функцией, где
//! цикла по заметкам не было.
//!
//! | Потребитель | Что печатал |
//! |---|---|
//! | `taktc` | код ошибки **и** сноску |
//! | `takt-sim` | только код ошибки |
//!
//! Сноска - единственный указатель выхода из этой ситуации, и именно её пользователь
//! эталона не видел.
//!
//! Тест сквозной - гоняет **бинарник**: печать живёт в `bin/takt_sim.rs`, и проверять
//! надо ровно то, что увидит пользователь (образец - `diagnostics_tests`).

use std::process::Command;

/// Библиотека: запускается модель Helper, а не имя подключения Lib.
const LIB: &str = "model Helper {\n\
                   \x20   var n: u8 := 0;\n\
                   \x20   start Idle {\n\
                   \x20       always { n := n + 1; }\n\
                   \x20       ref Idle: n < 3;\n\
                   \x20   }\n\
                   }\n";

/// Приложение ошибочно пытается запустить имя подключения библиотеки.
const APP: &str = "import \"lib.takt\";\n\nstart Main = Lib;\n";

fn workspace() -> std::path::PathBuf {
    let thread = std::thread::current()
        .name()
        .unwrap_or("single")
        .replace(':', "_");
    let dir = std::env::temp_dir()
        .join(format!("takt_pid{}", std::process::id()))
        .join(format!("takt_0279_sim_{thread}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("создание каталога");
    std::fs::write(dir.join("lib.takt"), LIB).expect("запись библиотеки");
    std::fs::write(dir.join("app.takt"), APP).expect("запись приложения");
    dir
}

/// **Эталон печатает заметку так же, как компилятор.**
#[test]
fn simulator_prints_diagnostic_notes() {
    let dir = workspace();
    let out = Command::new(env!("CARGO_BIN_EXE_takt-sim"))
        .args([
            dir.join("app.takt").to_str().expect("путь в UTF-8"),
            "-I",
            dir.to_str().expect("путь в UTF-8"),
            "--steps",
            "1",
        ])
        .output()
        .expect("запуск симулятора");
    assert!(!out.status.success(), "вход обязан отвергаться");
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("[SE-001]"), "код диагностики потерян: {err}");
    assert!(
        err.contains("примечание:"),
        "заметка не доехала до пользователя эталона: {err}"
    );
    assert!(
        err.contains("библиотеки без состояний"),
        "заметка обязана пояснять, что запускаются модели библиотеки: {err}"
    );
}
