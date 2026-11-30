# TAKT-756: устройство execution-тестов WASM

Дата: 30 ноября 2026. База: `v2 ff960ee0`, ветка `codex/takt-756`.

`tests/execution/main.rs` объявляет `mod execution_tests`; семь существующих
тестов перенесены в соседний файл. Обе фикстуры находятся в
`tests/data/execution`, который checker рассматривает как данные.
Пути `include_str!` и потребителя `web/tests/execution-browser.mjs`
обновлены; исторические логи не переписывались.

Сравнение с `git show ff960ee0:takt-wasm/tests/execution.rs` подтвердило:
тело набора отличается только тремя путями `include_str!`.
Обе фикстуры побайтно равны исходным. Ожидания и ignored не менялись,
checker, whitelist, baseline и семантика компилятора сохранены.

Все Cargo-команды и WASM-скрипты запускались с окружением:

```sh
export CARGO_TARGET_DIR="$PWD/target/takt-756"
export CARGO_BUILD_JOBS=2
export MAKEFLAGS=-j2
```

| Команда | Код | Результат |
|---|---|---|
| `python3 scripts/check-test-targets.py` | 0 | 10 тем, 399 наборов, нарушений нет |
| `python3 scripts/check-test-targets.py --self-test` | 0 | T0–T3 и согласованный вход |
| `cargo fmt --check` | 0 | Форматирование |
| `cargo test -p takt-wasm` | 0 | 72 unit + 7 execution; 0 failed, 0 ignored; doctests 0 |
| `python3 scripts/check-links.py` | 0 | 461 относительная ссылка |
| `bash scripts/check-module-size.sh` | 0 | 900 модулей; прежняя жёлтая зона 4 файлов |
| `PRECHECK_STRICT=1 bash scripts/test-check-wasm.sh` | 0 | W1–W6, включая обе политики отсутствия node |
| `node --check web/tests/execution-browser.mjs` | 0 | Синтаксис потребителя фикстур |
| `git diff --check` | 0 | Пробельных ошибок нет |
| `cargo build -p takt-lang --bin taktc -p takt-sim --bin takt-sim` | 0 | Собственные CLI, 49,63 с |
| `PRECHECK_STRICT=1 bash scripts/check-wasm.sh` | 0 | Реальный WASM/Node: 84 компиляции, 6 трасс, 6 файлов экспорта; редакторских входов 0 |

Ядро: 3301 КиБ, модуль экспорта: 4873 КиБ. Сборка профиля `wasm`:
43,33 с и 37,37 с соответственно. Проверка стиля четырёх изменённых
документов через функцию `check` из `scripts/check-docs-style.py` — код 0,
находок нет. URL, извлечённые из настоящего браузерного сценария,
разрешаются в обе фикстуры. Проверки пакета исполнялись нативно;
отдельная штатная сверка исполнила собранные WASM-модули в Node.

Оба новых URL фикстур прочитаны Node; содержимое непустое.
Браузерный UI-сценарий целиком здесь не запускался: изменены только пути
к тем же байтам. Исторические результаты UI сохранены в отчёте TAKT-740.

Логи находятся в `/private/tmp/takt-756-cargo-test.log`,
`/private/tmp/takt-756-cli-build.log`, `/private/tmp/takt-756-wasm.log`.

Полный precheck выполняет отдельный выкатчик. `make check`, стенд,
SSH, данные, миграции, слияние и push в этом worktree не выполнялись.
