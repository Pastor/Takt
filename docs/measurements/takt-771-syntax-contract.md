# TAKT-771 — общий контракт палитр и семантических ролей

Дата: 1 декабря 2026. База: точная v2 `006894a5df44f9b2f0eff7b42a286b0b4987fb9b`.
Ветка: `codex/takt-771`; cwd: `/Users/pastor/.codex/worktrees/acd6/Takt`.
Задача: TAKT-771/id2047, родитель TAKT-770. Владелец согласовал пользовательский
выбор a/b/c, default c. Реализация сдаётся локально в ready; публикации нет.

## Канонический контракт

- [Asset](../../editor/syntax-palettes.json), [описание](../../editor/SYNTAX.md).
- Стабильный отдельный коммит asset: `351222c89184bec31fcf9288914bb5c9dfdaf34c`.
  После передачи SHA история не переписывалась. Первоначальные заголовки двух
  собственных коммитов исправлены по поручению координатора без смены деревьев.
- JSON object: schemaVersion=1, default="c", tokenTypes, tokenModifiers, roles,
  palettes (массив точных объектов a/b/c из769, включая light/dark/name/note).
  Клиенты упаковывают asset в ресурсы; runtime не читает docs/measurements.
- Web хранит choice в account; IntelliJ/Zed — в отдельных локальных профилях.
- Список ролей задаёт соответствие цвету, не повторяет грамматику/язык.

| Индекс | token type |
|---|---|
| 0–9 (сохранены) | keyword, variable, function, type, enumMember, string, number, comment, operator, class |
| 10 (добавлен) | parameter |

| Бит | modifier | Смысл |
|---|---|---|
| 0 | declaration | Объявляющий идентификатор |
| 1 | readonly | Константа (variable) |
| 2 | port | Порт (variable) |
| 3 | input | Входной порт |
| 4 | output | Выходной порт |
| 5 | inout | Двунаправленный порт |

Цвет constant соответствует variable+readonly; port — variable+port (направление
добавляется отдельно); enumMember использует цвет constant, без readonly.
Приоритет цвета: port, readonly, затем token type; declaration не меняет цвет.
Неизвестные modifiers игнорируются, fallback порта/константы — variable.

## Реализация и границы

Глобальные наборы имён удалены. Тип и declaration берутся из точного диапазона
AST usages и вида конкретного символа. Параметры модели/функции — parameter,
const — variable+readonly; направление порта связано с позицией его объявления.
Проверены локальное затенение параметра и одноимённые функции/переменные/порты
разных моделей. struct, enum и type alias — type, модели/состояния — class.

Небольшие syntax_refs добавлены в общий обход AST только для подсветки:
контекст модельного выражения и известный builtin-call. Они не создают usages,
не удаляют unresolved, не меняют полноту и поведение rename/references/definition.
Проверки существующего usages, включая корпус примеров, прошли без правки эталонов.

В исходном макете769 `debug` уже был function. Начальный контракт оставлял
неизвестные builtin нейтральными; итог уточняет границу: вызов из существующего
`semantic::builtin::builtin_function` registry — function, а неизвестный вызов —
variable. Имена встроенных функций не скопированы в UI/подсветку. Проверены
`debug` как переменная и как вызов, неизвестный `missing()`, специальный `S(Model)`.

Выборочный импорт без чтения чужого файла сохраняет неизвестный вид — variable;
позиция типа остаётся type. Alias импорта модели и его использование — class.
Валидный импорт модели из соседнего файла проверен настоящим CLI. Проба `import`
в RPC проверяет однофайловые позиции неизвестных внешних символов, не линковку.
Если parse всего файла не удался, идентификаторы — variable без modifiers,
включая имя `bit` у переменной. Лексические роли сохраняются. Частичная AST
с узлом ошибки не обещает семантику за пределами известных вхождений.

Затронутые Rust-модули: `lsp/semantic_tokens.rs` и его новые unit-тесты,
`lsp/keywords.rs` (append-only legend), `lsp/capabilities.rs` (объявление modifiers),
`lsp/mod.rs` (реэкспорт), `semantic/usages/mod.rs` (отдельный syntax_refs),
`semantic/usages/walk.rs` (позиционные подсказки модели/builtin).
Модули goto/rename/references/workspace не правились.

## TDD и реальные проверки

Сценарии: различать роль объявления/использования, сохранять области имён,
показывать точные типы и честно деградировать при импорте/наборе текста.
Эталоны из прежних файлов tests/ не менялись. Новые исполняемые unit-тесты
подключены непосредственно к модулю semantic_tokens.

| Проверка / фактическая команда | Код | Результат |
|---|---|---|
| `cargo test --offline --locked -p takt-lang --features lsp --lib lsp::semantic_tokens::tests::contract_` на прежней реализации | 101 | 6 настоящих RED: parameter/modifiers, порт, scope, struct, импорт, incomplete |
| Та же первоначальная шестёрка после реализации | 0 | 6 GREEN |
| `cargo test --offline --locked -p takt-lang --features lsp --lib contract_builtin_calls` до registry-уточнения | 101 | debug-call variable вместо function |
| `cargo test --offline --locked -p takt-lang --features lsp --lib contract_state_of_model_builtin` до уточнения S | 101 | S(Model) variable вместо function |
| `cargo test --offline --locked -p takt-lang --features lsp --lib lsp::` | 0 | 69 PASS, включая 12 контрактных тестов |
| `cargo test --offline --locked -p takt-lang --features lsp --lib semantic::usages::tests::` | 0 | 10 PASS, включая examples_corpus_is_fully_covered |
| `python3 scripts/check-syntax-palettes.py` | 0 | Точные палитры, default c, 72 пары ≥4,881:1 |
| `cargo build --offline --locked -p takt-lang --features lsp --bin takt-lsp --bin taktc` | 0 | Свежие локальные LSP/CLI |
| `target/precheck/debug/taktc compile docs/measurements/takt-771/main.takt -o /tmp/takt-771-cli` | 0 | Импорт Demo из roles.takt; штатное CC-024 о debug в C |
| `python3 docs/measurements/takt-771/probe-lsp.py` | 0 | Настоящие initialize/didOpen/semanticTokens JSON-RPC; точные обе легенды |
| `cargo build --offline --locked -p takt-wasm --target wasm32-unknown-unknown` | 0 | Свежий локальный WASM |
| `node docs/measurements/takt-771/probe-wasm.cjs` | 0 | Все 151 токен и token_types побитово равны реальному LSP |
| `cargo clippy --offline --locked -p takt-lang --features lsp --lib --tests -- -D warnings` | 0 | Без предупреждений |
| `cargo fmt --all -- --check` | 0 | Формат соблюдён |

[Первый RED](takt-771/red.txt), [builtin RED](takt-771/builtin-red.txt),
[S(Model) RED](takt-771/stateof-red.txt), [GREEN LSP](takt-771/lsp-tests.txt),
[usages](takt-771/usages-tests.txt), [RPC токены](takt-771/lsp-probes.json),
[WASM parity и SHA256 бинарника](takt-771/wasm-parity.json).

Checkpoint RED: `6d6ac792fa110e8320368df89941bf5b597fe635`.
Основной GREEN: `78ef86ea2743f781cbefdabe17fe93e4f6fb116a`.
Уточнение S(Model): RED `732f93af1ff16c25bdc76ec154ef0aaa50c80c62`,
GREEN `4feff9eda9e69f4ada10aae5097b01cf376bd4c2`.
Логи сохраняют RED/GREEN после возможного squash у координатора.
Числовое покрытие не измерялось: cargo-llvm-cov/llvm-cov отсутствуют;
порог80% не объявляется достигнутым. Здесь гарантированы конкретные сценарии,
а не процент покрытия всего крейта.

## Точные роли общего примера

| Текст | Объявление | Использование |
|---|---|---|
| step, value | parameter + declaration | parameter |
| LIMIT | variable + declaration + readonly (3) | variable + readonly (2) |
| sensor | variable + declaration + port + input (13) | variable + port + input (12) |
| valve | variable + declaration + port + output (21) | variable + port + output (20) |
| bus | variable + declaration + port + inout (37) | variable + port + inout (36) |
| clamp | function + declaration | function |
| Level | type + declaration | type |
| debug | — | function (registry) |

## Ограничения и передача

Изменены общий Rust LSP/semantic metadata, asset, его валидатор и документация.
WASM payload/исходники моста не менялись: те же пятёрки уже включают bitset;
имена modifiers web берёт из asset. UI/static, сервер, IntelliJ/Zed, версии/lock,
пользовательские настройки и сторонний install-rustrover-plugin.sh не затронуты.
До выкладки нужна отдельно подготовленная новая package/WASM версия:
0.65 опубликована immutable. Язык остаётся0.19.0.

Полный precheck, make check, общие conformance и стенд не запускались;
никаких SSH, Docker, БД, миграций, merge/push/выкатки. Commit hooks отключены
на собственных коммитах, чтобы не запускать запрещённые полные ворота.

Автоматическая проверка отклонила сообщение в чат координатора из-за отсутствия
признанного прямого разрешения; обхода и повторной отправки не было.
Точный контракт и стабильный SHA переданы в commentary этого чата.
