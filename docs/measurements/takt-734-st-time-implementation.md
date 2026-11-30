# TAKT-734: время вложенной реализации в ST

Дата: 2026-11-30. Исполнитель: Codex, модель gpt-6.2.
Worktree: `/Users/pastor/.codex/worktrees/08a9/Takt`.
Ветка: `codex/takt-734`; база `bb1b5295d37862119a29aeb06b6977d6adecc113` (`v2`).
Язык остаётся `0.19.0`. Изменения локальные, без слияния, push и выкатки.

## Результат и причина

У завершённой композиции переход по `next` записывал номер состояния,
пропуская его `enter`. Поэтому Heater уже выдавал `h=2`, но Host не
писал `o=3`. Вызван общий печатник перехода: `exit`, `enter`, смена состояния.

У `every` использовался самосбрасывающийся TON с отдельным сканом сброса.
Замена только на немедленный перезапуск устранила задержку при равномерных
сканах, но сохраняла ошибку при пропуске срока. Итоговая форма использует
непрерывный `TON.ET` и аккумулятор IEC `TIME`. Каждый скан поглощает один
период, сохраняя фазу и долг, как эталон и контрольные C/Rust.
Горизонт TON — `9223372036854ms`, то есть целые миллисекунды диапазона i64
наносекунд семантического слоя. Проверка не моделирует работу на этом пределе.

Таймеры теперь сбрасываются при фактической смене состояния, взводятся
в скане входа, сохраняются на самопереходе. Единая обработка стоит после
диспетчера и применяется к `CASE` и таблице переходов. Профиль тактов
сохраняет прежний счётчик. Эталон и генераторы C/Rust/SV не менялись.

## Воспроизводимая регрессия

Постановка взята из MCP aNaL, дело 2010, с комментариями. Новых дел нет.
Проверены R80/S45, применён ECC tdd-workflow.

Команда первой регрессии:

```sh
cargo test --offline --locked -p takt-sim --test conformance conformance_time_implementation -- --nocapture
```

Код 101: четыре контроля C/Rust проходят, две новые проверки ST падают.
Старый `after`: `h=2` на 7-м такте, `o=1` до 20-го.
Старый `every`: срабатывания на 4/8/12/16, `o=1` до 20-го.
Регрессия сохранена коммитом `c992c5b`; минимальное исправление с шестью
зелёными тестами — `e703f57`.

Дополнительный RED, команда с `CARGO_BUILD_JOBS=2` и тем же фильтром:
два новых теста падают, остальные шесть проходят. Контроли C/Rust внутри
новых сценариев проходят до сравнения ST. Коммит RED — `2ad9f4e`,
GREEN восьми тестов — `71af251`.
Проверяется настоящая программа: генерация ST, MatIEC `iec2c`, `cc`,
исполнение драйвера, точная сверка трассы. Отсутствие MatIEC/cc в новом
модуле является ошибкой, а не пропуском.

## Возврат прежнего поведения

На итоговой реализации по очереди временно возвращены две старые формы:

- запись состояния вместо общего перехода по `next`: обе исходные проверки
  падают, код 101 (0 прошли, 2 упали);
- `TON(IN := NOT TON.Q, PT := period)` и проверка `.Q` для every:
  after проходит, every падает, код 101 (1 прошла, 1 упала).

Команда каждой мутации:

```sh
CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 cargo test --offline --locked --all-features -p takt-sim --test conformance in_state_implementation_matches_generated_st -- --nocapture --test-threads=2
```

Обе программы успешно сгенерированы, оттранслированы MatIEC и исполнены;
отказ вызван сравнением портов. Изменения мутаций восстановлены, после чего
итоговая группа снова дала 10/10. RED-коммит `c992c5b` также позволяет
воспроизвести исходный дефект на неизменённом генераторе базы.

## Потактовая трасса исходных примеров

После каждого скана результат ST совпал с эталоном; CASE и table одинаковы.
C/Rust также совпали с эталоном на 20 тактах. Порты неактивного экземпляра
держат последнее значение. Состояния сравниваются у Host и его активной
реализации. Синтетические IEC INIT/END проецируются на начальное/терминальное
имя эталона; пользовательские состояния сравниваются без преобразования.

| Такт | Время, мс | after h | after o | after состояния | every t | every o | every состояния |
|---|---|---|---|---|---|---|---|
| 1 | 0 | 0 | 1 | Work/W | 0 | 1 | Work/W |
| 2 | 1 | 1 | 1 | Work/W | 0 | 1 | Work/W |
| 3 | 2 | 1 | 1 | Work/W | 0 | 1 | Work/W |
| 4 | 3 | 1 | 1 | Work/W | 1 | 1 | Work/W |
| 5 | 4 | 1 | 1 | Work/W | 1 | 1 | Work/W |
| 6 | 5 | 1 | 1 | Work/W | 2 | 1 | Work/W |
| 7 | 6 | 2 | 1 | Work/D | 2 | 1 | Work/W |
| 8 | 7 | 2 | 3 | Done | 3 | 1 | Work/W |
| 9 | 8 | 2 | 3 | Done | 3 | 1 | Work/W |
| 10 | 9 | 2 | 3 | Done | 4 | 1 | Work/Stop |
| 11 | 10 | 2 | 3 | Done | 4 | 3 | Done |
| 12 | 11 | 2 | 3 | Done | 4 | 3 | Done |
| 13 | 12 | 2 | 3 | Done | 4 | 3 | Done |
| 14 | 13 | 2 | 3 | Done | 4 | 3 | Done |
| 15 | 14 | 2 | 3 | Done | 4 | 3 | Done |
| 16 | 15 | 2 | 3 | Done | 4 | 3 | Done |
| 17 | 16 | 2 | 3 | Done | 4 | 3 | Done |
| 18 | 17 | 2 | 3 | Done | 4 | 3 | Done |
| 19 | 18 | 2 | 3 | Done | 4 | 3 | Done |
| 20 | 19 | 2 | 3 | Done | 4 | 3 | Done |

## Границы дополнительных сценариев

| Сценарий | Что проверяет | Контроль |
|---|---|---|
| `time_implementation_reentry.takt` | Самопереход W сохраняет after/every; W → Pause → W сбрасывает оба отсчёта; выход через Stop и next | C/Rust/ST, 20 тактов |
| `time_implementation_resume.takt` | Work → Done → Work повторно использует завершённый Heater; `enter` Done выполняется при каждом next | C/Rust/ST, 20 тактов |
| every, время 0,1,2,6,7,8,… | Пропуск сроков сохраняет фазу: t=1/2/3/4 на тактах 4/5/6/7, o=3 на 8 | C/Rust/ST |
| Начало часов 1234 мс | Вложенные after/every зависят от времени входа, а не абсолютного нуля | Эталон/ST CASE и table |

В цикле повторного входа `h` растёт на тактах 4/6/11/13, `o=3` на 16-м.
При повторном входе в завершённую реализацию `h=2` сохраняется,
`o=2/3/4` на тактах 8/10/12.

## Проверки

Инструменты: MatIEC 0.1 (`iec2c -v`, код 0), Apple Clang 21.0.0
(`cc --version`, код 0), rustc 1.97.1 (`rustc --version`, код 0).
Всего итоговыми тестовыми фильтрами проверено 175 тестов без пропусков.
Новые фикстуры сначала потребовали форматирования (`taktc fmt --check`,
код 1); после `taktc fmt` повторная проверка и исполнение прошли с кодом 0.

Ниже итоговые команды и коды завершения. Параллелизм сборки и внешнего
make ограничен двумя потоками: `CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2`.

| Команда | Код | Результат |
|---|---|---|
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_time_implementation -- --nocapture --test-threads=2` | 0 | 10/10, без пропусков |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_st_ -- --test-threads=2` | 0 | 23/23, без пропусков |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_fsm_table_st_tests -- --test-threads=2` | 0 | 2/2, без пропусков |
| `cargo test --offline --locked --all-features -p takt-lang --lib generator::st -- --test-threads=2` | 0 | 108/108, без пропусков |
| `cargo test --offline --locked --all-features -p takt-lang --test targets st_tests -- --test-threads=2` | 0 | 32/2, без пропусков |
| `cargo build --offline --locked --all-features -p takt-lang --bin taktc` | 0 |  |
| `sh scripts/check-book-generated.sh` | 0 | 6 снимков совпали |
| `target/precheck/debug/taktc fmt --check takt-sim/tests/data/eval/time_implementation_reentry.takt takt-sim/tests/data/eval/time_implementation_resume.takt` | 0 | после канонического форматирования обеих новых фикстур |
| `cargo clippy --offline --locked --all-targets --all-features -p takt-lang -p takt-sim -- -D warnings` | 0 | повторный отдельный прогон |
| `make -C book pdf` | 0 | книга собрана |
| `cargo fmt --all --check` | 0 |  |
| `python3 scripts/check-links.py --self-test` | 0 |  |
| `python3 scripts/check-links.py` | 0 |  |
| `python3 scripts/check-comments.py` | 0 |  |
| `python3 scripts/check-docs-style.py` | 1 | 30 прежних D3; новые документы без замечаний |
| `python3 scripts/check-test-targets.py --self-test` | 0 |  |
| `python3 scripts/check-test-targets.py` | 0 |  |
| `python3 scripts/check-fixture-guards.py --self-test` | 0 |  |
| `python3 scripts/check-fixture-guards.py` | 0 |  |
| `sh scripts/check-module-size.sh` | 0 |  |
| `sh scripts/check-exhaustive-nodes.sh` | 0 |  |
| `python3 scripts/check-book-glyphs.py --self-test` | 0 |  |
| `python3 scripts/check-book-glyphs.py` | 0 |  |
| `git diff --check` | 0 |  |
| `CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 PRECHECK_STRICT=1 ./scripts/precheck.sh` | 1 | остановлен на прежних D3 до cargo; полный прогон не заявляется |

Отдельно выполнен ST-арбитр из precheck: для всех 12 файлов
`examples/*.takt` запущены `taktc compile <source> <example-flags> -t st
-o <temp>` и `iec2c -I ~/.local/share/matiec/lib <temp>/<name>.st`.
Все 12 генераций и 12 трансляций завершились кодом 0. Флаги взяты
из `sh scripts/example-flags.sh <source> <repo>`, выходы изолированы в `/private/tmp`.

Полный строгий `precheck.sh` остановился с кодом 1 на стиле документов:
30 D3 в неизменённых материалах критического анализа. Скрипты, baseline
и эти файлы не отличаются от базы; это проверено `git diff --exit-code
bb1b5295 -- ...` с кодом 0. Изменённые документы не дали замечаний в полном прогоне того
же анализатора. Ворота и baseline не менялись.

Первый Clippy был прерван самоочисткой `precheck.sh` общего каталога
`target/precheck`: код 101, отсутствовал временный каталог rustc.
Этот запуск не считается проверкой кода; итоговый Clippy повторён отдельно.
Другие промежуточные ошибки настройки новых тестов устранены до итогового
прогона: инициализация non-exhaustive GenerateOptions, чтение out-порта
в новой фикстуре и ненормализованные tv_nsec в драйвере ненулевых часов.

Покрытие строк не измерялось: `cargo-llvm-cov` не установлен. Процент
покрытия не заявляется. Основные и дополнительные ветви времени покрыты
исполняемыми трассами и возвратом дефекта.

## Ограничения и проверка после объединения

В дополнительном профиле ненулевого начала часов найдено отдельное
расхождение C: при старте в 1234 мс `h=2` уже на такте 2 вместо 7.
Это воспроизводилось и при `now_ms=1234` перед init. Для повторения
заменить `check` на `check_all` в тесте `clock_origin_does_not_change_nested_time`
и запустить time_implementation группу: сравнение C завершится кодом 101.
Генератор C не изменён. Обязательные исходные трассы от нуля, скачок времени и повторный
вход C/Rust зелёные; непроверенные профили не объявляются исправленными.

В книге добавлено предупреждение о старой генерации ST до исправления.
Проверена локальная версия; опубликованный компилятор и стенд здесь
не менялись и не проверялись. `make check`, SSH, docker exec, psql,
ручные миграции не выполнялись.

Общие с другими исполнителями файлы: `takt-sim/tests/conformance/main.rs`,
`conformance_time_implementation_tests.rs` в том же каталоге, `CHANGES.md`,
`docs/CONTEXT.md`, `docs/PROTOCOL.md`; возможна общая глава
`book/src/12-time/index.typ`. Новые ST-проверки вынесены в отдельный
`conformance_time_implementation_st_tests.rs`. Генератор SV не затронут.

Минимум на объединённой ветке: fmt, Clippy для takt-lang/takt-sim,
новая time_implementation группа, группа conformance_st, штатные ST table
тесты, новые проверки TAKT-735 для SV, документационные проверки и
`make -C book pdf`. Полный строгий precheck повторяет координатор после
объединения с отдельным каталогом, без конкурирующих сборок.
