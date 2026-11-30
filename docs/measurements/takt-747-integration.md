# Интеграция таблицы и диаграмм сигналов

Дата: 30 ноября 2026. Задача: `TAKT-747`, aNaL `2023`.
Исполнитель: `gpt-6.2`. Worktree:
`/Users/pastor/.codex/worktrees/db20/Takt`, ветка `codex/takt-747-review`.

## База и разрешение конфликтов

Ветка создана от сохранённой `codex/takt-747`,
`8b45d86ad0d2bb87eb42e85d2987a4db238a34c1`. Включена согласованная
`v2 f0177c0525d02da7dae5725c10caf7bca2995459`.
Исходный worktree f115 и общие ветки не менялись.
Координатор позднее сообщил о `v2 c6c8ddb1`: после f0177c05 там только журнал.

В `takt-sim/src/signals.rs` сохранены обе независимые функции:
`observation` с точными вложенными значениями и `typed_ports` для CLI
`compare-scenario` TAKT-744. Тело `typed_ports` совпадает с базой v2.
В CSS объединены именованные сигналы и составные поля TAKT-745;
стили таблицы исполнения TAKT-740 сохранены. В словарях объединены ключи
сигналов, композиции, диагностик и составного ввода, повторных ключей нет.
Реестр клиента содержит все прежние модули и новый `signal-explorer.js`.
В дизайн-буке сохранены оба соседних раздела. В `app.js` относительно v2
добавлена только передача истории и колбэка выбора кадра.
Расшифровка Takt в README, книге и плагине —
Typed Automata Kernel and Toolchain.

Ресурсы IntelliJ-плагина пересозданы только командой
`python3 scripts/build-plugin-webview.py`; ручной правки производных файлов нет.
Ни один прежний тест, проверка или ограничение не удалены.

## Проверки

Все команды выполнялись из текущего worktree. Для Cargo:
`CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=target/precheck`.
Для строгих проверок дополнительно `PRECHECK_STRICT=1`.
Полный `precheck.sh` и `make check` не запускались: выбран затронутый набор.
Локальные полные журналы: `/tmp/takt747-integration/`.

| Команда | Код | Результат |
| --- | --- | --- |
| `cargo test -p takt-sim -p takt-wasm --lib` | 0 | 231 + 72 теста, без пропусков |
| `cargo test -p takt-sim --test sim` | 0 | 239 тестов, включая compare-scenario C/Rust/ST/SV, точные вложенные u64 и нерегулярное время |
| `cargo clippy -p takt-sim -p takt-wasm --all-targets --all-features -- -D warnings` | 0 | Без предупреждений |
| `cargo fmt --all -- --check` | 0 | Форматирование |
| `cargo build -p takt-lang --bin taktc -p takt-sim --bin takt-sim` | 0 | Свежие инструменты сверки |
| `PRECHECK_STRICT=1 scripts/check-wasm.sh` | 0 | Отдельные чистые сборки ядра и экспорта; 3290/4859 КиБ; 84 компиляции, 6 трасс, 6 экспортов |
| `PRECHECK_STRICT=1 scripts/check-web.sh` | 0 | Полный клиент 184/184, пропусков нет |
| `TAKT_WEB_DIST=/tmp/takt747-integration/dist scripts/build-web.sh` | 0 | 195 файлов, бандл 2e9d470f3e1d, gzip и brotli |
| `scripts/test-check-web.sh` | 0 | Контрольные пробы проверки веб-клиента |
| `scripts/test-check-wasm.sh` | 0 | Контрольные пробы проверки WASM |
| `scripts/test-check-design.sh` и `python3 scripts/check-design.py` | 0 | Пробы и оформление |
| `scripts/test-check-plugin-webview.sh` и `python3 scripts/check-plugin-webview.py` | 0 | Пробы и 21 ресурс плагина |
| `python3 scripts/check-comments.py` | 0 | Комментарии |
| `scripts/check-module-size.sh` | 0 | Без нового долга |
| `python3 scripts/check-links.py` | 0 | Относительные ссылки |
| `scripts/test-check-message-literals.sh` и `python3 scripts/check-messages.py` | 0 | Пробы и каталог сообщений |
| `python3 scripts/check-message-literals.py` | 1 | 18 L1 в scenario_compare из TAKT-744; координатор выделил исправление в codex/takt-744-messages, здесь эти сообщения не менялись |
| `python3 scripts/check-docs-style.py` | 1 | Прежние 30 D3 в критическом анализе и заметках, без новых собственных нарушений |

Ранние диагностические запуски: проверка веб-клиента завершилась кодом 1 до появления
свежего WASM; прямой запуск web-tests.mjs без обязательного аргумента WASM
завершился кодом 1. Первый check-wasm.sh собрал ядро 3290 КиБ и экспорт
4859 КиБ, затем завершился кодом 1 из-за ещё не собранного taktc.
Первый браузерный запуск в sandbox завершился кодом 1 (bind EPERM);
повтор выполнен с разрешённым локальным сервером. Первый запуск диагностики
завершился кодом 1 из-за отсутствующего Chromium 1234. В её харнесс добавлен
такой же необязательный `TAKT_CHROMIUM`, как у остальных тестов: проверки
сохранены, повтор использовал установленный Chromium 1248.
Ранние неуспешные запуски не засчитаны как проверка регрессии;
регрессия ниже подтверждена именно утверждением отсутствующего контрола.

## UI и воспроизводимая регрессия

Используется настоящий Chromium, клиент, Worker и свежий WASM.
Только ответы учётной записи заменены локальными фикстурами;
все серверы слушают 127.0.0.1. Стенд и его данные не используются.

Для браузерных команд:

```sh
export TAKT_PLAYWRIGHT_PATH=/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright
export TAKT_CHROMIUM=/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell
```

Составной тест `web/tests/scenario-values-browser.mjs` расширен:
точный u64 из адресованного входа одного экземпляра читается в таблице,
попадает в диаграмму и выбирается через общую историю. Затем после
сброса/повтора и условного останова открывается verify на 1440 и 375 px.
Проверяется сохранность сценария, формы, истории, останова и выбранной
диаграммы. Исходные проверки составных полей, границ, JSON, импорта,
порядка и времени сценария сохранены.

Итоговые команды с указанными выше переменными среды:

| Команда | Код | Результат |
| --- | --- | --- |
| `git archive f0177c05 web/static` с распаковкой в `/tmp/takt747-integration/before`, затем `TAKT_STATIC_ROOT=/tmp/takt747-integration/before/web/static node web/tests/signal-explorer-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 1 | Прежний дефект: `.signal-view` отсутствует, 0 вместо 1 |
| `node web/tests/signal-explorer-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0 | Таблица/диаграммы 1440/375, >160 сигналов, агрегат и член, u64, экземпляры, группы, выбор/вытеснение истории, reload, компактный ввод |
| `node web/tests/scenario-values-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0 | Составной сценарий, таблица/диаграмма, verify, история и останов вместе на 1440/375 |
| `node web/tests/debug-stop-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0 | Условный останов, объяснения guard, живой/исторический режим, равенство трассы |
| `node web/tests/run-history-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0 | История и живая сессия |
| `node web/tests/diagnostics-browser.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0 | Текущие/история, ревизии, очистка, старые позиции, обратные реальные ответы Worker |
| `node web/tests/verify-browser.mjs` | 0 | Пять статусов, исходник/схема, отмена и смена ревизии, RU/EN, desktop/narrow |
| `node web/tests/execution-browser.mjs /tmp/takt747-integration/dist` | 0 | Полный собранный клиент, таблица исполнения, семантика, история, verify и останов; 1440/375, тёмная тема |

Во всех положительных UI-прогонах нет ошибок страницы. В большой фикстуре
из 520 кадров удержаны 107, первый такт — 414: предел 16 МиБ срабатывает
раньше ограничения числа кадров. Диаграмма содержит только сохранённые кадры.
Просмотрены свежие снимки таблицы desktop, диаграммы narrow и совместного
сценария narrow: панель помещается, длинные значения прокручиваются внутри.

Снимки текущей интеграции:
[таблица desktop](takt-747-integration/table-desktop.png),
[таблица narrow](takt-747-integration/table-narrow.png),
[диаграммы desktop](takt-747-integration/waves-desktop.png),
[диаграммы narrow](takt-747-integration/waves-narrow.png),
[сценарий/verify/останов desktop](takt-747-integration/scenario-verify-stop-1440.png),
[сценарий/verify/останов narrow](takt-747-integration/scenario-verify-stop-375.png),
[исполнение desktop](takt-747-integration/execution-desktop.png),
[исполнение narrow](takt-747-integration/execution-narrow.png).

## Ограничения и приёмка

Сохраняются ограничения [исходного отчёта](takt-747-signals.md):
история 500 кадров/16 МиБ, дополнительный объём точного дерева,
набор сигналов может потребовать повторного выбора при изменении структуры
модели. Аналогового масштаба нет; шины показывают точные строки.
Нужна совместная штатная публикация клиента и свежего WASM.
Общий дефект 18 L1 исправляется отдельной сессией до завершения очереди;
готовность этой интеграции не означает зелёный полный precheck.

Приёмка: на двух ширинах выбрать таблицу/диаграммы, найти одноимённые
порты разных экземпляров, раскрыть агрегат, проверить точный u64, скрыть
и вернуть группы; выбрать прошлый кадр и вернуться к живому вводу.
В составном сценарии проверить форму, условный останов, открытие verify
и сохранность выбранной диаграммы. Проверить таблицу исполнения композиции.

Стенд, SSH, Docker, БД, push и выкатка не использовались.
Статус задачи и итоговый SHA фиксируются в aNaL.
