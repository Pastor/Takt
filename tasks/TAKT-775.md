---
okf_version: 0.2
format: 2
type: Task
key: TAKT-775
list: ТАКТ
title: Согласовать подсветку стандартных имён блоков с утверждённой палитрой
status: test
priority: mid
kind: BE
parent: TAKT-770
author: pastor
model: gpt-6.2
links:
  relates:
  - TAKT-769
  - TAKT-771
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:37:29Z
published: 2026-12-01T16:37:29Z
created: 2026-12-01T11:15:45Z
updated: 2026-12-01T16:37:29Z
anal:
  project: 22
  id: 2051
  version: 7
checksum: sha256:4ecc1050a376eed396a955198f65361715ca21152e090445a45474e59904b0bb
---

## Сейчас
При независимой проверке результата771 обнаружено несоответствие утверждённому макету769: standard block name always в реальном LSP/WASM остаётся variable (roles-проба, строка14), хотя в макете always/enter/exit показаны как keyword в контексте блока. Имена блоков в языке не зарезервированные ключевые слова, нельзя перекрасить все совпадения текста.

## Что сделать
1. Отдельный RED: стандартные имена блоков в AST-контексте становятся keyword, одноимённые законные var/function/параметры и пользовательские блоки не становятсяkeyword. Использовать существующее знание стандартных блоков/AST, не дублировать грамматику или глобальные наборы имён.
2. Минимальное исправление только общего слоя semantic tokens/подсказок AST; легенда351222c не меняется, индексkeyword0. Не менять behaviour definition/rename/references, WASM payload, web/nativeклиенты.
3. Честный fallback при неполном/ошибочном AST, отдельные отрицательныеконтроли. Проверить точные роли LSP и свежего WASM на утверждённом примере769.
**Не трогать:** невходящие768фиксы, выбор/хранениепалитр, nativeUI, версии/lock, чужиеветки.

## Как проверить
НастоящийRED/GREEN, целевыеLSP иusages, независимый запускизсвежихбинарников, parityсWASM; fmt/clippy. Эталоны старых тестов не ослаблять, полныеворота/стенд не запускать.

## Где посмотреть глазами
roles.takt из771/макет769; объективные token rows вместо пользовательских IDE-настроек.

## Готово, когда
Имена стандартныхблоков в правильномконтексте имеютkeyword, одинаковыеимена в другихконтекстах нейтральны/соответствуют роли, LSP/WASMсогласованы. Отчёт/PROTOCOL/CONTEXT, явныйкоммит иready.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-775-block-token-context.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775-block-token-context.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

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

[RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/red.txt), [первый GREEN](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/green.txt),
[финальные unit](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/lsp-tests.txt), [usages](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/usages-tests.txt),
[интеграционные](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/semantic-integration-tests.txt),
[clippy](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/clippy.txt), [RPC](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/lsp-probes.json),
[WASM parity и SHA256](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/wasm-parity.json),
[компиляция одноимённых сущностей](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/compile-entities.json).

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
дал101: [базовый RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-775/baseline-classification.txt). Команда:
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

## Отчёт

В реальном публичном примере always keyword; новые роли port/parameter/constant работают. Предыдущие позиционные LSP/WASM проверки и объединённые strict gates8 прошли, новых изменений нет. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T15:59:51Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T11:25:51Z

Исправление в codex/takt-775 от точной базы 3e528d60088a7a719cc21ca722df7642cf16dbb7. HEAD ad42cd479a8a9325ac8854d64f92e6279ceae67a; cwd /Users/pastor/.codex/worktrees/ad1e/Takt. Имена стандартных блоков получают keyword0/modifiers0 только в AST-позиции NamedBlockCode. Использован существующий KNOWN_NAMED_BLOCKS SE-045 (лишь pub(crate)); глобального перекрашивания/резервирования нет. Отрицательные проверки: одноимённые function/call/parameter/var, custom block, неверный/неполный parse. Легенда/asset и navigation-код неизменны.

RED b626362f → GREEN b3a2acd7. По дополнительному явному разрешению актуализирован только устаревший x: variable→parameter из771 в semantic_tokens_classification; сохранён RED точной3e, добавлены точные позиции и индекс10. Итог: 74 LSP unit, 10 usages, 7 semantic integration, 4 definition, 7 references, 12 rename PASS; CLI, fmt/clippy PASS. Реальный JSON-RPC и свежий WASM совпали на251 токене; остальные роли771 сохранены. Команды/коды/логи: docs/measurements/takt-775-block-token-context.md. PROTOCOL/CONTEXT обновлены; staged и base..HEAD проверены, worktree чист. Полные ворота, стенд, merge/push/выкатка не выполнялись.
