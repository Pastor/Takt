# TAKT-774 — личные палитры Zed

Дата: 1 декабря 2026. База `006894a5df44f9b2f0eff7b42a286b0b4987fb9b`,
ветка `codex/takt-774`. Общий asset TAKT-771 включён из неизменяемого
`351222c89184bec31fcf9288914bb5c9dfdaf34c` локальным cherry-pick `0405d1b8`.
Общий Rust, web, IntelliJ, версии языка/пакета и отслеживаемые lock не менялись.

Этот первоначальный срез дополнен завершённой
[визуальной проверкой и исправлениями](takt-774-visual.md). Описанные ниже
оставшиеся пункты относятся к первому этапу; актуальный статус приведён
в продолжении.

## Реализованный механизм

Установленный Zed: `1.30.2`, bundle `20261125.161922`, runtime сообщает
`1.30.2+stable.398.610ea4b8de1c6e887f03563f067278002f41256e`.
Проверены официальные исходники тега `v1.30.2`, а не предположение о settings key.

- [Semantic tokens](https://zed.dev/docs/semantic-tokens): per-language режим,
  языковые rules и приоритет пользовательских правил.
- [Языковые расширения](https://zed.dev/docs/extensions/languages): язык в пакете.
- [SemanticTokenRule и SettingsProfile](https://github.com/zed-industries/zed/blob/v1.30.2/crates/settings_content/src/project.rs#L362):
  поля rule не имеют выбора appearance; языкового селектора в пользовательском
  global rule нет. Структура profiles находится в
  [settings_content.rs](https://github.com/zed-industries/zed/blob/v1.30.2/crates/settings_content/src/settings_content.rs#L488).
- [Загрузка language rules](https://github.com/zed-industries/zed/blob/v1.30.2/crates/extension_host/src/extension_host.rs#L1630)
  читает `languages/takt/semantic_token_rules.json` настоящим consumer.
- [convert_token](https://github.com/zed-industries/zed/blob/v1.30.2/crates/editor/src/semantic_tokens.rs#L410)
  ищет первый имеющийся style; пользовательское правило имеет старший приоритет.
- [Theme overrides](https://github.com/zed-industries/zed/blob/v1.30.2/crates/theme_settings/src/settings.rs#L525)
  выбираются по точному имени действующей темы; syntax map принимает собственные
  имена через [SyntaxTheme::merge](https://github.com/zed-industries/zed/blob/v1.30.2/crates/syntax_theme/src/syntax_theme.rs#L105).
  Settings merge рекурсивный, сохраняет другие entries maps:
  [MergeFrom](https://github.com/zed-industries/zed/blob/v1.30.2/crates/settings_content/src/merge_from.rs#L89).
- [Native selector](https://github.com/zed-industries/zed/blob/v1.30.2/crates/settings_profile_selector/src/settings_profile_selector.rs#L133)
  хранит выбор в GPUI global, `confirm` не пишет файл. Сам selector временный.
  Это прямо отражено в README и сообщении установщика.

Mapping задаётся **только расширением языка Takt**: `takt.keyword`, `takt.port`
и остальные роли, затем стандартные fallback-стили темы. Port проверяется раньше
readonly; enumMember получает constant, parameter — отдельный стиль; class жирный.
У порта сплошное подчёркивание: пунктир недоступен в native rule; это граница
проверенного механизма Zed. Неизвестные modifiers не мешают совпадению обязательных modifiers.

Владелец через координатора согласовал личные пресеты с установщиком. Установщик
`scripts/palettes.py` принимает только явный путь, применяет C по умолчанию,
записывает A/B/C в `profiles` с `base:user`. Постоянное переключение — повторный
запуск `--palette a|b|c`; временный просмотр — штатный selector. Выбор сохраняется
в theme overrides основного пользовательского файла. Установщик не меняет theme,
фон, стандартные syntax styles, global semantic rules или остальные языки.
Добавляемые цвета имеют только префикс `takt.`. Пользовательский explicit Takt
semantic mode сохраняется; при отсутствии добавляется full. При off цветов нет.

JSONC принимается, результат форматируется как JSON без комментариев; исходный
текст сохраняется в уникальной backup с исходными правами. Запись атомарная;
изменение исходника во время обработки отклоняется. Конфликт личного профиля
отклоняется до записи. Секреты/содержимое настроек не выводятся. Смена палитры
заменяет ручные цвета тех же `takt.*`; правила пользователя старше mapping и
не переписываются. Автоматического скрытого применения C при загрузке расширения
нет: C применяется только явным запуском установщика.

## Выполненные проверки

| Проверка | Реальная команда / результат |
|---|---|
| RED mapping | `python3 -m unittest discover -s extensions/zed-takt/tests`, код 1, две отсутствующие пакетные сущности; commit `091ddb23` |
| GREEN mapping / RED installer | та же команда: mapping GREEN, две installer проверки FAIL из-за отсутствующего скрипта; commit `b0145e5d` |
| GREEN installer | та же команда, код 0, **6 tests**: два отдельных settings, default C, A/B/C, повтор, JSONC, сохранение theme/Rust/user rules/explicit off, отказ до записи |
| Сборка | `cargo build --manifest-path extensions/zed-takt/Cargo.toml --target wasm32-wasip2 --offline`, код 0 |
| Реальный пакет | `extensions/zed-takt/scripts/package.sh /private/tmp/takt774-package-final`, код 0; release WASI2 component и resources |
| Синтаксис/пробелы | `bash -n extensions/zed-takt/scripts/package.sh`, `git diff --check`, код 0 |
| Покрытие smoke | Python `trace --count --summary --missing` для реального installer в своём profile: 117 строк, **84.6%**; это один smoke, не aggregate coverage subprocess-тестов |
| Native consumer | [пять случаев](takt-774/native-results.json): default C/dark, A/dark, A/restart, B/light, B/restart; два отдельных data/config; каждый отрисовал первый кадр и получил 80 LSP tokens |
| Контроль schema | [неверный token_modifiers](takt-774/schema-control.json) отклонён самим Zed; правильный файл загружен в пяти случаях без ошибок extension/schema |

Первый `wasm32-wasip1` успешно скомпилировался, но настоящий Zed отверг сырой модуль
как не-component. Это **не** считается рабочей сборкой. Исправлен target WASI2
по [официальному builder](https://github.com/zed-industries/zed/blob/v1.30.2/crates/extension/src/extension_builder.rs#L26).
`--offline` до получения зависимостей дал 101 на отсутствующем auditable-serde;
разрешённое получение из Cargo registry и последующие сборки прошли, tracked lock
не изменялся. Локальный Cargo.lock расширения игнорируется проектом исторически.

Свежий LSP предоставленного worktree771 первоначально работал, затем worktree был
удалён. Для воспроизводимости `git archive 3e528d60` извлечён в
`/private/tmp/takt774-lsp-source`, выполнено:

```sh
cargo build --manifest-path /private/tmp/takt774-lsp-source/Cargo.toml \
  -p takt-lang --bin takt-lsp --features lsp --offline \
  --target-dir /private/tmp/takt774-lsp-target
```

Код 0, 71 crate. [Native LSP результат](takt-774/native-tokens.json) содержит SHA256,
легенду, собственный текст и 80 декодированных токенов; 21 token имеет modifiers.
Это ответы на запросы **самого Zed**, перехваченные прозрачным stdio proxy, а не
synthetic payload. Версия LSP сообщает 0.65.0, происхождение — новый SHA771;
бинарник и пакет не опубликованы и не заменяют immutable 0.65 на сайте.

[Runner](takt-774/check-native.py), [proxy](takt-774/lsp-proxy.py),
[schema control](takt-774/check-schema.py), [macOS sandbox](takt-774/sandbox.sb)
сохраняют конкретные пути этой проверки; для повтора подготовить те же собственные
каталоги/пакет/LSP. Runner запускает и завершает только порождённые process groups.
Конфиги: `/private/tmp/takt774-runtime/one/config/settings.json` и `two/config/settings.json`.
Native после повторного старта запрашивал семантику, а файл сохранял выбранный HEX.
Измерения **не** извлекают рассчитанный цвет из внутреннего renderer.

## Границы и оставшаяся проверка

Для macOS одного `--user-data-dir` недостаточно: cache не перенаправляется, singleton
делится всеми stable-процессами. Использован официальный `ZED_STATELESS=1` плюс
custom data dir и macOS sandbox, запрещающий запись вне своих временных данных
и системного tmp. Общий пользовательский cache недоступен для записи; fallback
in-memory DB ожидаем. В пяти итоговых случаях дополнительно запрещены network и
securityd lookup. Ранний пробный запуск до ужесточения network имел обычные фоновые
обращения Zed; итоговые проверки полностью offline. Никаких изменений редактора
или пользовательских настроек/расширений не делалось.

CUA `getApp("dev.zed.Zed")` выбрал рабочий пользовательский процесс. API не даёт
явного выбора macOS PID или окна отдельного экземпляра. Действий в нём не было.
Поэтому **не проверены глазами**: фактические пиксельные цвета Takt и соседнего
языка, native selector, его временный preview и пользовательский override в
отрисовке. Снимков собственного редактора нет. Отрисованный первый кадр в log
не подменяет такую проверку. Stateless не доказывает persistence базы Zed;
здесь подтверждено сохранение настройки в файле между настоящими запусками.

Нужно безопасно направить CUA на собственный процесс либо провести визуальную
проверку отдельным исполнителем с подходящим native target. До неё задача остаётся
work: полнота UI-приёмки и ready не заявлены. Пересылка в чат координатора была
отклонена auto-review из-за отсутствия прямого разрешения; данные оставлены в
commentary и комментарии TAKT-774 без обхода отказа.

Полные precheck/make check, стенд, SSH, Docker, миграции, merge и push не выполнялись.
