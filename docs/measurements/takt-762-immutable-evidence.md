# TAKT-762: ревизия свидетельств матрицы

1 декабря 2026. Ветка `codex/takt-762` создана от опубликованной `v2`
`971f6630701159dcbd8b4f686a7b5cb6d1fbdaba` в worktree `3284/Takt`.
Прочитаны AGENTS, RTK, правила R80/R84 и умение S45 aNaL проекта 22.
Для синхронизации публикаций применён ECC `source-command-update-docs`.

## Причина и изменение

Реестр ссылался на `c8394d88a26a3c474ad4a6ff6c9ad6460689487c`.
Из 50 свидетельств в этой ревизии отсутствовали ровно четыре символа
из `takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs`:

- `clock_profile_tick_timer_matches_sv`;
- `clock_profile_every_enable_entry_matches_sv`;
- `clock_entry_preserves_phase_with_skipped_deadlines`;
- `clock_entry_start_named_end_has_zero_initial_elapsed`.

Все они присутствуют в рабочем дереве, поэтому прежняя проверка их принимала.
Теперь `base` равен полному SHA `971f6630701159dcbd8b4f686a7b5cb6d1fbdaba`.
README и `book/src/14-targets/capabilities.typ` пересозданы штатным `--write`.
Все 50 пар путь/символ найдены через `git show base:path`.
В README, исходнике книги, собранных HTML книги и справки найдены все
26 уникальных immutable URL матрицы. Сетевые HTTP-ответы GitHub не проверялись;
содержимое целей ссылок проверено в локальных объектах опубликованного Git.

## Контракт проверки

`--check-git` требует, чтобы выбранный `--root` был корнем Git-дерева,
а `base` — полным 40-значным SHA доступного объекта commit. Проверка
читает каждый уникальный путь из этого коммита и ищет каждый символ.
Отсутствующие Git, коммит, файл или символ дают отказ. Повреждение Git-входа
останавливает запись публикаций и CLI-пробы. Рабочий файл не подменяет
содержимое коммита. SHA фиксирует ревизию, но сам по себе не доказывает
публикацию коммита в удалённой ветке.

Режим включён в обе ранние проверки матрицы в `scripts/precheck.sh`.
Самопроверка с ним дополнительно создаёт настоящий временный Git-репозиторий
и проверяет семь отказов: новый символ только в рабочем файле, потерянный
путь, недоступный SHA, сокращённый SHA, существующий blob вместо commit,
архив без своего Git и недоступную программу Git. Проверяется и обратное:
свидетельство коммита остаётся доступным после изменения рабочего файла.
Самопроверка не зависит от наличия старого исторического коммита.

Без флага обычный `--root` по-прежнему проверяет архивное дерево без Git.
Нижняя граница TAKT-758 сохранена; девять повреждений входа теперь проходят
восемь режимов: прежние четыре и те же четыре с `--check-git`. Все 72 отказа
дают код 1 до чтения публикаций и запуска CLI.

[Воспроизводимый контроль](takt-762-reproducer.py) копирует необходимые файлы
в отдельное временное Git-дерево с доступными объектами исходного репозитория.
Он подставляет настоящий старый base: во всех четырёх режимах получает
ровно четыре нужных отсутствия, exit 1 и неизменённые публикации.
Для `--probe` указан отсутствующий CLI: отказ Git должен произойти до его
запуска. После удаления временного Git обычные режимы, `--write` и
`--self-test` проходят, а явный `--check-git` отказывает.

## Команды и результаты

Для Python использован `PATH=/Users/pastor/.local/share/takt-verification-tools/bin:$PATH`
(Python 3.15.2). Для Cargo: `CARGO_TARGET_DIR=target/takt-762`,
`CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`. Артефакты и журналы — в своём target.

| Команда | Exit | Результат |
|---|---:|---|
| `cargo build --offline --locked -p takt-lang --bin taktc` | 0 | CLI текущего дерева |
| `python3 scripts/check-target-capabilities.py --check-git --write` | 0 | Штатная генерация обеих публикаций |
| `python3 scripts/check-target-capabilities.py --self-test --check-git` | 0 | 72 отказа границы, семь Git-отказов, прежние самопроверки |
| `python3 scripts/check-target-capabilities.py --check-git` | 0 | 14 строк, восемь целей, 50/50 свидетельств |
| `python3 scripts/check-target-capabilities.py --check-git --probe target/takt-762/debug/taktc` | 0 | 50/50 настоящих CLI-проб |
| `python3 docs/measurements/takt-762-reproducer.py` | 0 | Старый base: четыре режима с exit 1; архив: три с exit 0, Git-режим с exit 1 |
| `python3 scripts/check-links.py --self-test` | 0 | Самопроверка ссылок |
| `python3 scripts/check-links.py` | 0 | Относительные ссылки целы |
| `python3 scripts/check-docs-style.py` | 0 | Стиль без нарушений |
| `python3 scripts/check-book-glyphs.py --self-test` | 0 | Самопроверка шрифта |
| `python3 scripts/check-book-glyphs.py` | 0 | 71 файл и титульные поля, пропусков нет |
| `python3 scripts/check-book-code-langs.py --self-test` | 0 | Четыре класса повреждений обнаружены |
| `python3 scripts/check-book-code-langs.py` | 0 | Подсветка всех десяти языков объявлена |
| `python3 scripts/check-comments.py` | 0 | Комментарии без нарушений |
| `typst compile --root book book/src/main.typ target/takt-762/book.pdf` | 0 | PDF книги |
| `typst compile --features html --format html --root book book/src/main.typ target/takt-762/book.html` | 0 | HTML книги; предупреждения о печатных элементах |
| `python3 scripts/build-web-help.py target/takt-762/book.html target/takt-762/help.html` | 0 | Справка, 431 заголовок |
| `bash -n scripts/precheck.sh` | 0 | Синтаксис |
| `git diff --check` | 0 | Пробельных ошибок нет |

Вспомогательный контроль URL строил множество адресов из всех evidence
реестра и проверял наличие каждого адреса в четырёх публикациях; exit 0,
по 26 адресов в каждой. Генерация сверяет точное содержимое публикаций.

Продуктовый код, регрессии TAKT-751/753 и их ожидания, исторические отчёты,
содержание гарантий и набор строк матрицы не менялись. Полные ворота,
`make check`, стенд и выкатка не запускались. Слияния и отправки нет.
Полный precheck точного нового кандидата остаётся отдельной сессии выкатчика.
