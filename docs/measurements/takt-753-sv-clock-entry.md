# Время входа SV при внешних часах

## Результат и границы

Задача `TAKT-753`, aNaL project 22, дело 2029. Рабочее дерево
`/Users/pastor/.codex/worktrees/2fab/Takt`, ветка `codex/takt-753`.
Начальная база `c8394d88a26a3c474ad4a6ff6c9ad6460689487c` уже содержит
исправление начального отсчёта из `TAKT-751`. Опубликованная
`v2 ff960ee0` включена коммитом `2f78d37b`; её документы сохранены.

SV/SV-MMIO сохраняют внешнее время входа на фактическом переходе.
Обе формы case/table совпадают с эталоном на строгом исходном векторе
из 54 отсчётов, включая reset и enable. Новые постоянные регрессии
проверяют корень и вложения, смешанный `after Nt`/`every`, паузы,
самопереход, пропуск сроков и фазу периода. Корневой `start End`
начинает отсчёт с нуля, включая начало часов в 123 мс.

Независимая прежняя коллизия вложенного пользовательского `End`
с признаком завершения остаётся. Она воспроизведена и без таймеров
на исходной `e636499b` до `TAKT-751`, на `c8394d88` и текущей реализации.
Точные отрицательные случаи сохранены ниже, существующие регрессии
не ослаблены. C/Rust на 256t остаются отдельным `TAKT-752`.
Версии пакетов, язык `0.19.0`, эталон, настройки защит и формат сценария
не менялись. Общие ветки, стенд и исходный worktree задачи не изменялись.

## Причина и изменение

Прежний генератор обнаруживал вход через `state != prev_state`
на следующем активном вызове и тогда записывал `time_ms`.
Задержка вызова сдвигала начало `after` и `every` вперёд.

Условия теперь читают сохранённый регистр метки. Отдельный бит
`*_takt_entry_started` делает прошедшее время первого вызова нулевым,
независимо от имени состояния и начального значения часов.
Общий хвост уровня после case/table фиксирует `time_ms` при
`state_next != state` и очищает аккумуляторы `every`. Самопереход
сохраняет метку и фазу. Хвост вызывается только у активного уровня,
а регистры защёлкиваются при `en`; reset имеет приоритет над `en`.

Условия не читают новую запись метки из хвоста, поэтому нет обратной
зависимости условий от `state_next` и комбинационной петли.
Механизм тактового `dwell` из `TAKT-751` сохранён, включая его отдельный
признак первого вызова и ширину для 256t. Изменены только два модуля
генератора SV; C/Rust/ST и исполнение эталона не правились.

## Отказ и исправление

Постановка и проверяемое поведение взяты из дела и поручения владельца:
сохранять время перехода при паузах, сохраняя нулевой первый вызов,
reset/enable, тактовые границы и фазу периодического действия.
Применён ECC `tdd-workflow` с настоящим отказом до изменения генератора.

| Этап | Команда / коммит | Код | Наблюдение |
|---|---|---:|---|
| Отказ Cargo | `cargo test -p takt-sim --test conformance clock_profile_ -- --nocapture` | 101 | `after 0t`: индекс 3, `[1,0]` вместо `[1,1]`; `after 2t`: индекс 7, `[1,2]` вместо `[1,3]` |
| Фиксация регрессий | `90090e43` | 0 | Сохранённый Cargo-патч применён до изменения генератора |
| Независимый отказ CLI | исходный `check.py`, отдельно собранный `c8394d88` | 1 | Все четыре формы: индекс 3, `[1,0]` вместо `[1,1]` |
| Первое исправление | `67cd4de` | 0 | Обе Cargo-регрессии прошли, настоящий Verilator и Yosys |
| Итоговый исходный контроль | исходный `check.py` после включения `ff960ee0` | 0 | Все 54 пары совпали во всех четырёх формах |

[Сводка отказа](takt-753-evidence/red.txt),
[точные различия базы](takt-753-evidence/red-clock-entry.json),
[пустой список итоговых различий](takt-753-evidence/green-clock-entry.json).
[Хеши исходных входов](takt-753-evidence/immutable-inputs.json)
подтверждают побайтную неизменность модели, драйвера, эталонного вектора
и строгого скрипта относительно `c8394d88`. Изменение сохранённого
Cargo-патча при включении `v2` касается контекста строк, а не ожиданий.
Процент покрытия строк не измерялся и не заявляется.

## Повторение

```sh
export CARGO_TARGET_DIR="$PWD/target/takt-753"
export CARGO_BUILD_JOBS=2
export MAKEFLAGS=-j2
export PRECHECK_STRICT=1
export SV_GATE_REQUIRED=1
cargo build --offline --locked --all-features --bin taktc --bin takt-sim --bin takt-lsp
TAKTC="$CARGO_TARGET_DIR/debug/taktc" python3 docs/measurements/takt-751-clock-enable-reproducer/check.py
cargo test --offline --locked --all-features -p takt-sim --test conformance sv -- --test-threads=2
cargo test --offline --locked --all-features -p takt-lang --test targets sv -- --test-threads=2
```

[Постоянные регрессии](../../takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs)
исполняют строгий линт Verilator, настоящую симуляцию RTL и синтез Yosys.
Отсутствие инструмента завершает новые проверки ошибкой.
Из исходной тактовой матрицы сохранены все 48 сочетаний
0/1/2/3/255/256t × корень/вложения × SV/SV-MMIO × case/table.
Новые проверки охватывают ещё 24 сочетания внешних часов.
Два дополнительных исходных теста проверяют первый `after 2t`
и корневой старт с именем `End` на обеих SV-целях.

## Проверки итогового дерева

Результаты ниже относятся к собственной ветке с включённой `v2 ff960ee0`.

| Проверка | Код | Результат |
|---|---:|---|
| `cargo test --offline --locked --all-features -p takt-lang -p takt-sim --lib` | 0 | 1278 + 231, всего 1509 |
| `cargo test --offline --locked --all-features -p takt-lang --test targets sv -- --test-threads=2` | 0 | 91/91, 0 ignored |
| `cargo test --offline --locked --all-features -p takt-lang --test targets codegen_tests` | 0 | 43/43 |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance sv -- --test-threads=2` | 0 | 84/84, 0 ignored, 233,32 с |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_time_implementation -- --test-threads=2` | 0 | 10/10, C/Rust/ST |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_c_time -- --test-threads=2` | 0 | 6/6 |
| `cargo clippy --offline --locked --all-targets --all-features -- -D warnings` | 0 | Все цели workspace, без предупреждений |
| `cargo build --offline --locked --all-features --bin taktc --bin takt-sim --bin takt-lsp` | 0 | Три общих CLI после включения опубликованной базы |
| `PRECHECK_STRICT=1 bash scripts/check-wasm.sh` | 0 | Ядро 3302 КиБ, экспорт 4873 КиБ; 84 генерации, 6 трасс, 6 экспортов |
| `python3 scripts/check-target-capabilities.py --self-test` | 0 | Повреждённые свидетельства и публикации отвергаются |
| `python3 scripts/check-target-capabilities.py --probe target/takt-753/debug/taktc` | 0 | 50/50 CLI-примеров, 14 строк, 8 целей |
| `TAKTC=... TAKT_SIM=... sh scripts/check-book-generated.sh` | 0 | Все 6 снимков совпали |
| `TAKT_SIM=... python3 docs/measurements/takt-751-controls.py --ticks 0 1 2 3 255 --output /tmp/takt-753-controls` | 0 | C/Rust/ST/SV совпали на всех десяти моделях |
| `cargo fmt --all --check`, сообщения, литералы, комментарии, размер, ссылки | 0 | Настройки проверок и baseline сохранены |

Логи в `/tmp/takt-753-*.log`; компактные результаты сохранены
в [каталоге свидетельств](takt-753-evidence/).
Сборки используют собственный `target/takt-753`, `CARGO_BUILD_JOBS=2`
и `MAKEFLAGS=-j2`. Новый код проверен реальными инструментами,
успешных пропусков нет. Контроль 256t для C/Rust намеренно не заявляется:
его точный прежний отказ сохранён в материалах `TAKT-751`/`TAKT-752`.

`make -C book pdf` завершился 0. Самопроверки сообщений, литералов,
комментариев, стиля документов, ссылок и устройства тестов прошли.
[Точные команды Cargo](takt-753-evidence/cargo-final-checks.json)
и [статических проверок](takt-753-evidence/static-final-checks.json)
сохранены с кодами возврата.

Полный стиль документов возвращает 1: ровно прежние 30 D3
исторического исследования. Полные выводы исходного `c8394d88`
и итогового дерева совпали побайтно. Проверка всех изменённых документов
относительно `ff960ee0`, включая HEAD, staged и untracked, дала
0 новых и 0 прежних нарушений в семи затронутых документах.
[Точная выборка](takt-753-evidence/changed-docs-style.json).
Повторение: `python3 docs/measurements/takt-753-check-changed-docs.py --base ff960ee0`.
Проверка устройства тестов возвращает 1 с теми же исходными находками:
`T1 takt-wasm/tests/execution.rs`, `T3 takt-wasm/tests/fixtures`.
[Стиль](takt-753-evidence/known-docs-style.txt) и
[устройство тестов](takt-753-evidence/known-test-targets.txt)
сохранены без изменения baseline. Эти блокировки не исправлялись
и не обходились.

Дифф к опубликованной базе просмотрен: изменены два модуля SV и
его регрессии; неизменность версий и входов отдельно проверена.
`git diff --check ff960ee0` завершился 0. Полные ворота, `make check`,
стенд и выкатка не запускались: они поручены отдельным ролям.

Матрица, README, книга и онлайн-справка обновлены из одного реестра.
Снято только доказанное расхождение внешних часов; прежний ранний `after`
C при начале в 1234 мс, C/Rust на 256t и вложенный пользовательский `End`
явно сохранены как ограничения. Исторические отчёты не переписывались.

## Независимый отрицательный случай вложенного End

[Минимальная модель без таймеров](takt-753-nested-end-reproducer/untimed.takt):

```takt
model Child {
    out pulse: u16;
    var p: u16 := 0;
    start End {
        always { p := p + 1; pulse := p; }
        ref End;
    }
}
start Main = Child;
```

На четырёх пустых тактах неизменённый эталон даёт `[1,2,3,4]`.
`e636499b`, `c8394d88` и текущая реализация дают `[1,1,1,1]`
во всех четырёх сочетаниях SV/SV-MMIO и case/table. Первое различие —
второй такт. Причина: проверка завершения композиции сравнивает
`sub_state_next` с `SUB_END`, совпадающим с пользовательским `End`.
Родитель преждевременно перестаёт вызывать дочернюю модель.
Это доказывает независимость от времени и отсутствие регрессии задачи.

Строгая [команда без таймеров](takt-753-nested-end-reproducer/check-untimed.py)
возвращает 1 при различиях, не превращая отказ в успешное подтверждение:

```sh
TAKTC="$CARGO_TARGET_DIR/debug/taktc" python3 docs/measurements/takt-753-nested-end-reproducer/check-untimed.py
```

[Сценарий](takt-753-nested-end-reproducer/untimed-scenario.json),
[типизированный эталон](takt-753-nested-end-reproducer/untimed-reference.json),
[драйвер](takt-753-nested-end-reproducer/untimed-tb.sv),
[результат до исправления начального таймера](takt-753-nested-end-reproducer/untimed-e636-report.json),
[результат исходной базы этой задачи](takt-753-nested-end-reproducer/untimed-c839-report.json)
и [результат текущего исправления](takt-753-nested-end-reproducer/untimed-current-report.json).

Обе базы извлечены через `git archive` и собраны в собственном каталоге,
клонированном из читаемого кеша. После смены базы изменена только метка
времени исходника во временной копии, чтобы Cargo действительно пересобрал
`e636499b`; лог содержит компиляцию из соответствующего каталога.
Исходный worktree и его кеш не менялись. Для независимого повторения с раздельными каталогами сборки:

```sh
mkdir -p /tmp/takt-753-base-c839 /tmp/takt-753-base-e636
git archive c8394d88 | tar -x -C /tmp/takt-753-base-c839
git archive e636499b | tar -x -C /tmp/takt-753-base-e636
CARGO_TARGET_DIR=/tmp/takt-753-build-c839 cargo build --offline --locked --manifest-path /tmp/takt-753-base-c839/Cargo.toml -p takt-lang --bin taktc
CARGO_TARGET_DIR=/tmp/takt-753-build-e636 cargo build --offline --locked --manifest-path /tmp/takt-753-base-e636/Cargo.toml -p takt-lang --bin taktc
TAKTC=/tmp/takt-753-build-c839/debug/taktc python3 docs/measurements/takt-753-nested-end-reproducer/check-untimed.py
TAKTC=/tmp/takt-753-build-e636/debug/taktc python3 docs/measurements/takt-753-nested-end-reproducer/check-untimed.py
```

Сохранён и расширенный [54-отсчётный случай](takt-753-nested-end-reproducer/check.py)
с длительностями. На обеих старых базах первое различие на индексе 1:
`[0,1]` вместо `[0,0]`. На исправлении начальной метки это различие
устранено, но коллизия завершения остаётся: индекс 4, `[0,0]` вместо `[0,1]`.
[Отчёт e636499b](takt-753-nested-end-reproducer/e636-report.json)
и [отчёт c8394d88](takt-753-nested-end-reproducer/c839-report.json)
содержат полный след и различия всех четырёх форм.

Первый промежуточный `base-report.json` был неверно подписан:
интеграционные тесты обновили общий CLI этого собственного target.
Он заменён двумя отчётами независимо собранных баз. Отрицательные случаи
не включались как пропущенные или ожидаемо успешные Cargo-тесты.
Координатор уведомлён и зарегистрировал отдельный `TAKT-754`; новую задачу в этой сессии не создавали.
