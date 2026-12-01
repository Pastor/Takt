# TAKT-784 — нейтральная подсветка при отказе разбора

1 декабря 2026. Задача TAKT-784/id2061, родитель TAKT-770.
Собственное дерево `/Users/pastor/.codex/worktrees/4c0e/Takt`, ветка
`codex/takt-784` от точного `43a315479678cf51be77f0e54b1502ecb8c4a9d0`.
Прочитаны AGENTS/RTK, полные R80/R84/S45, постановки784/771 и контракт771;
для проверок применён ECC tdd-workflow. Задача взята в work.

## Причина и основание

В [контракте771](takt-771-syntax-contract.md), раздел «Реализация и границы»,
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

[Исходный RED](takt-784/red.txt), [контроли](takt-784/controls.txt),
[полный native-журнал](takt-784/green.log.gz),
[реальные JSON-RPC токены](takt-784/lsp-probes.json),
[WASM parity](takt-784/wasm-parity.json),
[SHA256 собственных бинарников и фикстуры](takt-784/artifacts.json).
Журналы сборок: [native](takt-784/native-build.log.gz),
[WASM](takt-784/wasm-build.log.gz), [Clippy](takt-784/clippy.log.gz).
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
