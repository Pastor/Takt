# Четвёртый отказ ворот выпуска палитр

1 декабря 2026. Собственное дерево `/Users/pastor/.codex/worktrees/ba19/Takt`,
ветка `codex/takt-palette-release-4`. Точный кандидат продукта:
`1c8f4b295e78ba3cd93b2ae57df6d6e1faded0e8`. HEAD, origin/v2 и живая remote v2 после
отказа совпали. Журнальный коммит не заменяет SHA продукта.

## Результат

Единственный `PRECHECK_STRICT=1 ./scripts/precheck.sh` завершился кодом 1.
Интервал UTC: 13:35:41.013821–13:35:51.558657; по Москве 16:35:41–16:35:51.
Вызов `scripts/precheck.sh:138`, проверка `check-docs-style.py`:

| Путь | Находка |
| --- | --- |
| docs/CONTEXT.md:1139 | D3, прописное `ДО` |
| docs/PROTOCOL.md:4086 | D3, прописное `ДО` |
| docs/measurements/takt-782-account-comment.md:12 | D3, прописное `ДО` |
| docs/measurements/takt-782-account-comment.md:23 | D3, прописное `ДО` |

Самопроверка стиля перед отказом прошла. Исправлений кандидата и повторного
полного запуска нет. Rust/fmt/clippy/tests, WASM, web, сервер и книга
в этом запуске не достигнуты. Прежние семь ignored не объявляются passed.
`make check` не запускался. Предыдущие три попытки не засчитаны.

## Собственные предусловия

До полных ворот одним окружением выполнены следующие команды:

| Команда | Код и результат |
| --- | --- |
| cargo metadata --offline --locked --format-version 1 | 0, полный вывод |
| python3 scripts/check-syntax-palettes.py | 0, три палитры, 72 цвета/контраста |
| python3 scripts/check-syntax-palettes.py --self-test | 0, девять отрицательных проб |
| python3 scripts/check-gate-inputs.py | 0, 48 проверок, долг 0, пять исключений |
| python3 scripts/check-gate-inputs.py --self-test | 0 |
| python3 scripts/check-plugin-webview.py | 0, 21 файл |
| bash scripts/test-check-plugin-webview.sh | 0, W0–W4 |
| python3 scripts/check-comments.py | 0, 1963 файла |
| bash scripts/test-check-comments.sh | 0, 38 проб |

Точные argv, коды и метки каждой команды находятся в JSON и сыром архиве.
Первым в PATH стоял `/Users/pastor/.local/share/takt-verification-tools/bin`.
Фактически проверены Python3.15.2/fontTools4.69.1/brotli1.2.1 и Brotli CLI,
MatIEC, Verilator, Yosys, Typst, три WASM target. Собственные target:
`/private/tmp/takt-770-release-4/target` для CARGO_TARGET_DIR и
PRECHECK_TARGET_DIR; CARGO_BUILD_JOBS=2, MAKEFLAGS=-j2. Сборки не достигнуты.
JAVA_HOME и GRADLE_USER_HOME заданы по поручению; Gradle не запускался.

Создана только собственная PG18: роль/БД takt770r4, loopback57684,
свой сокет и datadir `/private/tmp/takt-770-release-4/pgdata`.
Начальный sandbox initdb дал shmget Operation not permitted, код1;
та же штатная подготовка с разрешением выполнилась0. Initdb использовал
UTF8/libc/ru_RU.UTF-8, PGCLIENTENCODING=UTF8. SQL763 до ворот проверила
обе кодировки, provider c, обе локали, lower/ILIKE и русский FTS: код0.
Собственная PG остановлена: stop0, status3/no server running.
Чужие БД и стенд не использовались.

## Байтовые доказательства

[Сырой архив](takt-770-release-gates-4.log.gz) сохраняет каждый исходный
файл без преобразования пробелов и остальных байтов. Заголовки разделов
добавлены отдельно; точные offset/размер/SHA каждого тела — в
[JSON](takt-770-release-gates-4.json). Распаковка и каждый срез проверены.

Precheck: 9055 байт, SHA-256
`86cda31cf3287021c92e5d6cf102489bb19fbbbb97709c790fc5e9fdcb6aabc4`.
Весь распакованный архив: 1168390 байт, SHA-256
`5b6fff1c60cf67c8bec19a8f41bf31ab1590b73e81b93010341c23cfa9d2d625`. Gzip: 115410 байт,
SHA-256 `19f5c7ab78ad19f27fd07618745e0f09c787ad26702a9b8c251c5fdddb6996e0`.
Исходные файлы находятся в `/private/tmp/takt-770-release-4`.

Полный binary diff относительно кандидата до отчёта пуст, список путей пуст.
Пустой diff и его SHA сохранены в архиве/JSON; возвращать производные
не потребовалось. Код, проверки, исключения, версии и lock не менялись.
Предыдущие отчёты и `/private/tmp/takt-770-release-3` не изменялись.

## Выпуск и передача

SSH/Docker, backup/restore, публичный GET и immutable54, упаковка нового
носителя, public WASM identity и выкатка не выполнялись после отказа.
Свежих build/bundle/publicsource нет. Кандидат package0.66.0/lang0.19.0,
схема12; фактическая версия стенда этой попыткой не перепроверялась.
Откат и миграция не требовались, данные стенда не менялись.

Сверены ровно12 детей TAKT-771–782: все publish. Deploy/checked/test,
accept/done не выполнялись. Родитель770 остался todo, take/ready не
вызывались; только информационные комментарии. Исследования768/769,
752/754 вне выпуска. Задачи, чаты и агенты не создавались; push/merge нет.
Отправку координатору отклонила автоматическая проверка разрешений;
повторов и обхода нет. Передача результата — через итог роли.

Дополнительная sandbox-сверка remote дала DNS128; разрешённая read-only
сверка git ls-remote затем прошла0 и подтвердила тот же полный SHA.
Это не повтор продуктовых ворот. Для нового выпуска нужно отдельное
исправление документов и новая самостоятельная проверка кандидата.
