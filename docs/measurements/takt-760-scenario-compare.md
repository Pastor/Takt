# TAKT-760: регрессия сверки сценария после исправления SV

30 ноября 2026. Ветка `codex/takt-760` от точного `v2 828e4206`,
worktree `8308/Takt`. Изменён только интеграционный тест и этот отчёт
с записями CONTEXT/PROTOCOL. Продуктовый код, модель, драйверы,
эталон и проверки строгости не менялись.

## Причина и исходный отказ

Исходная команда на неизменённом тесте:

```sh
export CARGO_TARGET_DIR="$PWD/target/takt-760"
export CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2
cargo test --offline --locked --all-features -p takt-sim --test sim a_tick_profile_refuses_irregular_clock_instead_of_comparing_different_inputs -- --nocapture
```

Код 101, 0 passed / 1 failed / 0 ignored / 240 filtered out:

```text
panicked at takt-sim/tests/sim/scenario_compare_tests.rs:431:5:
assertion failed: !output.status.success()
```

Это обычный сценарий `[{},{},{},{}]` и цель SV. Проверка нерегулярного
`time_ms` находится после этого assert и не достигалась. Исторический
RED TAKT-751 остаётся свидетельством прежнего дефекта SV; после
исправления `after 2t` требование `different` на такте 3 устарело.

До правки теста отдельный реальный SV-прогон вернул код 0 и `matched`.
Его `reference.json` сохранён в `/private/tmp/takt-760/baseline-sv/`.
Новая регрессия требует точного совпадения C/Rust/ST/SV с этой трассой:

| Такт | now_ns | result |
| --- | --- | --- |
| 1 | 0 | 0 |
| 2 | 1000000 | 0 |
| 3 | 2000000 | 0 |
| 4 | 3000000 | 1 |

Также проверяются тип `bit`, `signed: false`, экземпляр `scenario[1]`,
источник `scenario::result` и порт `result`. Переход выполняется на
третьем такте, действие состояния Done — на четвёртом.

## Изменение регрессии

В `takt-sim/tests/sim/scenario_compare_tests.rs` проверки разделены:

- `a_tick_profile_after_two_ticks_matches_every_target`: для каждой цели
  код 0, полный JSON-отчёт `matched`, `error: null`, `difference: null`,
  точный эталон и равенство всей реальной трассы эталону.
- `a_tick_profile_refuses_irregular_clock_instead_of_comparing_different_inputs`:
  исходный `time_ms: 2` сохранён; добавлен `time_ms: 0` для шага после первого.
  Обе нерегулярности проверяются на всех четырёх целях: код 1,
  `status: error`, конкретная причина отказа профиля в JSON и stderr,
  отсутствие эталонной трассы и каталога цели. Отказ не считается совпадением.

## Команды и результаты

Все Cargo-команды выполнены с указанными выше переменными, offline/locked
и всеми features. Использовались настоящие Apple clang 21.0.0,
Rust 1.97.1, установленный `~/.local/bin/iec2c`, Verilator 5.054.
Положительные контроли запускают реальные компиляторы и исполняемые драйверы.
Существующие тесты ошибок инструментов и повреждений драйвера сохранены.

| Команда | Код | Результат |
| --- | --- | --- |
| `cargo test --offline --locked --all-features -p takt-sim --test sim scenario_compare -- --nocapture` | 0 | 23 passed, 0 failed, 0 ignored, 219 filtered out |
| `cargo test --offline --locked --all-features -p takt-sim --test sim -- --nocapture` | 0 | 242 passed, 0 failed, 0 ignored, 0 filtered out |
| `cargo clippy --offline --locked --all-features -p takt-sim --test sim -- -D warnings` | 0 | без предупреждений |
| `cargo fmt --all -- --check` | 0 | формат соответствует |
| `git diff --check` | 0 | пробельных ошибок нет |
| `python3 scripts/check-docs-style.py` | 0 | 104 документа, нарушений нет |
| `python3 scripts/check-links.py` | 0 | 503 ссылки, битых нет |

После первого успешного запуска scenario_compare уточнён текст проверки
причины отрицательного контроля и закреплён русский каталог сообщений.
Полный sim выполнен уже на окончательной версии и включает все 23
scenario_compare-теста. Повторные тесты без новых изменений не требуются.

Отдельно выполнены 12 CLI-прогонов с сохранением артефактов:

```sh
target/takt-760/debug/takt-sim compare-scenario /private/tmp/takt-760/probe.takt -s /private/tmp/takt-760/regular.json --target c --output /private/tmp/takt-760/regular-c
```

Та же команда выполнена с `--target rust`, `st`, `sv` и соответствующим
новым output. Для отрицательных контролей сценарий заменён на
`irregular-2.json` и `irregular-0.json`, вывод — в отдельные новые каталоги.
Во всех CLI-прогонах `TAKT_LANG=ru`, `CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`.

| Сценарий | C | Rust | ST | SV |
| --- | --- | --- | --- | --- |
| Четыре обычных такта | 0 / matched | 0 / matched | 0 / matched | 0 / matched |
| Второй шаг time_ms: 2 | 1 / error | 1 / error | 1 / error | 1 / error |
| Второй шаг time_ms: 0 | 1 / error | 1 / error | 1 / error | 1 / error |

Все четыре полные эталонные трассы по структуре и значениям JSON равны
сохранённому до правки эталону SV; реальные трассы каждой цели равны
ему же. Успешный отчёт для SV:

```json
[{"target":"sv","status":"matched","error":null,"difference":null}]
```

Все восемь отрицательных отчётов:

```json
{"error":"time_ms не соответствует периоду профиля такты: цели считают фиксированные такты","status":"error"}
```

Полные команды, exitcodes, stdout/stderr, отчёты и трассы CLI сохранены
в `/private/tmp/takt-760/evidence.json`; прочие журналы: `red.log`,
`scenario-compare.log`, `sim.log`, `clippy.log` в том же каталоге.
Эти локальные артефакты не входят в коммит; существенные результаты
и трасса приведены выше и закреплены в интеграционных проверках.

## Границы

`make check`, полный precheck и стенд не запускались по заданию Р2589.
SSH, Docker, БД, миграции и данные не затрагивались. Слияния в main/v2,
push и выкатки нет. Полные строгие ворота повторяет новый выкатчик после
публикации; текущие проверки подтверждают локальную готовность ветки.
