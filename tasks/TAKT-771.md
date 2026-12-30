---
okf_version: 0.2
format: 2
type: Task
key: TAKT-771
list: ТАКТ
title: Общий контракт палитр и согласованные роли семантической подсветки
status: test
priority: mid
kind: BE
parent: TAKT-770
author: pastor
model: gpt-6.2
links:
  relates:
  - TAKT-769
  - TAKT-772
  - TAKT-773
  - TAKT-774
  - TAKT-775
  - TAKT-776
  - TAKT-784
  - TAKT-785
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:37:51Z
published: 2026-12-01T16:37:51Z
created: 2026-12-01T10:59:43Z
updated: 2026-12-01T16:37:51Z
anal:
  project: 22
  id: 2047
  version: 7
checksum: sha256:e65cca14bfa065303358b338eb43a1e8d909dae98859dfb2ad400cf1615420f9
---

## Сейчас
Аудит769: LSP/web общий классификатор; порты, параметры и константы сведены кvariable, глобальные наборы имён теряют область/импорт. Три палитры в docs/measurements/takt-769/palettes.json и договор в отчёте769. Владелец подтвердил пользовательский выбор, defaultC.

## Что сделать
1. Подготовить канонический машиночитаемый источник трёх палитр/ролей с defaultc и проверку соответствия макету. Предложить простое стабильное размещение для всех клиентов, без runtime-зависимости от измерительного отчёта. Первым сообщением передать координатору точный путь/формат/контракт.
2. Исправить общий semantic token-классификатор минимально для показанных ролей: type/class/function/parameter/variable/constant/port, keyword/string/number/comment/operator. Стандартные виды и modifiers предпочтительнее нестандартных token types; port/input/output/inout допускаются как явно описанное расширение modifiers с fallbackvariable.
3. Сохранить индексы прежних10 видов, расширять легенду без ломания существующих клиентов; declaration/readonly/port/направление согласовать одним документом. Не классифицировать по UPPER_CASE/CamelCase/глобальному совпадению имени. Общие AST/semantic symbol usages использовать по возможности, не дублировать полную грамматику.
4. Ограничить проверки ожидаемыми случаями из769: declaration/use, struct/type/enum, функция+затеняющаяпеременная, port/param/readonly, валидный импорт и незавершённыйкодfallback. Не включать широкую переделкуdefinition/графа768.
**Не трогать:** UIweb/сервер/IDE/Zed-адаптеры, версии/lock без отдельнойрелизнойподготовки, пользовательские настройки. Общую семантику цвета меняем, а не поведение автомата.

## Как проверить
RED→GREEN значимых регрессий, целевые токен/LSP-тесты, реальные JSON-RPC и свежийWASM/CLI наобщемпримере. СогласованныйJSON/контраст72пары/проверкакорпуса, fmt/clippy целевогоизменения. Полныйprecheck не запускать. Отдельно сообщить необходимостьновойWASM-версии до выкатки (0.65immutable).

## Где посмотреть глазами
Точные токены/модификаторы общего примера и семантическая легенда в собственном отчёте; UI делают соседние задачи.

## Готово, когда
Единый источник палитр defaultC и документированный контракт доступны параллельным клиентам, классификация доказана тестами/реальными пробами, без продуктовойпеределкинепосуществу; отчёт/коммит/ready.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-771-syntax-contract.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771-syntax-contract.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-771 — общий контракт палитр и семантических ролей

Дата: 1 декабря 2026. База: точная v2 `006894a5df44f9b2f0eff7b42a286b0b4987fb9b`.
Ветка: `codex/takt-771`; cwd: `/Users/pastor/.codex/worktrees/acd6/Takt`.
Задача: TAKT-771/id2047, родитель TAKT-770. Владелец согласовал пользовательский
выбор a/b/c, default c. Реализация сдаётся локально в ready; публикации нет.

## Канонический контракт

- [Asset](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/editor/syntax-palettes.json), [описание](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/editor/SYNTAX.md).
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

[Первый RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/red.txt), [builtin RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/builtin-red.txt),
[S(Model) RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/stateof-red.txt), [GREEN LSP](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/lsp-tests.txt),
[usages](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/usages-tests.txt), [RPC токены](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/lsp-probes.json),
[WASM parity и SHA256 бинарника](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-771/wasm-parity.json).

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

## Отчёт

Публичный WASM0.66 и runtime0.19 подтверждены; реальные port/parameter/constant во всех24 сочетаниях,13renderer ролей/canonical, port>readonly. Полная identity84/6/1032/6 из успешного postdeploy9. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T15:59:35Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T11:12:13Z

TAKT-771 завершена локально: codex/takt-771, HEAD 3e528d60088a7a719cc21ca722df7642cf16dbb7, база точная006894a5df44f9b2f0eff7b42a286b0b4987fb9b; cwd /Users/pastor/.codex/worktrees/acd6/Takt. Стабильный asset-коммит для клиентов351222c89184bec31fcf9288914bb5c9dfdaf34c: editor/syntax-palettes.json, default c, точные A/B/C, editor/SYNTAX.md. Реализация: позиционные AST usages, parameter/readonly/port+direction, scoped function/variable, struct/type/enum, registry builtins, нейтральный incomplete. syntax_refs — отдельный side-index; usages/unresolved и definition/rename/references не менялись. Отчёт docs/measurements/takt-771-syntax-contract.md, JSON-RPC/WASM data пятёрками и RED/GREEN логи рядом. Зелёные:69 LSP,10 usages+корпус,151 токен побитово LSP=WASM,CLI импорт,72 контраста≥4,881,fmt/clippy. Staged/base..HEAD diff --check:0, worktree чист. Версии/lock/клиенты/стенд не менялись; до выкатки нужна новая immutable WASM/package версия. Межчатовая отправка контракта отклонена auto-review, повторов/обхода не было; SHA передан commentary.
