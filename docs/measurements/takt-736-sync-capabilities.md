# Синхронизация матрицы возможностей целей

30 ноября 2026. Исполнитель `gpt-6.2`, дело `TAKT-736`, aNaL 2012.
Рабочее дерево `/Users/pastor/.codex/worktrees/82f2/Takt`,
ветка `codex/takt-736-sync`, база `ec85d28876b304f5e55d5b9241d45a410a43aaa0`.
Прочитаны постановка со всеми комментариями, AGENTS, RTK, R80/R84 и S45.
Использован ECC source-command-update-docs. Исходники Rust не менялись.

## Результат

В реестре `docs/target-capabilities.json` теперь 14 строк и восемь целей.
База указывает на проверенный снимок с исправлениями вложенных таймеров
и проверкой физических выходов. README и включаемая в книгу таблица
пересозданы `python3 scripts/check-target-capabilities.py --write`.
Онлайн-справка получает ту же таблицу при штатной сборке из книги.

С прежней строки вложенных after/every сняты только подтверждённые
ограничения ST и SV. Повторены настоящие исполнения: ST через MatIEC/cc,
SV через Verilator с синтезом Yosys, контрольные C/Rust и эталон.

| Проверка | Наблюдаемая граница |
|---|---|
| C/Rust/ST after, 20 тактов от 0 мс | `h=2` на 7-м, `o=3` на 8-м |
| C/Rust/ST every, 20 тактов от 0 мс | `t=1/2/3/4` на 4/6/8/10, `o=3` на 11-м |
| ST case/table | Повторный вход, самопереход, сохранение фазы при пропуске сроков, начало часов 1234 мс |
| SV, 32 отсчёта | after/every, порты и состояния, повторный вход, case/table, reset и enable |

Начало часов 1234 мс не объявлено проверенным для C: отдельное раннее
срабатывание описано в [исходном отчёте ST](takt-734-st-time-implementation.md).
Парные адресные цели наследуют общий генератор языка; физическая шина
и аппаратный HAL здесь не исполнялись. Общее подмножество ограничено
профилями, входами, порядком и настройками защит; успешная генерация
и наличие тестового символа не доказывают произвольные сочетания.

Отдельная строка сохраняет дефект корневого `clock 1kHz` с `after 2t`
в SV/SV-MMIO. Обе цели дают `0,0,1,1` против эталонных `0,0,0,1`.
Первое различие — третий такт, 2 мс. Флаг `--tick-hz=1000` обязателен;
без него штатный отказ `SE-069`, с ним ошибки генерации нет.

Добавлена строка `SE-139`: доказанное пересечение физических выходов
отвергается адресной целью; семантическая проверка validate без цели
выдаёт предупреждение. Это API проверки/редактор, отдельной CLI-команды
`taktc validate` нет. C HAL сравнивает байты/биты, SV MMIO — срезы номера
регистра, ST AT — поля одного номера и области. В реестре есть положительные
и отрицательные пробы для всех трёх целей, включая разные результаты одной
карты `u32 at 0x100` / `u8 at 0x103`. Сохранены оговорки о внешней карте,
порядке байтов, неизвестных адресах, анонимных ячейках и атомарности.

## Воспроизведение известного дефекта

[Модель](takt-736-sync-reproducer/scenario.takt),
[сценарий](takt-736-sync-reproducer/scenario.json),
[драйвер](takt-736-sync-reproducer/tb.sv) и
[скрипт](takt-736-sync-reproducer/reproduce.sh) взяты через `git show`
из `codex/takt-744-review`, снимок `e9eeb351330c482329393117ac160a56f460fe4f`.
Чужое дерево не использовалось. Скрипт дополнен выбором `TARGET=sv-mmio`;
новая [проверка](takt-736-sync-reproducer/check.py) исполняет обе цели и
эталон, требует точные четыре значения и первое расхождение на такте 3.
Её код 0 означает подтверждение известного дефекта, а не эквивалентность.

```sh
python3 docs/measurements/takt-736-sync-reproducer/check.py
```

Reset на первом фронте, затем четыре рабочих фронта, `en=1`, период
модели 1 мс; выборка с задержкой 1 после рабочего фронта. Трасса SV:
Waiting/dwell=1/result=0, Done/2/0, Done/1/1, Done/2/1.
Эталон: Waiting/0, Waiting/0, Done/0, Done/1.

Самостоятельный прогон также выполнен командой:

```sh
TAKTC="$PWD/target/precheck/debug/taktc" bash docs/measurements/takt-736-sync-reproducer/reproduce.sh /private/tmp/takt736-sync-proof/sv
```

Код 0. SHA-256 полученного `scenario.sv`:
`aa8dbd358183bc25fd5a104fbf328d899af564d5bc1b2da9ca4de3712ad3a105`.
Он совпал с контрольным RTL до исправления вложенных таймеров, указанным
в отчёте проверки сценариев. Исправление этого дефекта в задачу не входит.

## Регрессия документации и проверки

Прежняя публикация воспроизводимо обнаруживается новым реестром:

```sh
mkdir -p /private/tmp/takt736-sync-proof/baseline
git archive ec85d288 | tar -x -C /private/tmp/takt736-sync-proof/baseline
python3 scripts/check-target-capabilities.py --root /private/tmp/takt736-sync-proof/baseline
```

Архивирование — код 0, проверка — код 1: отстали только README и таблица
книги. На текущем дереве та же проверка без `--root` — код 0.
Самопроверка ловит потерю цели, кода, свидетельства, таблицы и безусловное
обещание. Логика ворот, baseline и эталон не ослаблялись.

Для всех cargo-команд ниже заданы `CARGO_TARGET_DIR=target/precheck`,
`CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`. Полный precheck не запускался;
выбраны соответствующие части `scripts/precheck.sh`.

| Точная команда | Код | Результат |
|---|---:|---|
| `cargo build --offline --locked -p takt-lang --bin taktc -p takt-sim --bin takt-sim` | 0 | Свежие бинарники собственного дерева |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_time_implementation -- --nocapture --test-threads=2` | 0 | 10/10 |
| `cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_sv_time_tests::implementation -- --nocapture --test-threads=2` | 0 | 3/3 |
| `cargo test --offline --locked --all-features -p takt-lang --test targets physical_overlap -- --test-threads=2` | 0 | 20/20, включая validate и предупреждение о порядке байтов |
| `python3 scripts/check-target-capabilities.py --write` | 0 | Штатная генерация |
| `python3 scripts/check-target-capabilities.py --self-test` | 0 | Повреждения обнаружены |
| `python3 scripts/check-target-capabilities.py --probe target/precheck/debug/taktc` | 0 | 50/50 CLI-проб |
| `python3 docs/measurements/takt-736-sync-reproducer/check.py` | 0 | Дефект SV и SV-MMIO подтверждён |
| `python3 scripts/check-links.py --self-test` и `python3 scripts/check-links.py` | 0 | Ссылки |
| `python3 scripts/check-book-glyphs.py --self-test` и `python3 scripts/check-book-glyphs.py` | 0 | Шрифт |
| `python3 scripts/check-book-code-langs.py --self-test` и `python3 scripts/check-book-code-langs.py` | 0 | Подсветка |
| `python3 scripts/check-book-chapter-examples.py` | 0 | 164 блока, 129 разобрано, 7 обещаний, долг 0 |
| `python3 scripts/check-book-flags.py` | 0 | 28 ключей, 27 описано, прежний долг 1 |
| `python3 scripts/check-book-traces.py` | 0 | 13/13 трасс |
| `python3 scripts/check-comments.py` | 0 | Комментарии |
| `make -C book pdf` | 0 | Книга собрана без регенерации графов |
| `typst compile --features html --format html --root book book/src/main.typ /private/tmp/takt736-sync-proof/html/book.html` | 0 | HTML; предупреждения о печатных элементах |
| `python3 scripts/build-web-help.py /private/tmp/takt736-sync-proof/html/book.html /private/tmp/takt736-sync-proof/html/help.html` | 0 | Справка с матрицей |
| `bash -n docs/measurements/takt-736-sync-reproducer/reproduce.sh` | 0 | Синтаксис |
| `git diff --check` | 0 | Дифф |

Первый прогон новых CLI-проб дал 47/49: в двух новых примерах не был
указан требуемый `--tick-hz=1000`. Примеры исправлены, добавлена отдельная
отрицательная проба `SE-069`; итог 50/50. Пробный вызов `taktc validate`
дал код 1 как неизвестная команда; предупреждение проверено существующим
тестом API, название CLI в документации не выдумывается.

Полная проверка `python3 scripts/check-docs-style.py` — код 1, только
30 прежних D3 в неизменённых материалах критического анализа. Отдельно
проверены все изменённые документы тем же анализатором — код 0.
Вывод полного анализатора побайтно совпал с архивом базы:
`diff -u /private/tmp/takt736-sync-proof/style-baseline.log /private/tmp/takt736-sync-proof/style-current.log`
— код 0. Для базы использован `DS_ROOT=/private/tmp/takt736-sync-proof/baseline`.
Исключения и исторический отчёт не правились.

Проверка стиля только изменённых файлов выполнена с кодом 0:

```python
import importlib.util, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path('scripts').resolve()))
spec = importlib.util.spec_from_file_location('style', 'scripts/check-docs-style.py')
style = importlib.util.module_from_spec(spec)
spec.loader.exec_module(style)
paths = subprocess.check_output(['git', 'diff', '--name-only'], text=True).splitlines()
paths += subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard'], text=True).splitlines()
errors = [error for name in paths if Path(name).suffix in style.SUFFIXES
          for error in style.check(Path(name), name)]
assert not errors, errors
```

`git diff --exit-code ec85d288 -- takt-lang takt-sim docs/reports docs/research_notes`
— код 0: исходники языка и симулятора и историческое исследование не изменились.

Проверка docflags по диффу: README и таблица главы целей обновлены;
главе о сохранении поведения исправлена устаревшая оговорка; справка
порождается из книги. Нового CLI-флага или поведения нет, проверка
полноты флагов книги проходит. CHANGES не требуется: это уточнение
гарантий уже опубликованных исправлений. PROTOCOL и CONTEXT обновлены.

## Передача

Проверять README → матрица и книга/справка → «Цели генерации» →
«Матрица возможностей и гарантий»: строки вложенного времени, корневого
времени и физических пересечений. Ветка готова к независимому ревью.
Семантика, генераторы, эталон и исследовательский отчёт не менялись.
Слияния, push, выкатки, стендовых действий и `make check` не было.
