# Частота библиотечной сверки сценариев

30 ноября 2026. `TAKT-744`, aNaL 2020; исполнитель `gpt-6.2`.
Дерево `/Users/pastor/.codex/worktrees/8881/Takt`, новая ветка
`codex/takt-744-review` от `821629b1e85f8d363d0741e1c443871c218cc636`.
Согласованная `v2 7c126ec1df95a2ab69d2ee9ee3767d69f26832d1` включена
коммитом `781f17d`; конфликты CHANGES и CONTEXT разрешены объединением записей.
Исходная ветка `codex/takt-744`, общие ветки и чужие деревья не менялись.

## Дефект и исправление

Публичный `scenario_compare::Request` допускает `tick_hz: Some(0)`.
CLI отклоняет ноль через clap, но библиотечный вызов обходил эту проверку
и попадал в деление `1_000_000_000 / hz` в подготовке эталонной трассы.
Корректная модель с одним bit-выходом и сценарий `[{},{}]` воспроизводят panic.

Регрессии находятся в `takt-sim/src/scenario_compare/tests.rs`.
Они прямо вызывают публичный `compare`, без CLI: ноль должен дать `Err`,
частоты `1_000_000_001` и `u64::MAX` — понятный отказ, `1000 Hz` —
реальное совпадение с C и точное время эталона `0, 1_000_000 ns`.
Причина отказа проверяется и в сохранённом `report.json`.

RED-коммит `e11ffd9`: набор собран и выполнен, два теста прошли,
тест нулевой частоты упал с `attempt to divide by zero`, код 101.
GREEN-коммит `3deea8d`: тот же набор, 3/3, код 0.
Исправление — проверка нуля перед делением с возвратом
`Err("Частота должна быть больше нуля")`. Существующий путь ошибки API
сохраняет причину в отчёте. Генераторы и алгоритм эталона не менялись.

Дополнительный CLI-тест в `takt-sim/tests/sim/scenario_compare_tests.rs`
закрепляет коды завершения: `--tick-hz 0` — 2 от clap без каталога отчёта,
`1000000001` — 1 с отчётом об отказе, `1000` — 0 с `matched`.
Все прежние 19 CLI-регрессий и самостоятельный
[воспроизводитель прежнего дефекта SV](takt-744-reproducer/reproduce.sh)
сохранены. SV `after 2t` в этой задаче не исправляется;
[исходное доказательство](takt-744-scenario-comparison.md) остаётся применимым.

## Проверки

Полный native-прогон: `CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`;
Clippy: `CARGO_BUILD_JOBS=2`.

| Команда | Код | Результат |
|---|---:|---|
| `cargo test -p takt-sim --no-default-features --lib scenario_compare::tests -- --nocapture` до исправления | 101 | 2 прошли, тест нуля упал с делением на ноль |
| Та же команда после исправления | 0 | 3/3 |
| `cargo test -p takt-sim --lib --test sim -- --test-threads=2` | 0 | 230 lib + 239 sim, без пропусков; 20 CLI-тестов сверки |
| `cargo clippy -p takt-sim -p takt-lang --all-targets --all-features -- -D warnings` | 0 | предупреждений нет |
| `python3 scripts/check-links.py --self-test` и `python3 scripts/check-links.py` | 0 | ссылки исправны |
| `bash scripts/test-check-comments.sh` и `python3 scripts/check-comments.py` | 0 | самопроверка и проверка комментариев |
| `bash scripts/test-check-docs-style.sh` | 0 | самопроверка стиля |
| `python3 scripts/check-docs-style.py` | 1 | 30 прежних замечаний, вывод побайтно совпал с проверкой снимка v2 |
| `bash scripts/check-module-size.sh` и `bash scripts/test-module-size.sh` | 0 | лимиты сохранены, самопроверка прошла |
| `python3 scripts/check-test-targets.py --self-test` и `python3 scripts/check-test-targets.py` | 0 | наборы объявлены |
| `cargo fmt --all -- --check` и `git diff --check` | 0 | формат и дифф исправны |

Журналы этой сессии: `/tmp/takt-744-review-red.log`,
`/tmp/takt-744-review-green.log`, `/tmp/takt-744-review-native.log`,
`/tmp/takt-744-review-gates.log`, `/tmp/takt-744-review-clippy.log`.
Для проверки прежних замечаний стиля `git archive 7c126ec1` извлечён
во временный каталог только с документацией и baseline проверок.
`DS_ROOT=<каталог снимка> python3 scripts/check-docs-style.py` дал код 1
и идентичный текущему вывод; журнал `/tmp/takt-744-review-docs-v2.log`.
Ворота и разрешённый долг не менялись.

Полный `scripts/precheck.sh` и `make check` не запускались; выбираются
относящиеся к фактическому диффу шаги. Построчное покрытие не измерялось.
Клиент, мосты WASM и ресурсы побайтно совпадают с согласованной `v2`:
`git diff --exit-code 7c126ec1 -- web takt-wasm takt-wasm-export takt-wasm-io extensions`
даёт код 0. По поручению координатора полный клиентский прогон не повторяется.
Стенд, отправка и выкатка не использовались.
