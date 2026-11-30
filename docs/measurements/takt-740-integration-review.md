# TAKT-740 — интеграция с проверкой свойств

30 ноября 2026. Исполнитель: gpt-6.2.
Worktree: `/Users/pastor/.codex/worktrees/a477/Takt`.
Новая ветка: `codex/takt-740-review`, исходный коммит `ddeef35b`.
Включён опубликованный `v2 7c126ec1df95a2ab69d2ee9ee3767d69f26832d1`.
В ходе проверок опубликована TAKT-746; дополнительно включён
`v2 ec85d28876b304f5e55d5b9241d45a410a43aaa0`. Первый локальный merge —
`2c003cf`, второй объединяет разделение диагностик с таблицей зависимостей.
Исходная ветка `codex/takt-740` сохранена.

## Объединение

Причина возврата из ready — конфликты интеграции с TAKT-743.
Оба набора CSS, словарей, контролов дизайн-бука и витрины сохранены.
В общем клиентском наборе подключены execution-tests и verify-tests;
реестр модулей содержит execution.js и модули проверки свойств.
Ресурсы IntelliJ получены только `python3 scripts/build-plugin-webview.py`.

Таблица порядка и зависимостей использует существующую легенду;
панель проверки свойств использует существующее рабочее поле `.help`.
Порядок исполнения, семантика условий и алгоритм verify не менялись.
`Scheme.setRunning(active, next, transitions, checks)` и файлы app.js,
worker.js, run-history.js, scheme-run.js, signal-panel.js, takt-wasm/src/sim.rs
совпадают с итоговой опубликованной v2 `ec85d288`. Поэтому сохранены checks, debugEpoch,
condition_field, кадры истории и типизированный условный останов.
[Машинная сверка контрактов](takt-740/integration-review/contracts.json).

## Проверки

Все сборки: `CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`.
Команды, коды завершения, длительности и имена журналов:
[native](takt-740/integration-review/native-checks.json),
[проверки оформления и документов](takt-740/integration-review/static-checks.json).

Native-проверки завершились кодом 0: формат; 227 тестов библиотеки
симулятора, 71 WASM, 219 sim, 7 execution, 181 LSP, 10 layout, 66 verify;
Clippy трёх крейтов со всеми целями и возможностями, свежие CLI.

### Воспроизведение прежнего дефекта

В этом worktree только `takt-lang/src/layout/json.rs` временно заменён
содержимым `git show 7c126ec1:takt-lang/src/layout/json.rs`. Восстановление
исходных байтов выполнено через `finally`, перед следующей сборкой.

```sh
CARGO_BUILD_JOBS=2 cargo test -p takt-wasm --test execution execution_order_matches_reads_and_state_observation_in_real_tick
CARGO_BUILD_JOBS=2 cargo test -p takt-wasm --test execution
```

Первый прогон со старой формой — код 101, точная причина
`graph must expose instance execution analysis`; второй после
восстановления — код 0, 7/7. Проверки и семантика не ослаблены.
[Мутация и коды](takt-740/integration-review/regression.json),
[красный журнал](takt-740/integration-review/regression-red.txt),
[зелёный журнал](takt-740/integration-review/regression-green.txt).

Самопроверки `./scripts/test-check-wasm.sh`, `./scripts/test-check-web.sh`
и `./scripts/test-check-plugin-webview.sh` — коды 0/0/0.
Первоначально скрипт размера модулей ошибочно вызван через python3:
код 1, SyntaxError. Штатный `./scripts/check-module-size.sh` — код 0;
исходник проверки не менялся. Первое чтение удалённой v2 в песочнице дало
128 из-за DNS; повтор с разрешённым сетевым доступом дал код 0 и SHA выше.

### Общие WASM и полный клиент

`PRECHECK_STRICT=1 CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 ./scripts/check-wasm.sh`
— код 0. Ядро 3280 КиБ, экспорт 4851 КиБ; сверены 84 компиляции,
6 трасс и 6 файлов экспорта с настоящими CLI.
`node web/tests/run-history-wasm.mjs target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm`
— код 0. [Команды и журналы](takt-740/integration-review/web-checks.json).

После включения TAKT-746 повторены:

```sh
PRECHECK_STRICT=1 CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 ./scripts/check-web.sh
TAKT_WEB_DIST=/tmp/takt-740-review-dist ./scripts/build-web.sh
```

Коды 0/0, полный клиент **180/180**, 44 модуля и 2 словаря.
[Журнал клиента](takt-740/integration-review/client-746.txt),
[сборка](takt-740/integration-review/dist-746.txt),
[опись](takt-740/integration-review/local-build.json).
Сборка 2746 локальная; поле commit описи — `2c003cf`, дерево уже
содержит включённую `ec85d288` перед завершающим merge-коммитом.
Эта сборка не публиковалась.
Новая v2 меняет только клиент и документы; исходники всех Rust-крейтов
и Cargo.toml/Cargo.lock совпадают с деревом, на котором выполнены native,
Clippy и свежая WASM-сборка. Результат проверки сохранён
в [сверке контрактов](takt-740/integration-review/contracts.json).

### Настоящий браузер

[Команды, среда и коды](takt-740/integration-review/browser-checks.json).
Сценарии execution, verify, run-history и debug-stop — коды **0/0/0/0**.
Использован полный Chrome из отчёта TAKT-743. Опубликованный сценарий
verify из TAKT-746 сохранён с явной `locale: 'ru-RU'`; assertions не менялись.

Собственный execution-browser теперь проверяет и свойство `F Done`:
на ширинах 1440 и 375 px verify возвращает доказанный результат, а после
закрытия панели неизменны выбранный кадр истории, его события и таблица
порядка/доступов. Затем проверяются обратный порядок, вложенная смешанная
композиция, повторные экземпляры, композиция модели, неизвестные эффекты,
условный останов после такта 2 и возврат между историческим и живым guard.
Ошибок pageerror нет. Светлая/тёмная тема и витрина проверены.

Дополнительно пройдена опубликованная регрессия диагностик TAKT-746:
исправление ошибки, история с временем/ревизией, изоляция очистки,
смена файла/цели/аргументов, обратная доставка настоящих ответов Worker,
живой шаг и трасса. Код **0** в штатной среде Playwright 1.64.1 из отчёта 746.
Первый запуск с Playwright из отчёта 743 дал код 1 ещё до открытия страницы:
сценарий диагностик не использует TAKT_CHROMIUM и искал отсутствующий
headless shell 1200. Повтор с `TAKT_PLAYWRIGHT_PATH` из отчёта 746 прошёл;
исходник и проверки сценария не менялись.

Снимки просмотрены визуально:
[таблица и история, 375 px](takt-740/integration-review/execution/narrow.png),
[verify над сохранённым кадром, 375 px](takt-740/integration-review/execution/verify-history-narrow.png),
[условный останов и таблица](takt-740/integration-review/execution/conditional-dependencies.png),
[полный экран](takt-740/integration-review/execution/desktop.png).
Легенда прокручивается; длинные адреса переносятся, горизонтального выхода
страницы на 375 px нет. Панель verify сохраняет читаемый размер текста.

## Передача координатору

Перед ready локальная v2 и `git ls-remote origin refs/heads/v2`
совпали на `ec85d28876b304f5e55d5b9241d45a410a43aaa0` (код 0).
Смотреть разницу `ec85d288..codex/takt-740-review`.
Открыть композицию Main, проверить адреса/порядок, сделать два шага,
выбрать кадр 1 и открыть проверку свойств. После закрытия должны сохраниться
кадр и таблица. Вложенный сценарий проверяет останов Tail и собственные guard
исторического кадра. Команды повторения находятся в JSON-журналах выше.

## Ограничения

Проверяется полный локальный клиент с настоящими общими WASM и Worker.
Тестовый сервер предоставляет локальный сеанс и пустые списки проектов.
Авторизация и серверные операции не проверяются. Стенд не использовался.
`make check`, push, выкатка и изменение v2/main не выполнялись.

Общая проверка стиля документов содержит прежние 30 замечаний D3 в материалах
критического анализа; эти файлы не менялись. Реестр исключений не расширен.
[Исходная реализация, трассы и границы анализа](takt-740-order-dependencies.md).
