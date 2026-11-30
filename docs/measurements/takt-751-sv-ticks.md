# Начальный отсчёт тактового таймера SystemVerilog

Дата: 30 ноября 2026 года. Исполнитель: GPT-6.2.
Дело: `TAKT-751`, aNaL `2027`, проект `22`.
Рабочее дерево: `/Users/pastor/.codex/worktrees/87bb/Takt`.
Ветка: `codex/takt-751`, исходная база `e636499b729ba8db84ab7447718bf305e9e6b2c4`.
Включена актуальная `v2 9931879a` коммитом `d4bf7a3d`.

## Причина и исправление

Эталон проверяет `after Nt` по числу уже завершённых тактов. В первом
вызове начального состояния это 0. Прежний SV всегда вычислял
`dwell_next=1` при первом обнаружении входа и немедленно проверял его.
Из-за этого `after 2t` переводил автомат на такт раньше.
После обычного перехода отсчёт 1 верен: такт перехода уже завершён.

Служебный бит `*_takt_dwell_started` различает первый вызов и последующие.
Он сбрасывается общим reset, обновляется только при активном вызове уровня
и защёлкивается при `en`. Первый вызов проверяет 0; последующие вызовы
сохраняют прежнюю формулу входа/увеличения. Вложенный уровень начинает
отсчёт при своём первом вызове, как после исправления времени реализации.
Метка часов и отложенный начальный `enter` вложенной модели сохраняются.

Промежуточная реализация различала первый вызов по `prev_state=END`.
Отдельный тест показал, что законное имя начального состояния `End`
могло удержать счётчик в нуле. Этот вариант заменён явным служебным битом.

Дополнительно ширина счётчика учитывает литералы `after Nt`,
включая переход 255/256. Для `after 0t` порождается постоянное истинное
условие: строгое сравнение беззнакового счётчика с нулём отвергал Verilator.
Эталон, формат сценария, исходная модель, драйвер и точка выборки не менялись.
C/Rust/ST, настройки защит и публичные интерфейсы не менялись.

## Доказательства отказа и исправления

Исходный [воспроизводитель](takt-736-sync-reproducer/check.py) на базе
завершился кодом 0, подтвердив известный дефект обеих SV-целей.
Это исторический успех эксперимента о различии, а не эквивалентность.
После исправления тот же файл требует фактического совпадения.
[Модель](takt-736-sync-reproducer/scenario.takt),
[сценарий](takt-736-sync-reproducer/scenario.json),
[драйвер](takt-736-sync-reproducer/tb.sv) и
[команда порождения/Verilator](takt-736-sync-reproducer/reproduce.sh)
совпадают с исходной базой побайтно.

| Этап | Коммит / команда | Код | Наблюдение |
|---|---|---:|---|
| RED исходного дефекта | `a1472ea`, `cargo test --offline --locked -p takt-sim --test conformance initial_after_two_ticks -- --test-threads=1 --nocapture` | 101 | Настоящий RTL: `[0,0,1,1]`, эталон `[0,0,0,1]` |
| Промежуточный GREEN | `d2f6c77`, та же команда | 0 | Обе цели дают `[0,0,0,1]` |
| RED нулевой границы | `f83eb62`, `cargo test --offline --locked -p takt-sim --test conformance tick_boundaries_reset_enable_every_and_reentry -- --test-threads=1 --nocapture` | 101 | Verilator `UNSIGNED`: сравнение с 0 |
| RED ширины | `cargo test --offline --locked -p takt-sim --test conformance wide_tick_boundaries_match_sv -- --test-threads=1 --nocapture` без трёх строк учёта AfterTicks | 101 | Verilator `WIDTHEXPAND`: 8 бит при пороге 256 |
| Промежуточный GREEN границ | `d8e7f87`, полная матрица до разделения на два теста | 0 | 48 сочетаний, Verilator и Yosys, 202,97 с |
| RED имени состояния | `88a53ba`, `cargo test --offline --locked --all-features -p takt-sim --test conformance initial_timer_does_not_depend_on_start_state_name -- --test-threads=1 --nocapture` | 101 | `[0,0,0,0]` вместо `[0,0,0,1]` |
| GREEN имени состояния | та же команда с явным служебным битом | 0 | SV и SV-MMIO совпали |

Для RED ширины временно удалялись только три строки `AfterTicks` из
`max_units_in_tree`; Python `try/finally` восстановил файл после команды.
RED не обусловлен отсутствующим инструментом или ошибкой сборки теста.
Промежуточные успехи не заменяют повторные проверки окончательной версии.
Покрытие строк не измерялось; процент покрытия не заявляется.

## Повторение

Все Cargo-команды из корня ветки используют собственный каталог сборки:

```sh
export CARGO_TARGET_DIR="$PWD/target/takt-751"
export CARGO_BUILD_JOBS=2
export MAKEFLAGS=-j2
export PRECHECK_STRICT=1
export SV_GATE_REQUIRED=1
export CARGO_NET_OFFLINE=true
cargo build --offline --locked --all-features -p takt-lang --bin taktc -p takt-sim --bin takt-sim
TAKTC="$CARGO_TARGET_DIR/debug/taktc" TAKT_SIM="$CARGO_TARGET_DIR/debug/takt-sim" python3 docs/measurements/takt-736-sync-reproducer/check.py
cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_sv_time_tests -- --test-threads=1 --nocapture
```

Новая [регрессия](../../takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs)
исполняет Verilator и Yosys; отсутствие инструмента завершает проверку ошибкой.
Матрица охватывает 0/1/2/3/255/256t, корень/реализацию, case/table и обе
SV-цели. Сверяются оба выхода после каждого фронта, включая `en=0`, reset
с приоритетом над `en=0`, повторный вход и блок `every 1ms`.
Число отсчётов: `max(N,8)*3+30`. Отдельная регрессия использует исходные
четыре отсчёта без изменения драйвера.

## Отдельный отрицательный контроль C/Rust на 256t

[Команда контроля](takt-751-controls.py) исполняет CLI и настоящие C,
Rust, MatIEC и Verilator. Она не превращает отказ в пропуск и заканчивается
кодом 1 при любом несовпадении, сохраняя отчёты при `--output`.
На 0/1/2/3/255t все четыре цели совпадают, корневая и вложенная формы.
На 256t C и Rust воспроизводят прежнее ограничение ширины; ST/SV совпадают.
Для C первое различие на такте 258, `result=0` вместо 1; Rust отвергает
`u8 >= 256` с `overflowing_literals`. Эти генераторы не входят в исправление; координатор связал отдельное дело `TAKT-752`.

Точная корневая модель отрицательного контроля:

```takt
clock 1kHz; out result: bit; start Waiting { ref Done: after 256t; } state Done { always { result := 1; } ref Done; }
```

Точная вложенная модель:

```takt
clock 1kHz; model Child { out result: bit; start Waiting { ref Done: after 256t; } state Done { always { result := 1; } ref Done; } } model Host { start Idle { ref Work; } state Work = Child { next Stop; } state Stop { ref Stop; } } start Main = Host;
```

Сохранены точные [корневая модель](takt-751-evidence/after-256-root.takt),
[вложенная модель](takt-751-evidence/after-256-nested.takt),
[сценарий](takt-751-evidence/scenario-256.json),
[корневые отчёты](takt-751-evidence/after-256-root-reports.json) и
[вложенные отчёты](takt-751-evidence/after-256-nested-reports.json).
Сценарий каждой формы — JSON-массив из 264 пустых объектов.
C/Rust-части отчётов baseline/current сравнены структурно через `assert`:
они совпали; вложенная C-форма впервые расходится на такте 259. Команды проверки и подтверждения исходной базы:

```sh
TAKT_SIM="$CARGO_TARGET_DIR/debug/takt-sim" python3 docs/measurements/takt-751-controls.py --output /private/tmp/takt751-current-controls
mkdir -p /private/tmp/takt751-base
git archive e636499b | tar -x -C /private/tmp/takt751-base
CARGO_TARGET_DIR="$PWD/target/takt-751-baseline" cargo build --offline --locked --manifest-path /private/tmp/takt751-base/Cargo.toml -p takt-lang --bin taktc -p takt-sim --bin takt-sim
TAKT_SIM="$PWD/target/takt-751-baseline/debug/takt-sim" python3 docs/measurements/takt-751-controls.py --ticks 256 --output /private/tmp/takt751-baseline-controls
```

## Отдельный дефект every при внешнем времени

Расширение проверки на профиль часов без объявления `clock` обнаружило
прежнее позднее обновление метки входа после перехода. При `en=0` до
следующего вызова теряется время между переходом и этим вызовом.
Исходный дефект начального отсчёта `after 2t` и это расхождение различны.
Координатор зарегистрировал отдельное дело `TAKT-753`, статус work;
его исправляет другая сессия от стабильного `c8394d88`. Оно не включено в результат этой ветки.

Сохранён [самостоятельный воспроизводитель](takt-751-clock-enable-reproducer/check.py),
точные [модель](takt-751-clock-enable-reproducer/ticks.takt),
[драйвер](takt-751-clock-enable-reproducer/tb.sv) и
[эталонные отсчёты](takt-751-clock-enable-reproducer/expected.json).
Для отделения от раннего `after 2t` он использует `after 0t`:
переход одинаков при любом начальном отсчёте.
54 ожидаемых пары получены неизменённым `Unit` при тех же времени,
reset и enable; сохранён весь вектор, значения не подгонялись.

Обе версии компилятора дают один и тот же контрпример во всех четырёх
сочетаниях: SV/SV-MMIO и case/table. На индексе 3, то есть четвёртом
отсчёте, фактически `[result=1,pulse=0]`, ожидается `[1,1]`.
[Отчёты базы и ветки](takt-751-evidence/clock-entry-reports.json) совпали.
Оба запуска заканчиваются 1, а не успехом подтверждения дефекта:

```sh
TAKTC="$PWD/target/takt-751-baseline/debug/taktc" python3 docs/measurements/takt-751-clock-enable-reproducer/check.py --output /private/tmp/takt751-clock-baseline
TAKTC="$CARGO_TARGET_DIR/debug/taktc" python3 docs/measurements/takt-751-clock-enable-reproducer/check.py --output /private/tmp/takt751-clock-current
```

Точные новые Cargo-проверки `clock_profile_tick_timer_matches_sv` и
`clock_profile_every_enable_entry_matches_sv` сохранены в
[применимом патче](takt-751-clock-enable-reproducer/cargo-checks.patch).
По явному указанию координатора они выделены из нативного набора исходной
тактовой задачи в самостоятельный вход отдельного исправления. До выделения
оба реально завершались кодом 101; ожидания и тела тестов не менялись,
`ignored` не добавлялся. Опубликованные и существовавшие прежде проверки
не удалялись. `git apply --check` подтверждает применимость патча. Первый даёт `pulse=2` вместо 3 на индексе 7, второй — 0 вместо 1
на индексе 3. В этой ветке захват метки входа не менялся. Владелец поручил исправить
оба SV-дефекта до выкатки; второе исправление выполняет отдельная сессия
в другом worktree. Полные ворота и выкатка последуют после публикации обоих.

## Проверки окончательной версии

Окончательный код генератора использует явный бит первого вызова (`723eccb`).
После согласованного выделения новых clock/entry проверок (`c8394d8`)
родные тесты запускаются без `--skip` и без `ignored`.
Общие переменные окружения приведены выше; все команды ниже выполнены
из корня этого worktree. Промежуточный полный SV-прогон был красным именно
из-за нового отдельного clock/entry случая: 79 passed, 1 failed, код 101.
Он не засчитан как готовность.

| Команда | Код | Результат |
|---|---:|---|
| `cargo build --offline --locked --all-features -p takt-lang --bin taktc -p takt-sim --bin takt-sim` | 0 | Свежие CLI окончательного генератора |
| `cargo test --offline --locked --all-features -p takt-lang --lib` | 0 | 1278/1278 |
| `cargo test --offline --locked --all-features -p takt-lang --test targets sv -- --test-threads=1` | 0 | 91/91, обе цели и матрицы |
| `cargo test --offline --locked --all-features -p takt-lang --test targets codegen_tests -- --test-threads=1` | 0 | 43/43 |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance sv -- --test-threads=1` | 0 | 80/80, 0 ignored, 292,75 с; лог `/private/tmp/takt751-final-sv.log` |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_sv_time_tests::ticks::initial -- --test-threads=1` | 0 | Исходная модель и законное стартовое End, 2/2 |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance tick_boundaries_reset_enable_every_and_reentry -- --test-threads=1` | 0 | 32 сочетания, 69,33 с |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance wide_tick_boundaries_match_sv -- --test-threads=1` | 0 | Ещё 16 сочетаний, 109,47 с |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_sv_time_tests::implementation -- --test-threads=1` | 0 | 3/3, прежнее вложенное время сохранено |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_time_implementation -- --test-threads=1` | 0 | C/Rust/ST, 10/10 |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_c_time -- --test-threads=1` | 0 | 6/6 |
| `cargo clippy --offline --locked -p takt-lang -p takt-sim --all-targets --all-features -- -D warnings` | 0 | Предупреждений нет |
| `cargo fmt --all -- --check` | 0 | Формат |
| `python3 scripts/check-target-capabilities.py --self-test` | 0 | Все отрицательные пробы пойманы |
| `python3 scripts/check-target-capabilities.py` | 0 | 14 строк, 8 целей, производные таблицы совпали |
| `python3 scripts/check-target-capabilities.py --probe "$CARGO_TARGET_DIR/debug/taktc"` | 0 | 50/50 настоящих CLI-проб |
| `TAKTC="$CARGO_TARGET_DIR/debug/taktc" TAKT_SIM="$CARGO_TARGET_DIR/debug/takt-sim" python3 docs/measurements/takt-736-sync-reproducer/check.py` | 0 | Обе цели `0,0,0,1`, модель/драйвер сохранены |
| `"$CARGO_TARGET_DIR/debug/takt-sim" compare-scenario docs/measurements/takt-736-sync-reproducer/scenario.takt -s docs/measurements/takt-736-sync-reproducer/scenario.json --target c,rust,st,sv --tick-hz 1000 -o /private/tmp/takt751-final-compare` | 0 | Все четыре цели matched |
| `PRECHECK_STRICT=1 bash scripts/check-wasm.sh` | 0 | Ядро 3301 КиБ, экспорт 4873 КиБ; 84 генерации, 6 трасс, 6 экспортов |
| `TAKTC="$CARGO_TARGET_DIR/debug/taktc" sh scripts/check-book-generated.sh` | 0 | Все 6 сохранённых снимков совпали |
| `MAKEFLAGS=-j2 make -C book pdf` | 0 | PDF собран |
| `typst compile --features html --format html --root "$PWD/book" book/src/main.typ /private/tmp/takt751-help/book.html` | 0 | Документ HTML собран |
| `python3 scripts/build-web-help.py /private/tmp/takt751-help/book.html /private/tmp/takt751-help/help.html` | 0 | 431 заголовок, 1155 КиБ |
| `sh scripts/test-check-messages.sh` и `python3 scripts/check-messages.py` | 0, 0 | Каталоги и ловушки |
| `sh scripts/test-check-message-literals.sh` и `python3 scripts/check-message-literals.py` | 0, 0 | Литералы и ловушки |
| `sh scripts/test-check-comments.sh` и `python3 scripts/check-comments.py` | 0, 0 | Новых нарушений нет |
| `sh scripts/test-module-size.sh` и `sh scripts/check-module-size.sh` | 0, 0 | Новых превышений нет |
| `python3 scripts/check-links.py --self-test` и `python3 scripts/check-links.py` | 0, 0 | Относительные ссылки исправны |
| `python3 scripts/check-test-targets.py --self-test` / `python3 scripts/check-test-targets.py` | 0 / 1 | Только прежние T1/T3, см. ниже |
| `sh scripts/test-check-docs-style.sh` / `python3 scripts/check-docs-style.py` | 0 / 1 | Только прежние 30 D3, см. ниже |
| `git apply --check docs/measurements/takt-751-clock-enable-reproducer/cargo-checks.patch` | 0 | Отдельные RED-проверки применимы без изменения |
| `git diff --check e636499b` и `git diff --cached --check` | 0, 0 | Все изменения и staged, пробелы |

CLI `compare-scenario` поддерживает только c/rust/st/sv. Проба с добавлением
sv-mmio возвращает штатный отказ 1; это не исполнение этой цели.
SV-MMIO проверен самостоятельным четырёхшаговым драйвером, граничной
матрицей, генераторными проверками, настоящим Verilator и Yosys.

Восемь штатных примеров повторены окончательным CLI: порождение дважды,
побайтное сравнение с сохранённым RTL, строгий Verilator, Yosys и штатный
тестбенч. Все восемь прошли, сохранённый RTL не потребовал обновления.
Точная повторяемая команда с выбором своего CLI, без правки исторического скрипта:

```sh
python3 - <<'PY_EXAMPLES'
import importlib.util
from pathlib import Path
spec = importlib.util.spec_from_file_location('examples', 'docs/measurements/takt-735-check-examples.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
m.TAKTC = Path('target/takt-751/debug/taktc').resolve()
for name in ['stacker', 'elevator_mini', 'regulator', 'pid_regulator', 'batch_cycle', 'port_arrows']:
    m.check('sv', name, False)
for name in ['stacker', 'regulator']:
    m.check('sv-mmio', name, False)
PY_EXAMPLES
```

Полный клиент не запускался: JS/UI не менялись. WASM проверен, поскольку
генератор общий. Редакторские входы в этой сверке — 0; это не заявка на полный
клиентский набор. Полные ворота выполняет отдельная роль после публикации.

## Границы и прежние отказы

На базе `e636499b` и текущих документах `check-docs-style.py` возвращает 1
с одинаковыми 30 D3 исторического исследования. `check-test-targets.py`
также возвращает 1 на обеих версиях с побайтно одинаковым выводом:

```text
[T1] takt-wasm/tests/execution.rs — файл в tests/ верхнего уровня — это новая тестовая цель
[T3] takt-wasm/tests/fixtures — у темы нет main.rs — наборы не собираются
```

Сравнение выполнено на архиве базы с `DS_ROOT` и `TT_ROOT`;
коды и объединённый stdout/stderr равны через Python `assert`.
Baseline не менялся, чужие нарушения не исправлялись.
Все изменённые файлы проверяются относительно исходной базы, включая
staged, unstaged и untracked; одной пустой `git diff` после staging недостаточно.
Для каждого пути из `git diff --name-only e636499b`, `git diff --cached --name-only`
и `git ls-files --others --exclude-standard` вызван `check(path, relative_name)`
из `scripts/check-docs-style.py`, включая файлы вне штатной выборки.
Находки сопоставлены с тем же анализатором на `git show e636499b:path`.
Новых замечаний нет. В изменённом старом `conformance_sv_time_tests.rs`
сохраняются два прежних D3 на строках 161/273; эти строки
не менялись. Они не входят в штатную документную выборку и выделены
отдельно от 30 D3 исторического исследования.

`make check`, полный `precheck.sh`, стенд, SSH и данные не затрагивались.
Общие ветки и чужие worktree не менялись, push и выкатки не было.
Языковая версия `0.19.0` и версии пакетов сохранены; выпуск WASM поручен
другой роли с учётом неизменности уже опубликованного пакета.
