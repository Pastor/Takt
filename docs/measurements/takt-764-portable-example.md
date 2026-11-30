# TAKT-764: переносимое имя примера порядка соседей

1 декабря 2026. База `v2 1e1013cd94d1a64ab8f3fedecdb3d94f67980b62`,
ветка `codex/takt-764`, отдельный worktree `9532/Takt`.

Пример книги переименован из `neighbour-order.takt` в
`neighbour_order.takt`. Обновлены два действующих включения:
`book/src/11-execution/index.typ` и
`takt-wasm/tests/execution/execution_tests.rs`. Историческая команда
в отчёте `takt-740-order-dependencies.md` сохранена как свидетельство
прошлого прогона; её нынешний путь содержит подчёркивание.

Байты примера до и после совпадают с fixture
`takt-wasm/tests/data/execution/execution-order.takt`:
SHA-256 `81f0e2bb2a28233ae3618c53d8c30cb644b07b707d737ae0b412cf8c296c7259`.
Сверка через `git show 1e1013cd:book/src/11-execution/examples/neighbour-order.takt`
и `Path.read_bytes()` дала равенство всех трёх источников.
Файл execution-тестов равен базовому после единственной подстановки пути.
В книге больше нет basename `.takt` с дефисом.

Сохранены ожидания: прямой порядок после первого такта — `shared = 1`,
`seen = 1`, A в `Done`, B в `Noticed`; обратный — `shared = 1`,
`seen = 0`, B в `Waiting`, после следующего такта `seen = 1`, B в `Noticed`.
Остальные пять тестов, адреса экземпляров, зависимости и драйверы не менялись.
Новых тестов для переименования не добавляли.

Окружение всех сборок и проверок:

```sh
export PATH=/Users/pastor/.local/share/takt-verification-tools/bin:$PATH
export CARGO_TARGET_DIR="$PWD/target/takt-764"
export CARGO_BUILD_JOBS=2
export MAKEFLAGS=-j2
export TAKTC="$PWD/target/takt-764/debug/taktc"
export PRECHECK_STRICT=1
```

Инструменты: Apple clang 21.0.0, MatIEC 0.1, rustc 1.97.1,
Verilator 5.054. Сырые журналы и сборки проверки лежат в
`/private/tmp/takt-764`; `direct/results.jsonl` содержит точные argv
восьми команд прямой проверки с кодами 0.

| Команда | Код | Результат |
|---|---|---|
| `cargo build --locked --offline --bin taktc --all-features` | 0 | Свежая CLI, 26,72 с |
| `cargo fmt --all -- --check` | 0 | Форматирование |
| `python3 scripts/check-links.py --self-test` | 0 | Самопроверка ссылок |
| `python3 scripts/check-links.py` | 0 | 522 ссылки, битых нет до добавления отчёта |
| `typst compile --root book book/src/main.typ /private/tmp/takt-764/book.pdf` | 0 | PDF книги |
| `typst compile --features html --format html --root book book/src/main.typ /private/tmp/takt-764/book.html` | 0 | HTML, штатные предупреждения печатных элементов |
| `python3 scripts/build-web-help.py /private/tmp/takt-764/book.html /private/tmp/takt-764/help.html` | 0 | Справка, 431 заголовок |
| `PRECHECK_STRICT=1 TAKTC="$PWD/target/takt-764/debug/taktc" sh scripts/test-book-targets.sh` | 0 | Три контроля: согласованный вход, повреждённый C, штатная граница |
| `PRECHECK_STRICT=1 TAKTC="$PWD/target/takt-764/debug/taktc" sh scripts/check-book-targets.sh` | 0 | 128 пар, 16 штатных отказов целей, 0 инструментальных отказов |
| `cargo test --locked --offline -p takt-wasm --test execution` | 0 | 7 passed, 0 failed, 0 ignored, 0 filtered out |
| `python3 scripts/check-docs-style.py` | 0 | Стиль документов |
| `python3 scripts/check-links.py` | 0 | Итоговые относительные ссылки |
| `git diff --check` | 0 | Пробельных ошибок нет |

Прямая проверка, все команды завершились кодом 0:

```sh
for t in c st rust sv; do
  target/takt-764/debug/taktc compile book/src/11-execution/examples/neighbour_order.takt -t "$t" -o "/private/tmp/takt-764/direct/$t"
done
cc -std=c11 -Wall -Wextra -Wno-unused-parameter -Werror -I /private/tmp/takt-764/direct/c -c /private/tmp/takt-764/direct/c/neighbour_order.c -o /private/tmp/takt-764/direct/c/neighbour_order.o
iec2c -I /Users/pastor/.local/share/matiec/lib -T /private/tmp/takt-764/direct/st /private/tmp/takt-764/direct/st/neighbour_order.st
rustc --edition 2021 --crate-type=lib -D warnings /private/tmp/takt-764/direct/rust/neighbour_order.rs --out-dir /private/tmp/takt-764/direct/rust
verilator --lint-only -Wall /private/tmp/takt-764/direct/sv/neighbour_order.sv
```

Каталоги вывода предварительно созданы. Штатные ворота дополнительно
проверяют Rust через clippy с `-D warnings`; флаги и исключения не менялись.

Продуктовый код, политика имён генераторов, checker, baseline, fixture,
README и исходные отчёты отказа не менялись. Общее поведение CLI с дефисом
в имени остаётся за рамками исправления; это уже воспроизведённая причина
исходного отказа, отдельной новой проблемы при проверке не выявлено.
Полный precheck выполняет новая сессия выкатчика после публикации.
`make check`, стенд, SSH, Docker, БД, миграции, слияние и push не выполнялись.
