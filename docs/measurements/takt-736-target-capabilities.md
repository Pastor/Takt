# Матрица возможностей и гарантий целей

Дата: 30 ноября 2026. Дело: `TAKT-736`, aNaL `2012`.
Исполнитель: `gpt-6.2`.
Рабочее дерево: `/Users/pastor/.codex/worktrees/d646/Takt`.
Ветка: `codex/takt-736`, исходная база: `bb1b5295d37862119a29aeb06b6977d6adecc113`.

## Результат

[Реестр](../target-capabilities.json) содержит 12 строк и восемь столбцов:
семь целей генерации и симулятор. Для каждой строки записаны поддержка,
диагностики, границы гарантий, существующие свидетельства и минимум два
воспроизводимых CLI-примера. Всего 38 примеров. Поддержка генерации отделена
от потактового совпадения и проверки свойства в готовой программе.

Из реестра строятся таблицы README и главы «Цели генерации»; последняя входит
также в онлайн-справку. Введение, обзор и раздел сохранения поведения
ограничивают эквивалентность проверенным общим подмножеством при одинаковых
входах, порядке исполнения, профиле времени и настройках защит.

Исправлено устаревшее описание наблюдения состояния соседа: текущая штатная
фикстура принимается всеми семью целями, включая Rust/ST. Отдельно подтверждены
потактовая сверка Rust и перевод ST существующими тестами. Исследовательский
отчёт с прежней формулировкой не менялся. Уточнено, что безадресный порт
`sv-mmio` остаётся выводом модуля; адреса обязательны для `c-hal`/`st-at`.
ST `extern fn` выдаёт заглушку и предупреждение `ST-009`, а не полный отказ.
В матрице различаются жёсткий и мягкий режимы инвариантов симулятора.

Проверка не копирует обходы генераторов: сверяет имена целей с `Target::name`,
коды с реестром диагностик, пути и символы свидетельств, полноту строк и
производные публикации. Динамические пробы вызывают штатный `taktc`.
Обе стадии включены в `scripts/precheck.sh`; пробы стоят после сборки.
Наличие свидетельства не доказывает его успешное исполнение — результаты
реально запущенных наборов перечислены ниже. Генераторы, семантика и эталон
не изменены.

## Регрессия документации

Команды из корня дерева:

```sh
mkdir -p /tmp/takt736-base
git archive bb1b5295 | tar -x -C /tmp/takt736-base
python3 scripts/check-target-capabilities.py --root /tmp/takt736-base
python3 scripts/check-target-capabilities.py --self-test
python3 scripts/check-target-capabilities.py
python3 scripts/check-target-capabilities.py --probe target/precheck/debug/taktc
```

Первая проверка на исходной базе: exit **1**, обнаружены отсутствие матрицы
в README/книге, отсутствие подключения в онлайн-справку и безусловные обещания
эквивалентности. Остальные: exit **0**, самопроверка ловит потерю цели,
диагностики, свидетельства, публикации и возвращение прежнего обещания;
матрица согласована, CLI-примеры **38/38**. `--root` проверяет указанное дерево
по реестру текущего исполнителя, поэтому работает и до появления реестра в базе.

## Повторная проба таймеров

Сохранённая проба исходного исследования выполнена с теми же моделями,
генераторами и обвязками; перенесён только каталог результатов. Так чужие
исследовательские материалы остаются неизменными. Воспроизведение:

```sh
python3 - <<'PY'
from pathlib import Path
import subprocess
root = Path.cwd()
source = root / 'docs/research_notes/Критический анализ языка ТАКТ/language-probe/probe.py'
out = Path('/tmp/takt736-timers')
out.mkdir(exist_ok=True)
code = source.read_text()
code = code.replace('base=Path(__file__).resolve().parent', f'base=Path({str(out)!r})')
code = code.replace('repo=base.parents[3]', f'repo=Path({str(root)!r})')
(out / 'run.py').write_text(code)
with (out / 'result.log').open('w') as log:
    result = subprocess.run(['python3', str(out / 'run.py')], stdout=log, stderr=subprocess.STDOUT)
raise SystemExit(result.returncode)
PY
```

Проба: exit **0**; генерация, MatIEC, C-компилятор, Verilator и исполнение
успешны. Это код завершения эксперимента, а не проверка совпадения трасс.
Сравнение первых 12 тактов с ожиданиями существующего набора
`conformance_time_implementation_tests`:

| Модель / цель | Первый различающийся такт | Эталон, два порта | Получено | Различающихся тактов из 12 |
|---|---:|---|---|---:|
| after / ST | 8 | 2, 3 | 2, 1 | 5 |
| after / SV | 1 | 0, 1 | 1, 1 | 3 |
| every / ST | 6 | 2, 1 | 1, 1 | 7 |
| every / SV | 3 | 0, 1 | 1, 1 | 5 |

Полные трассы — `/tmp/takt736-timers/<модель>/<цель>/trace.txt`.
Время подаётся как 0…19 мс; аппаратное оборудование не проверялось.
Матрица сохраняет пометку дефекта для ST/ST-AT/SV/SV-MMIO до независимой
проверки интеграции исправлений. Парные цели наследуют поведение общего
генератора; отдельный аппаратный шинный эксперимент здесь не выполнялся.

## Проверки по затронутым частям precheck

Все команды выполнялись локально, без стенда и без `make check`.

| Точная команда | Exit | Результат |
|---|---:|---|
| `cargo build --offline --locked -p takt-lang --bin taktc` | 0 | свежий компилятор базы |
| `cargo build --offline --locked --all-features -p takt-sim --bin takt-sim` | 0 | симулятор для проверки трасс книги |
| `cargo test --offline --locked --all-features -p takt-lang --test targets guard_targets_tests -- --nocapture` | 0 | 6 тестов |
| `cargo test --offline --locked --all-features -p takt-lang --test targets target_blocks_tests -- --nocapture` | 0 | 6 тестов |
| `cargo test --offline --locked --all-features -p takt-lang --test targets duration_targets_tests -- --nocapture` | 0 | 5 тестов |
| `cargo test --offline --locked --all-features -p takt-lang --test targets sv_apb_adapter_tests -- --nocapture` | 0 | 7 тестов |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance time_implementation -- --nocapture` | 0 | 4 теста C/Rust |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance state_observe -- --nocapture` | 0 | 2 теста Rust/ST |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance bounds_guard -- --nocapture` | 0 | 7 тестов |
| `cargo test --offline --locked --all-features -p takt-sim --test sim extern_stub_tests -- --nocapture` | 0 | 5 тестов |
| `python3 scripts/check-links.py` | 0 | относительные ссылки |
| `python3 scripts/check-book-glyphs.py` | 0 | символы книги |
| `python3 scripts/check-book-code-langs.py` | 0 | подсветка блоков |
| `python3 scripts/check-book-chapter-examples.py` | 0 | 164 блока, 129 разобрано, долг 0 |
| `python3 scripts/check-book-flags.py` | 0 | 28 ключей CLI, 27 описано, прежний долг 1 |
| `python3 scripts/check-book-traces.py` | 0 | 13/13 трасс |
| `make -C book pdf` | 0 | книга собирается |
| `typst compile --features html --format html --root book book/src/main.typ /tmp/takt736-html/book.html` | 0 | HTML книги; предупреждения об элементах печатной вёрстки |
| `python3 scripts/build-web-help.py /tmp/takt736-html/book.html /tmp/takt736-html/help.html` | 0 | справка с таблицей и якорями |
| `bash -n scripts/precheck.sh` | 0 | синтаксис оболочки |
| `git diff --check` | 0 | пробелы и окончания строк |

`python3 scripts/check-docs-style.py`: exit **1**, 30 прежних замечаний D3
о слове `ТАКТ` только в `docs/reports/Критический анализ языка ТАКТ.md` и
`docs/research_notes/Критический анализ языка ТАКТ/{comparators,language,ui}.md`.
На архиве исходной базы тот же вывод; новых замечаний нет. Исключения и
порог проверок не менялись. Полный `scripts/precheck.sh` не запускался:
выполнены перечисленные применимые части, общий стиль базы остаётся красным.
Первый запуск `check-book-traces.py` до сборки `takt-sim` дал exit 1
из-за отсутствующего бинарника; после сборки повторно прошли 13/13 трасс.

## Передача координатору

Проверить книгу → «Цели генерации» → «Матрица возможностей и гарантий»,
тот же раздел онлайн-справки и раздел 8 README. После интеграции изменений
таймеров заново выполнить временную пробу и conformance, затем согласовать
строку `time`, базу реестра и перегенерировать таблицы через
`python3 scripts/check-target-capabilities.py --write`. Одна успешная генерация
не основание менять «дефект» на «сверено». Проверка наличия свидетельств
также не обнаруживает произвольное изменение семантики генератора.

Ветка локальная; слияния, push, выкатки и изменения других worktree не было.
