---
okf_version: 0.2
format: 2
type: Task
key: TAKT-784
list: ТАКТ
title: Разобрать отказ fallback семантических токенов в полных Rust-воротах
status: test
priority: none
kind: BUG
parent: TAKT-770
author: pastor
model: gpt-6.2
links:
  relates:
  - TAKT-771
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:36:04Z
published: 2026-12-01T16:36:04Z
created: 2026-12-01T13:46:58Z
updated: 2026-12-01T16:36:04Z
anal:
  project: 22
  id: 2061
  version: 7
checksum: sha256:c67d5e9d21fa06f5e45934ffb4d90d6304f4fe10f617a6286960499ae0a3e97c
---

## Что не так
Пятый единый strictprecheck на43a315479678cf51be77f0e54b1502ecb8c4a9d0 прошёл документы/Clippy, завершился101 на unparseable_file_falls_back_to_name_table: expected type, actual variable. Выкатки нет. Требуется установить причину относительно принятого контракта771, не просто поменять ожидание ради зелёного теста.

## Как воспроизвести
Найти точный модуль/команду в сыром логе пятой роли и повторить тест на неизменённой43a31547 собственнымtarget/jobs2. Роль сохраняет docs/measurements/takt-770-release-gates-5.*. Предыдущиеgateдоказательства не трогать.

## След
TAKT771 ввела ASTscope классификацию и нейтральную классификацию неполного разбора, исключила ложные роли от глобального совпадения имён. Проверить точную постановку/отчёт/код/тест: является ли ошибка регрессией продукта или устаревшим ожиданием. Доказать поведение как минимум для полного/неполного кода, коллизий имён, позиций типа/порта/параметра, доступных LSP/WASM путей.

## Что сделать
Минимально исправить подтверждённую причину, сохраняя принятый семантический контракт и обратную совместимость. Если прежний тест противоречит явно принятому контракту — обосновать и заменить его содержательными положительным и отрицательным контролями, без ignored/skip/ослабления проверок. Если конфликт неразрешён — факты координатору, не решать молча. Не менять палитры/версии/lock/лимиты/checker/исключения/пользовательскийустановщик иIDEпрофили; Rust/WASM проверять своими свежимиартефактами последовательно jobs2. Полные precheck/makecheck/стенд не запускать.

## Где посмотреть глазами
Проверить фактические токены; пользовательский дизайн менять не нужно. Отчёт docs/measurements/takt-784-token-fallback.md с RED/GREEN и точным контрактом.

## Готово, когда
Причина доказана, весь соответствующий LSP/lib набор и затронутый WASM parity проходят с реальными токенами, безskip/ignoredдобавлений; diffграницы/PROTOCOL/CONTEXT/comment/ready, чистаяветка. Новаяроль полного выпуска после публикации.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-784-token-fallback.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784-token-fallback.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-784 — нейтральная подсветка при отказе разбора

1 декабря 2026. Задача TAKT-784/id2061, родитель TAKT-770.
Собственное дерево `/Users/pastor/.codex/worktrees/4c0e/Takt`, ветка
`codex/takt-784` от точного `43a315479678cf51be77f0e54b1502ecb8c4a9d0`.
Прочитаны AGENTS/RTK, полные R80/R84/S45, постановки784/771 и контракт771;
для проверок применён ECC tdd-workflow. Задача взята в work.

## Причина и основание

В [контракте771](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771-syntax-contract.md), раздел «Реализация и границы»,
прямо установлено: «Если parse всего файла не удался, идентификаторы — variable
без modifiers, включая имя bit у переменной. Лексические роли сохраняются».
Постановка771 запрещает классификацию по глобальному совпадению имени.
Unit-тест `contract_import_is_position_based_and_incomplete_is_neutral`
уже проверяет именно `u8` и `bit` как variable без modifiers при parse Err.
Это принятое поведение, а не новое языковое решение этой задачи.

Владеющий код `lsp/semantic_tokens.rs`: `parse(...).ok()` не создаёт UsageTable
при Err, `identifier_role(None, ...)` возвращает `(TT_VARIABLE, 0)`.
При успешном parse тип берётся из позиции AST, остальные роли — из конкретного
вхождения символа. Лексер выдаёт u8 и bit как Identifier, а не особые токены
типов. Их текст без AST не доказывает роль. Частичное дерево с узлом ошибки
и полный Err — разные случаи; тест явно требует Err, не подменяет его.

Старый интеграционный тест `unparseable_file_falls_back_to_name_table`
сохранил противоположное ожидание от предыдущей классификации по имени.
Пятые ворота впервые выполнили его вместе с новым классификатором: строка416
`scripts/precheck.sh`, `cargo test --all-features`; 180 LSP pass/1 fail.
Проверен сырой журнал в дереве599d:
`docs/measurements/takt-770-release-gates-5.log.gz` и его отчёт.
Предыдущие доказательства ворот не менялись.

## Минимальное исправление и контроли

Исправлен интеграционный контракт, продуктовый классификатор сохранён.
Одного изменения expected недостаточно: прежний тест заменён двумя проверками
с общей новой фикстурой `takt-lang/tests/data/lsp/token_fallback.takt`.

| Вход и позиция | Точная роль |
|---|---|
| Полный parse: все семь u8 в позициях типа | type, modifiers0 |
| Level: объявление типа / тип переменной | type+declaration / type |
| Level: одноимённая переменная / её чтение | variable+declaration / variable |
| bit: имя переменной / чтение | variable+declaration / variable |
| sensor: объявление / чтение порта | variable+declaration+port+input / variable+port+input |
| step и value: модельный и функциональный параметры | parameter+declaration / parameter |
| Исходный сломанный вход с `u8 := ;;;` | parse Err; M и u8 — variable0 |
| Полная фикстура плюс `fn unfinished(` | parse Err; типы/коллизии/порт/параметры/функция/состояние — variable0 |
| Те же незавершённые входы | modifiers0 у всех токенов; model/assign/число/строка/комментарий сохраняют лексические роли |

Контроли требуют наличия токенов, точных ролей и modifiers: пустая выдача,
глобальная классификация Level, потеря type в полном файле, port/parameter
или добавление declaration при Err не дают ложную зелень.
Остальные прежние позиционные тесты сохранены. Ignored/skip не добавлялись.

## Проверки и воспроизведение

Все Cargo-команды использовали `CARGO_TARGET_DIR=/private/tmp/takt-784/target`,
`CARGO_BUILD_JOBS=2`, `--offline --locked`. Native и WASM выполнялись
последовательно. Первый вызов с ошибочным `--test lsp_tests` завершился101
до компиляции: такой цели нет; он не считается RED. Правильная цель — lsp.

| Проверка | Код и результат |
|---|---|
| На неизменённой базе: `cargo test --offline --locked -p takt-lang --all-features --test lsp unparseable_file_falls_back_to_name_table` | 101; настоящий RED variable != type |
| После правки: та же цель с фильтром type_highlighting_tests | 0; 8 pass,0 failed,0 ignored |
| `cargo test --offline --locked -p takt-lang --all-features --lib --test lsp` | 0; lib1295 и LSP182 pass,0 failed,0 ignored |
| `cargo build --offline --locked -p takt-lang --features lsp --bin takt-lsp` | 0; собственный свежий бинарник |
| `TAKT_784_TARGET=/private/tmp/takt-784/target python3 docs/measurements/takt-784/probe-lsp.py` | 0; реальный initialize/didOpen/semanticTokens, полная легенда и точные роли |
| `cargo clippy --offline --locked -p takt-lang --all-features --test lsp -- -D warnings` | 0 |
| `cargo fmt --all -- --check` | 0 |
| `cargo build --offline --locked -p takt-wasm --target wasm32-unknown-unknown` | 0; свежий собственный WASM |
| `TAKT_784_TARGET=/private/tmp/takt-784/target node docs/measurements/takt-784/probe-wasm.cjs` | 0; все124 токена (57/59/8) и tokenTypes побитово равны настоящему LSP |
| Комментарии и их selftest, стиль документов и его selftest, links и его selftest | 0; без изменения реестров/исключений |
| Размер модулей и `git diff --check` | 0; существующий долг сохранён |

[Исходный RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/red.txt), [контроли](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/controls.txt),
[полный native-журнал](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/green.log.gz),
[реальные JSON-RPC токены](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/lsp-probes.json),
[WASM parity](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/wasm-parity.json),
[SHA256 собственных бинарников и фикстуры](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/artifacts.json).
Журналы сборок: [native](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/native-build.log.gz),
[WASM](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/wasm-build.log.gz), [Clippy](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-784/clippy.log.gz).
Это фактически исполненный новый WASM C ABI `takt_tokens`, а не native-заглушка.
Общие пробы сравнивают каждую пятёрку, включая modifiers; Python отдельно
проверяет смысл ролей, исключая одинаковую ошибку двух клиентов.
Изменение общих Rust-исходников не потребовалось; web повторно не проверялся.
Процент покрытия не измерялся, заявлены конкретные сценарии.

## Границы

Палитры, легенды, версии, lock, грамматика, навигация, web, IDE-профили,
установщик и производные ресурсы не менялись. Полные precheck/make check,
стенд, SSH/Docker/SQL/миграции и выкатка не выполнялись. Main/v2 merge/push,
новые задачи, чаты и агенты не создавались. Только локальная сдача в ready;
новые полные ворота после публикации выполняет отдельная роль.

## Отчёт

Принятый нейтральный fallback/позиционный контракт подтверждены предыдущими1295lib/182LSP/124RPC-WASM и strict gates8; собственный публичный renderer/runtime/реальные роли24комбинаций прошли. Тесты/классификатор QA не меняла. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T16:00:24Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T13:53:38Z

TAKT-784: доказана коллизия старого integration-ожидания с явным контрактом771: parse Err → все identifiers variable0, лексические роли сохраняются. Это уже закреплено unit-тестом771 для u8 и bit. На точной43a315479678cf51be77f0e54b1502ecb8c4a9d0 собственный RED101: variable != type. Продуктовый классификатор не менялся; старый тест заменён положительным контролем полного parse (u8/type, пользовательская Level/type-vs-variable, bit, port13/12, параметры) и отрицательным контролем двух настоящих parse Err, без modifiers/потери лексических ролей. Lib1295 и весь LSPintegration182 pass,0 failed/ignored; свежие реальные JSON-RPC и WASM C ABI совпали на124 токенах (57/59/8). fmt/clippy, comments+selftest, docs-style+selftest, links+selftest, размер модулей и staged diff-check0. Отчёт docs/measurements/takt-784-token-fallback.md, raw/probes/hashes рядом. Локальная codex/takt-784, коммит dacc7d6; cwd4c0e/Takt, дерево чисто. PROTOCOL/CONTEXT обновлены. Границы соблюдены: нет precheck/makecheck, стенда, новых задач/чатов/агентов, merge/pushv2, изменений палитр/версий/lock/IDE/установщика. Hooks отключены лишь для запрета полных ворот.
