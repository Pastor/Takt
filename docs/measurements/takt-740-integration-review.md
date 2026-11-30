# TAKT-740 — интеграция с проверкой свойств

30 ноября 2026. Исполнитель: gpt-6.2.
Worktree: `/Users/pastor/.codex/worktrees/a477/Takt`.
Новая ветка: `codex/takt-740-review`, исходный коммит `ddeef35b`.
Включён опубликованный `v2 7c126ec1df95a2ab69d2ee9ee3767d69f26832d1`.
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
совпадают с опубликованной v2. Поэтому сохранены checks, debugEpoch,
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
Первоначально проверка размера модулей ошибочно вызван через python3:
код 1, SyntaxError. Штатный `./scripts/check-module-size.sh` — код 0;
исходник проверки не менялся. Первое чтение удалённой v2 в песочнице дало
128 из-за DNS; повтор с разрешённым сетевым доступом дал код 0 и SHA выше.

## Ограничения

Проверяется полный локальный клиент с настоящими общими WASM и Worker.
Тестовый сервер предоставляет локальный сеанс и пустые списки проектов.
Авторизация и серверные операции не проверяются. Стенд не использовался.
`make check`, push, выкатка и изменение v2/main не выполнялись.

Общая проверка стиля документов содержит прежние 30 замечаний D3 в материалах
критического анализа; эти файлы не менялись. Реестр исключений не расширен.
[Исходная реализация, трассы и границы анализа](takt-740-order-dependencies.md).
