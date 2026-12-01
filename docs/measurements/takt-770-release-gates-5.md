# Пятые строгие ворота выпуска палитр

1 декабря 2026. Собственное дерево `/Users/pastor/.codex/worktrees/599d/Takt`,
Итоговая ветка `codex/takt-palette-release-5`. Во время ворот HEAD был
отсоединён: начальное создание ветки не выполнилось из-за sandbox-доступа
к git metadata. Это обнаружено при финальной проверке; журнальный коммит
закреплён на указанной собственной ветке. Точный продуктовый кандидат:
`43a315479678cf51be77f0e54b1502ecb8c4a9d0`.
HEAD, локальная origin/v2 и живая удалённая v2 совпали до запуска;
после отказа удалённая v2 снова совпала. Журнальный коммит отличается
от продуктового SHA. Предыдущие четыре отчёта сохранены.

## Результат и место остановки

Единственный `PRECHECK_STRICT=1 ./scripts/precheck.sh` завершился кодом
**101**, 13:43:10–13:46:00 UTC, по Москве 16:43:10–16:46:00.
Точные метки: 13:43:10.457829–13:46:00.760013 UTC, 170.302184 секунды.
Вызов `cargo test --all-features` находится в `scripts/precheck.sh:416`.

Упал `type_highlighting_tests::unparseable_file_falls_back_to_name_table`,
`takt-lang/tests/lsp/type_highlighting_tests.rs:205`.
На неразбираемом входе `BROKEN` встроенное имя `u8` получило `variable`,
ожидалось `type`. Диагностика assertion сохранена в исходном журнале.
Причина расхождения между реализацией и контрактом теста здесь не исправлялась.

| Достигнутый набор Rust | Passed | Failed | Ignored | Секунд |
| --- | --- | --- | --- | --- |
| takt-lang lib | 1295 | 0 | 0 | 0.57 |
| takt-lsp unit | 0 | 0 | 0 | 0.00 |
| taktc unit | 22 | 0 | 0 | 0.00 |
| lsp integration | 180 | 1 | 0 | 18.51 |

Итого только в достигнутых четырёх наборах: 1497 passed, 1 failed,
0 ignored. Полный Rust-набор не завершён. Старые семь ignored не засчитаны.
Clippy с `--all-targets --all-features -- -D warnings` прошёл в составе
этого запуска; следующие проверки дошли до Rust-тестов.
WASM identity, web, сервер с БД, примеры целей и финальная книга
не достигнуты. Повторов полного прогона, отдельных продуктовых тестов
и самопочинки не было. `make check` отдельно не запускался.

## Подготовка и собственные проверки

Прочитаны AGENTS/RTK, rules/skills agent проекта22, полные R80/R84/S45,
родитель2046, owning-отчёты751/767/763/761/776 и скрипты
stand/hook/dump/restore/compress. Новых задач, чатов и агентов нет.

В окружении самого запуска PATH начинается с
`/Users/pastor/.local/share/takt-verification-tools/bin`.
Проверены Python3.15.2, fontTools4.69.1, brotli1.2.1 и CLI Brotli,
Typst, MatIEC, Verilator, Yosys, установленные wasm32-цели.
Полный `cargo metadata --offline --locked --format-version 1`: код0,
вывод целиком сохранён. Registry fetch не понадобился.
Собственные `CARGO_TARGET_DIR` и `PRECHECK_TARGET_DIR`:
`/private/tmp/takt-770-release-5/target`, `CARGO_BUILD_JOBS=2`,
`MAKEFLAGS=-j2`, `PGCLIENTENCODING=UTF8`.

Перед полным запуском независимо выполнены, каждый код0:

```sh
python3 scripts/check-syntax-palettes.py
python3 scripts/check-syntax-palettes.py --self-test
python3 scripts/check-gate-inputs.py
python3 scripts/check-gate-inputs.py --self-test
python3 scripts/check-plugin-webview.py
bash scripts/test-check-plugin-webview.sh
python3 scripts/check-comments.py
bash scripts/test-check-comments.sh
python3 scripts/check-docs-style.py
bash scripts/test-check-docs-style.sh
python3 scripts/check-links.py --self-test
python3 scripts/check-links.py
```

Палитры: 3/72, контраст не ниже4.881:1, default c, девять отрицательных
контролей. Входы:48, долг0, исключений5; webview:21 и W0–W4;
комментарии:1963 и38 проб; стиль:142 и9 проб; ссылки:812.
Это собственные проверки точного кандидата, прежние прогоны не подставлялись.

Собственная PostgreSQL: новый datadir
`/private/tmp/takt-770-release-5/pgdata`, роль/БД `takt770r5`,
loopback127.0.0.1:57685, собственный сокет, UTF8/libc/ru_RU.UTF-8.
Первая sandbox-попытка initdb дала shmget Operation not permitted, код1;
штатная разрешённая подготовка прошла0. До ворот SQL763 подтвердила
server/client UTF8, провайдер c, обе локали, lower, ILIKE и точный
русский FTS; DO-блок0. Данные стенда не использовались.
После отказа stop0, status3, no server running.

## Доказательства и ограничения

[Сырой gzip](takt-770-release-gates-5.log.gz) содержит22части:
команды с кодами и метками, metadata, подготовку, guards, SQL,
precheck, полный RTK recall, diff, остановку и сверку remote.
[JSON](takt-770-release-gates-5.json) задаёт точные команды,
размеры, SHA-256 и смещения всех частей. Пробелы и байты не нормализованы.
Распаковка gzip и каждый срез проверены по размерам и SHA-256.

Исходный precheck:29537байт, SHA-256
`1029d5474ed14fe96105e5532c4361e0d9a5793ed44c68eff53aed0b12a31a30`.
Общий несжатый контейнер:1310060байт, SHA-256
`8fbe489f588d11e091adc3745c22f8555a2e01ed2f8644de7a4daadb218134d1`.
Gzip:143244байта, SHA-256
`1ce50e004ccae9fd65b90d70d7358d931c6d55caf23faeec72f2da42a9602611`.

RTK штатно сократил вывод Cargo и оставил hash e8b3295051c38995.
Первое чтение recall в sandbox дало1: база RTK недоступна;
разрешённое read-only чтение того же сохранённого вывода дало0.
Полный вывод сохранён отдельной частью; тест повторно не запускался.
Продуктовый/generated diff пуст, размер0, путей0; возврат производных
не требовался. Продукт, checker, тесты, версии, lock и исключения не менялись.

Выкатки нет: SSH/Docker, снимок immutable54, backup/restore,
миграция и public identity не выполнялись. Новой public build/bundle
и сумм опубликованного кандидата нет. Кандидат: package0.66.0,
язык0.19.0, schema12; это сведения источника, не наблюдения новой сборки.
Прежний стенд2868 в этой роли не перепроверялся.
Авторизованный UI остаётся отдельной QA, его результат не заявляется.

Пакет ровно13детей TAKT-771–783 независимо сверён в publish,
родитель TAKT-770 todo. Deploy/checked/test/accept/done не выполнялись;
родителя не брали и иерархию не обходили. Исследования768/769 и752/754
в выпуск не включались. Пользовательские IDE, установщик главного дерева,
GitHub Actions и биллинг не затрагивались. Push/mergev2 не выполнялись.
Отказ и точная строка416 сообщены информационными комментариями родителю.
