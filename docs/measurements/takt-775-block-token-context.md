# TAKT-775 — контекст стандартных имён блоков

1 декабря 2026. Задача TAKT-775/id2051, родитель TAKT-770.
База — точный готовый результат771 `3e528d60088a7a719cc21ca722df7642cf16dbb7`.
Собственный новый worktree `/Users/pastor/.codex/worktrees/ad1e/Takt`,
ветка `codex/takt-775`. Работа взята через take, сдача только ready.
Прочитаны AGENTS/RTK, R80/R84/S45, постановка, отчёты771/769 и ECC tdd-workflow.

## Результат и границы

Общий Rust `semantic_tokens` собирает точные диапазоны имён стандартных
`NamedBlockCode` в AST модели, состояния и вложенных моделей. Только эти
идентификаторы получают `keyword` (индекс0, modifiers0). Использован существующий
реестр `ast_lints::KNOWN_NAMED_BLOCKS`: единственная правка ast_lints — видимость
`pub(crate)`, содержимое и SE-045 не меняются. Новый набор имён не создавался.

`always`, `enter`, `exit` остаются идентификаторами лексера. Их объявления и
использования как функций, переменных и параметров сохраняют соответствующие
роли. Неизвестный пользовательский блок `custom` остаётся variable; компилятор
по-прежнему предупреждает SE-045. Объявление блока с именем из стандартного
реестра всегда стандартное: `semantic/named_blocks.rs::construct_named_blocks`
и `semantic/tree.rs` выбирают Enter/Exit/Always непосредственно по имени блока,
пользовательского переопределения этой позиции нет. Совпадающие имена других
сущностей на это не влияют.

При ошибке разбора файла AST отсутствует и имена остаются variable без modifiers,
в том числе уже написанный `always {}` перед незавершённой функцией и имена внутри
ошибочного тела. Частичный разбор не угадывается по тексту. Проверки покрывают
модельный/состоянийный блок, вложенные модели, неизвестный блок, все три
совпадающих имени, функцию и её вызов, параметр/использование, переменную и запись.

Легенда и shared asset неизменны. Usages и semantic navigation не правились.
WASM payload, web/native/renderers, definition/rename/references, версии,
package/lock и пользовательские настройки IDE не менялись.

## TDD и проверки

Сценарий: стандартный блок виден как управление; законные одноимённые сущности
сохраняют роль; при неполном тексте нет догадок. Новые тесты находятся в
`takt-lang/src/lsp/semantic_tokens/tests.rs` и исполняются через модуль LSP.

Все команды cargo выполнялись с:

```sh
CARGO_TARGET_DIR=/private/tmp/takt-775-target CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2
```

Сборки использовали `--offline --locked`; зависимости/lock не менялись.

| Реальная команда | Код | Проверенное поведение |
|---|---|---|
| `cargo test --offline --locked -p takt-lang --features lsp --lib contract_standard_block` до изменения production | 101 | 2 RED: блок variable вместо keyword; 1 fallback PASS |
| Та же команда после минимального исправления | 0 | Исходные 3 теста GREEN |
| `cargo test --offline --locked -p takt-lang --features lsp --lib lsp::` после всех изменений | 0 | 74 PASS, включая 5 новых контрактных тестов775 |
| `cargo test --offline --locked -p takt-lang --features lsp --lib semantic::usages::tests::` | 0 | 10 PASS, включая examples_corpus_is_fully_covered |
| `cargo test --offline --locked -p takt-lang --features lsp --test lsp semantic_tokens_tests` | 0 | 7 PASS после разрешённой актуализации ожидания параметра |
| `cargo test --offline --locked -p takt-lang --features lsp --test lsp lsp_definition_tests` | 0 | 4 PASS |
| `cargo test --offline --locked -p takt-lang --features lsp --test lsp lsp_references_tests` | 0 | 7 PASS |
| `cargo test --offline --locked -p takt-lang --features lsp --test lsp lsp_rename_tests` | 0 | 12 PASS |
| `cargo build --offline --locked -p takt-lang --features lsp --bin takt-lsp --bin taktc` | 0 | Собственные свежие native бинарники |
| `/private/tmp/takt-775-target/debug/taktc compile docs/measurements/takt-771/main.takt -o /private/tmp/takt-775-cli` | 0 | Реальный импорт roles; штатное предупреждение CC-024 |
| Тот же CLI `compile /private/tmp/takt-775-entity_{always,enter,exit}.takt -o /private/tmp/takt-775-entity_{always,enter,exit}-cli` (3 отдельных вызова) | 0 каждый | Одноимённые функции/параметры/переменные законны; custom даёт штатный SE-045 |
| `python3 docs/measurements/takt-775/probe-lsp.py` | 0 | initialize/didOpen/semanticTokens по настоящему JSON-RPC, 11 проб, 251 токен |
| `cargo build --offline --locked -p takt-wasm --target wasm32-unknown-unknown` | 0 | Свежий WASM из текущего production-кода |
| `node docs/measurements/takt-775/probe-wasm.cjs` | 0 | Все 251 токен и token_types побитово равны LSP |
| `cargo clippy --offline --locked -p takt-lang --features lsp --lib --tests -- -D warnings` | 0 | Финальный код и тесты без предупреждений |
| `cargo fmt --all -- --check`, `git diff --check` | 0 | Формат и whitespace |

[RED](takt-775/red.txt), [первый GREEN](takt-775/green.txt),
[финальные unit](takt-775/lsp-tests.txt), [usages](takt-775/usages-tests.txt),
[интеграционные](takt-775/semantic-integration-tests.txt),
[clippy](takt-775/clippy.txt), [RPC](takt-775/lsp-probes.json),
[WASM parity и SHA256](takt-775/wasm-parity.json),
[компиляция одноимённых сущностей](takt-775/compile-entities.json).

Checkpoints: RED `b626362f`, GREEN `b3a2acd7`, уточнение обхода и дополнительные
отрицательные тесты `29642963`, интеграционный parameter `7c64a94`.
Изначальный clippy обнаружил wildcard в новом обходе; обход заменён на if let,
после чего финальный clippy прошёл. Числовое покрытие не измерялось;
процент покрытия всего крейта не заявляется.

## Актуализация интеграционного ожидания TAKT-771

В `takt-lang/tests/lsp/semantic_tokens_tests.rs::semantic_tokens_classification`
до этой работы параметр `x` ожидался как variable. Реальный тест падал с
`parameter != variable`. Отдельный запуск этого теста на точной базе3e,
распакованной `git archive` в собственный `/private/tmp/takt-775-baseline`, также
дал101: [базовый RED](takt-775/baseline-classification.txt). Команда:
`cargo test --offline --locked -p takt-lang --features lsp --test lsp semantic_tokens_tests::semantic_tokens_classification -- --exact`.

По дополнительному решению координатора в рамках согласованной реализации изменено только это устаревшее
ожидание: variable → parameter согласно каноническому контракту771. Проверки
остальных ролей сохранены. Добавлены assertions `legend[10] == parameter`,
обоих токенов `x` с индексом10, длиной1 и нулевыми позициями `(16,13)` и `(17,15)`.
Пропусков и ослабления отрицательных проверок нет. Интеграционный набор,
unit/usages и clippy после этого прошли.

## Точные роли примеров и ограничения

В `roles.takt` из771 `always`, строка14, колонка8 (LSP zero-based character),
получил keyword без modifiers. Все остальные строки токенов шести исходных проб771
сравнены с сохранёнными результатами771: неизменны, кроме позиций блоков always.
Таким образом step/value остаются parameter, LIMIT — variable+readonly,
sensor/valve/bus — variable+port+направление, clamp/debug — function,
Level/Mode — type, Demo/Main — class. Пример main сохранил все9 токенов.
151 токен прежних шести проб и100 новых токенов проверены именно в этой работе;
результаты прежнего исполнителя за свой прогон не выдаются.

Пробные скрипты используют `CARGO_TARGET_DIR` либо собственный путь по умолчанию
выше. Они сравнивают обе легенды с asset, точные отрицательные контексты,
исходные роли771 и каждую пятёрку LSP/WASM. Бинарники пользователя не вызываются.

Полные precheck/make check, массовые conformance, стенд, SSH, Docker, БД,
миграции, merge/push/publish/deploy/checked/accept не выполнялись. Hooks собственных
коммитов отключены, чтобы не запустить запрещённые полные ворота. Чужие деревья,
ветки и сторонний install-rustrover-plugin.sh не изменялись. История351222c/3e
сохранена. Для выпуска всё ещё нужна подготовка новой версии пакета/WASM
координатором; текущая работа сдаётся только локально в ready.
