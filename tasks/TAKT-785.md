---
okf_version: 0.2
format: 2
type: Task
key: TAKT-785
list: ТАКТ
title: Обновить временную web-фикстуру для генератора синтаксических палитр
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
  at: 2026-12-01T16:35:46Z
published: 2026-12-01T16:35:46Z
created: 2026-12-01T14:08:29Z
updated: 2026-12-01T16:35:46Z
anal:
  project: 22
  id: 2062
  version: 7
checksum: sha256:5c8a4954b2690ebf40c8c6351713f7bb03066bdd5b4a49d2cdb2fb8b89c772c8
---

## Что не так
Шестые полные ворота exactaf96a685ee969c0769e4d551c08f31113e15e1d6 завершились1 на самопроверкеweb B4: согласованная временнаяфикстура не содержит scripts/build-syntax-palettes.py. Доотказа4452Rustpassed/7ignored, свежаяWASMidentity84/6/1032/6 прошла. Выкаткинет.

## Как воспроизвести
Найти owningсамопроверку иB4по точному журналу шестойроли, docs/measurements/takt-770-release-gates-6.*; воспроизвести в своём дереве неизменённойбазы. Генераторпалитр включён в штатныйbuild-web, тесткопирует временныйнаборскриптов ипропускает новуюзависимость.

## След
ВB4 согласованное дерево отвергнуто из-за отсутствующего файла генератора во временномдереве. Отделить реальнуюцелостностьwebproduct от самодостаточностисамопроверки, ожиданиянеослаблять.

## Что сделать
Минимально исправить owningподготовкуфикстуры: включитьфактическинужныезависимости/asset штатногогенератора. Проверить весь selftest(положительныеиотрицательныеслучаи) иполныйзатронутыйwebchecker свежими собственнымиWASM. Не skip/ignored, неперехватыватьошибкугенераторакакsuccess, неослаблятьchecker/нижниеграницы/реестр/immutable. Продуктweb/Rust/палитры/версии/lock/IDE/установщикнетрогать. Еслинуженизменённыйконтракт илиневключённаяпалитра—фактыкоординатору.

## Где посмотреть глазами
Пользовательскийвиднеизменён. Отчёт docs/measurements/takt-785-web-selftest-fixture.md сRED/GREEN,всемиотрицательнымипробами икомандами.

## Готово, когда
Самопроверкавсехслучаевиполныйwebнабор0безskip; источникпродукта неизменён, diffграницы/комментарии/docsstyle/links0. PROTOCOL/CONTEXT/comment/ready,явныйкоммит/clean. Полныеprecheck/makecheck/стенднепроверять; новаярольпослепубликации.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-785-web-selftest-fixture.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785-web-selftest-fixture.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-785 — самодостаточная временная web-фикстура

1 декабря 2026. Задача TAKT-785/id2062, родитель TAKT-770.
Дерево `/Users/pastor/.codex/worktrees/3128/Takt`, ветка `codex/takt-785`
от точного `af96a685ee969c0769e4d551c08f31113e15e1d6`.
Прочитаны AGENTS/RTK и полные агентские правила/умение aNaL.
Применён ECC tdd-workflow; существующий тест задаёт проверяемое поведение.

## Причина и минимальная правка

Штатный `build-web.sh` безусловно вызывает `build-syntax-palettes.py`.
Он читает только `editor/syntax-palettes.json` и `web/static/app.css`, пишет
`syntax-colors.js` и блок CSS. Web-тест общего контракта также читает этот JSON.
Копия уже содержит всё `web/static`; добавлены только генератор и JSON.
`SYNTAX.md`, эталон `docs/measurements/takt-769/palettes.json` и остальное
дерево `editor` для этого пути не нужны и не копируются.

После восстановления входов обнаружилась связанная проблема самой B6:
она вставляла `--tok-macro` внутрь блока, который генератор заново записывает.
Мутация исчезала до проверки, и отрицательная проба принималась.
Теперь то же объявление роли добавляется отдельным правилом `:root` после
созданного блока. Сборщик сохраняет суффикс; сверка ролей видит лишнюю macro.
Checker, реестр, исключения, нижние границы и условие отказа B6 сохранены.

## Два исходных отказа

[Первый сырой RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/red.log) получен на неизменённом exact SHA:
`test-check-web.sh` завершился 1 на B4, Python не нашёл генератор в копии.
Исходные байты не нормализованы. SHA256:
`169ee84fc18fca2850a80b0b0e73b32e716a834131e977d513c9a6689ed8fd6a`.
Он сохранён локальным контрольным коммитом `d06ee280` до изменения скрипта.

[Второй сырой RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/red-b6.log.gz) получен после добавления входов:
B4/B1/B2/B3 прошли, затем код 1 и «B6 роль вне темы документа не поймана».
Это отдельное доказательство недействующей мутации, не первый отказ B4.

## Команды и результаты

Все сборки использовали собственный `CARGO_TARGET_DIR=$PWD/target/takt-785`,
`CARGO_BUILD_JOBS=2`; native и WASM выполнялись последовательно.

```sh
cargo build --locked --offline -p takt-lang -p takt-sim
PRECHECK_STRICT=1 CARGO_NET_OFFLINE=true bash scripts/check-wasm.sh
cargo test --locked --offline -p takt-lang --test targets \
  matrix_corpus_export_tests::matrix_corpus_is_exported_for_editor_plugins -- --exact
node scripts/check-wasm-identity.mjs \
  target/takt-785/wasm32-unknown-unknown/wasm/takt_wasm.wasm \
  target/takt-785/debug/taktc target/takt-785/debug/takt-sim \
  target/takt-785/wasm32-unknown-unknown/wasm/takt_wasm_export.wasm
PRECHECK_STRICT=1 bash scripts/test-check-web.sh
PRECHECK_STRICT=1 TAKT_HELP_REQUIRED=1 TAKT_BROTLI_REQUIRED=1 bash scripts/check-web.sh
```

Native и чистая сборка обоих WASM — 0. Штатный WASM-скрипт собирает ядро
и экспорт отдельными вызовами в новом `mktemp`-каталоге без incremental,
затем переносит проверенные файлы в собственный target. Ядро 3306 КиБ,
экспорт 4875 КиБ. Первая сверка до выгрузки матрицы: 84/6/0/6.
Первый короткий фильтр теста с `--exact` выбрал 0 тестов; он не засчитан.
Полное имя выполнило ровно 1 тест, 0 failed/ignored. После выгрузки корпуса
сверка тех же свежих модулей — 84 компиляции, 6 трасс, 1032 редакторских
входа, 6 экспортов, код 0.

Полный строгий web: 219/219, failed/skipped/cancelled/todo — 0.
Справка действительно собрана, предсжатие gzip и Brotli выполнено.
Сборщик не меняет отслеживаемые продуктовые файлы.

Полная самопроверка — код 0, все B1–B8 выполнены. B4 принимает согласованное
дерево. Отрицательные пробы действительно дают отказ и прежнюю диагностику:

| Проба | Проверяемая причина |
|---|---|
| B1 | отсутствующий `theme.css` назван |
| B2 | скрипт «не разбирается» |
| B3 | появился список «ключевых слов» |
| B6 | лишняя macro: «роли кода» |
| B7 | «состав» словаря |
| B8 | «мимо словаря» |
| B5 | без node мягкий режим — 0 с сообщением, строгий — отказ |

B5 намеренно проверяет политику пропуска, остальные пробы не пропускались.
[GREEN всего набора](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/green.log.gz),
[сохранность мутации после настоящего сборщика](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/mutation-survival.log.gz),
[полный строгий web после окончательной правки](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/web.log.gz),
[свежий WASM](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/wasm.log.gz),
[расширенная тождественность](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/identity-matrix.log.gz).

Проверки комментариев и стиля документов, их штатные самопроверки,
ссылки и их самопроверка, пределы модулей и их самопроверка — 0.
Нижние границы входов и их самопроверки, палитры и девять отрицательных
контролей — 0; долг/исключения не менялись.
`bash -n scripts/test-check-web.sh` и `git diff --check` — 0.
[Самопроверки](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/selfchecks.log.gz),
[контракты входов и палитр](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/contracts.log.gz),
[пределы модулей](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/module-size.log.gz),
[финальные проверки](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/final-checks.log.gz).


## Границы и доказательства

Меняется только подготовка/мутация временной фикстуры и документация.
Web/Rust/asset/палитры/версии/lock/IDE-профили/установщик сохранены.
Полные precheck/make check, стенд, SSH/Docker/SQL/миграции и выкатка
не выполнялись. Main/v2 merge/push, новые задачи/чаты/агенты не создавались.
Процент покрытия не измерялся: доказаны конкретные положительные и
отрицательные сценарии существующей самопроверки.

Сырые журналы сохранены gzip без обработки текста;
[опись SHA256](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-785/SHA256SUMS) содержит суммы сжатых журналов и бинарников.

## Отчёт

Fixture-only изменение: все B1–B8 и web219/219skip0 пройдены в единых strict gates8 exactf44. Собственный публичный UI/API QA прошёл, checker/тесты не менялись. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T16:00:27Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T14:20:59Z

Как проверить: CARGO_TARGET_DIR=<собственныйtarget> PRECHECK_STRICT=1 bash scripts/test-check-web.sh —B1–B8; затем PRECHECK_STRICT=1 TAKT_HELP_REQUIRED=1 TAKT_BROTLI_REQUIRED=1 bash scripts/check-web.sh —219/219 безskipped. Предварительно свежиеCLI/core/export, готоваясправка поштатномусборщику. Независимыесырыелоги: /private/tmp/takt-785-coordinator-selftest.log и ...-web.log. ПроверенаSHAописьотчёта. Ресурсыпродукта/палитры/версии/lockнеизменны.

### agent · gpt-6.2 · от pastor · 2026-12-01T14:17:17Z

Исправление готово в codex/takt-785, own worktree3128, exact base af96a685ee969c0769e4d551c08f31113e15e1d6. Исходный RED B4 сохранён побайтно (d06ee280). В копию добавлены только scripts/build-syntax-palettes.py и editor/syntax-palettes.json. Следующий отдельный RED выявил стирание B6 генератором; та же --tok-macro перенесена за generated-блок, сохранность мутации проверена настоящим builder. Checker/условие отказа/реестр/границы не менялись.

GREEN всех B1–B8, каждый отрицательный контроль отказал по прежней причине. Полный strict check-web после окончательной правки 219/219, skipped0, обязательные help+Brotli. Собственные fresh WASM identity84/6/1032/6; native/WASM последовательно jobs2. Comments/docs-style/selftests/links842/modulelimits/diff0; входные границы и палитры/selftests0.

GREEN commit 26878cd, отчёт docs/measurements/takt-785-web-selftest-fixture.md; оба RED, полные gzip-журналы и SHA256 в docs/measurements/takt-785/. Продукт/Rust/web/палитры/версии/lock/IDE/установщик сохранены. Полный precheck/make check/стенд не выполнялись, merge/push нет.
