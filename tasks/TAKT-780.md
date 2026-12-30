---
okf_version: 0.2
format: 2
type: Task
key: TAKT-780
list: ТАКТ
title: Синхронизировать производные webview-ресурсы IntelliJ после web-палитр
status: test
priority: none
kind: BUG
parent: TAKT-770
author: pastor
model: gpt-6.2
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:37:23Z
published: 2026-12-01T16:37:23Z
created: 2026-12-01T12:14:02Z
updated: 2026-12-01T16:37:23Z
anal:
  project: 22
  id: 2057
  version: 7
checksum: sha256:af6c6cf489580edf0e6083de6f02cbb67b55460ff92f792c20896485ab52006a
---

## Что не так
Вторые полные ворота остановились на test-check-plugin-webview.sh: W0 «согласованное дерево отвергнуто». Проверка координатора на770d8e11 независимо выявила четыре разошедшихся производных ресурса IntelliJ: app.css, i18n/en.json, i18n/ru.json, scheme-settings.js. Web-палитры изменили owning web/static, но снимок ресурсов схемы в плагине не пересобран.

## Как воспроизвести
python3 scripts/check-plugin-webview.py на точном770d8e114fdd6bedc55d894cd209e41e4c624341 → exit1, четыре названных расхождения. test-check-plugin-webview.sh вызывает этот checker для W0; сырой fail второй роли будет в docs/measurements/takt-770-release-gates-2.*.

## След
scripts/build-plugin-webview.py — единственный штатный генератор, строит достижимый граф от scheme-host-boot.js, CSS/шрифты/словари. check-plugin-webview.py сравнивает фактические файлы побайтно; self-test W0–W4 проверяет исходное дерево, ручную правку, пропажу, лишний файл и восстановление. Проверки не ослаблять.

## Что сделать
Штатно пересоздать производные extensions/intellij-takt/src/main/resources/webview из текущего owning web/static, проверить точный diff/идемпотентность и включение в JAR/ZIP. Не редактировать производные руками. Не менять checker/self-test/precheck, generator без доказанного дополнительного дефекта, web-source/палитры/схемы/Rust/nativeсемантику/версии/lock и чужойустановщик. Не исправлять JCEF/definition768. Сохранить пользовательскиеIDE/профили.

## Где посмотреть глазами
Пользовательский дизайн не меняется этой синхронизацией. Отчёт docs/measurements/takt-780-plugin-webview-sync.md с точными четырьмя расхождениями, генерацией, контрольными суммами JAR/ZIP и результатами; не заявлять рабочую Takt Scheme при прежнем дефекте768.

## Готово, когда
Штатная генерация идемпотентна; checker и W0–W4 дают0, отрицательные мутации действительно ловятся; полный затронутый web-набор и plugin test/buildPlugin проходят, ZIP содержит свежие ресурсы и canonical palette. Исполнитель не меняет продуктовые источники ради зелёных ворот. Явныйкоммит/PROTOCOL/CONTEXT/comment/ready, staged/base..HEADdiff0. Полный precheck/make check, стенд/SSH/выкатку не выполнять. Новый выкатчик повторит весь выпуск после779/780.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-780-plugin-webview-sync.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-780-plugin-webview-sync.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-780 — синхронизация производных webview

## Исходная база и RED

1 декабря 2026. Отдельный worktree `/Users/pastor/.codex/worktrees/f092/Takt`,
ветка `codex/takt-780`, точная база `770d8e114fdd6bedc55d894cd209e41e4c624341`.
Задача2057 взята в work. Прочитаны AGENTS/RTK, rules/skills agent22,
полные R80/R84/S45, builder/checker/selftest и контракт `gatelib.py`.

`python3 scripts/check-plugin-webview.py` → **1** до генерации:

```text
  ОШИБКА: ресурсы панели плагина разошлись со страницей:
    разошёлся со страницей: app.css
    разошёлся со страницей: i18n/en.json
    разошёлся со страницей: i18n/ru.json
    разошёлся со страницей: scheme-settings.js
  Пересоберите: scripts/build-plugin-webview.py
```

`bash scripts/test-check-plugin-webview.sh` → **1** до генерации:

```text
Проба проверки ресурсов панели плагина...
  ПРОВАЛ: W0 согласованное дерево отвергнуто
```

## Предварительная штатная генерация

`python3 scripts/build-plugin-webview.py` → **0**, 21 файл.
Изменены ровно app.css, i18n/en.json, i18n/ru.json, scheme-settings.js;
производные вручную не редактировались. Повторная генерация даёт идентичный
`git diff --binary` (`cmp` → **0**).

Checker → **0**, фактически разобрано21, граница10. W0–W4 → **0**:
согласованное дерево принимается; ручная правка app.css, удаление panels.js
и лишний stray.js отклоняются; восстановленное дерево принимается.
Нижняя граница и формат входов не менялись.

Это предварительные байты исходной базы. Окончательная синхронизация,
полный check-web и Gradle/JAR/ZIP фиксируются после включения согласованного
координатором SHA TAKT-779. Ready до этого не выполняется.

Предварительные SHA256:

```text
7c696cfbf59569e5f6a6b9b4980c13ac0e3bda138fbf01f8c51fb90feef90755  app.css
2614ab46663c9ad3edd6f43ff0ec8688e734df24ae6a06519e51a3671541d64f  i18n/en.json
e1e39c02bb45e3a14510abceb8567c1d493e694e85a18be168c5deff91677275  i18n/ru.json
bd02ee017b3c53d4e2b151c96d9bf2d12cfb3dd22eb1de16ca2bfe180d6f6780  scheme-settings.js
```

## Границы результата

Нативный UI и работоспособность Takt Scheme этой сверкой не доказаны;
прежний дефект TAKT-768 не исправлялся. Полный precheck/make check,
стенд/SSH, выкатка, merge в main/v2 и push не выполнялись.
Продуктовые источники, генератор, checker/selftest, версии и lock не менялись.

## Предварительные проверки (до зависимости)

Свежие модули ядра и экспорта собраны из исходной базы в своём
`/private/tmp/takt-780-target`, offline/locked, последовательно jobs2:

```sh
CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=/private/tmp/takt-780-target cargo build --offline --locked -j 2 -p takt-wasm --profile wasm --target wasm32-unknown-unknown
CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=/private/tmp/takt-780-target cargo build --offline --locked -j 2 -p takt-wasm-export --profile wasm --target wasm32-unknown-unknown
```

Обе команды → **0**. Runtime `Bridge.version()` сообщает
`language: 0.19.0`, `takt_lang: 0.66.0`, ok=true.
Предварительный strict check-web → **0**,195/195, пропусков0;
предварительный Gradle test/buildPlugin → **0**,117/117, отказов/ошибок/пропусков0.
ZIP `68e1336778e1a688e0a6d48bb759fb35eda65f4d2892928de3642574ec44fd20`,
вложенный JAR `b6adedc15d802fd316e9e9b20c415f0941dc64d76cfc53e331ed58af9b5ddc8c`.
В них21/21 webview и канонический asset совпали. Эти артефакты **не финальные**.
Исходный RED/генерация зафиксированы отдельным `c2e66df0267ee6d980d69303061900ac05fb3027`.

## Окончательная зависимость и генерация

По указанию координатора после независимой проверки779 и781 включён точный
`439325c1a861a992cd383a95f63bea574c52bd1f` через merge
`0085615e21b6348277ac1a7c24a8eebf2e07e159`. Конфликтов нет.
Обе журнальные записи и оба архива fail-прогонов сохранены без изменения.
До генерации checker → **1**, теперь разошлись только en/ru словари:
это подтверждает, почему предварительный срез нельзя было сдать.

`python3 scripts/build-plugin-webview.py` → **0**,21 файл;
`python3 scripts/check-plugin-webview.py` → **0**, разобрано21 при границе10;
`bash scripts/test-check-plugin-webview.sh` → **0**, W0–W4 полностью.
Повторная генерация → **0**, два `git diff --binary` побайтно совпали (`cmp` → **0**).
На шаге после merge добавились ровно6 строк в каждом из двух словарей.
По сравнению с окончательной зависимостью изменены прежние4 производных файла;
новых модулей в достижимом графе схемы не появилось.

Формат входов проверен чтением контракта `require_input` и
`python3 scripts/check-gate-inputs.py` → **0**:
разобрано48 проверок, долг0/потолок0, исключений5. Ослаблений/новых исключений нет.

## Окончательные проверки и упаковка

```sh
PRECHECK_STRICT=1 CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=/private/tmp/takt-780-target bash scripts/check-web.sh
# cwd: extensions/intellij-takt
JAVA_HOME=/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home GRADLE_USER_HOME=/private/tmp/takt-773-gradle ./gradlew --offline --no-daemon --max-workers=2 test buildPlugin
```

Обе команды → **0**. Полный web: **219/219**, fail/cancelled/skipped/todo0.
Gradle: **BUILD SUCCESSFUL**,117 тестов, failures/errors/skipped0.
Проверены XML всех тестовых наборов; в финальном прогоне задача `:test` выполнена.
JDK21 взят из согласованной IC2024.2.5 через внешний Gradle toolchain config,
foojay1.0.0 в init.d, auto-download=false; build-файлы проекта не менялись.
Первая попытка Gradle в sandbox не стартовала из-за localhost lock socket;
разрешённый запуск вне sandbox дал0, продукт не менялся ради окружения.

Rust/Cargo/.cargo и build-web.sh между исходной базой и окончательной
зависимостью побайтно неизменны (`git diff --exit-code` → **0**),
поэтому финальный219 использовал собственные свежесобранные модули без копирования
из чужих деревьев. SHA256:

```text
19e1513bc030d140163a1582bbcc9ffc4273ab3f685769553a72cdd68a325ee5  takt_wasm.wasm
3c504bac975e4f88f3c935bb693d6c164c1b45a64fa3f545e2a577066ce9b9ab  takt_wasm_export.wasm
```

Финальный ZIP:
`extensions/intellij-takt/build/distributions/intellij-takt-0.8.0.zip`.
Вложенный основной JAR: `intellij-takt/lib/intellij-takt-0.8.0.jar`;
рядом в ZIP присутствует searchableOptions JAR. Проверены descriptor
`META-INF/plugin.xml` и классы плагина; все21 пути webview и каждый байт
совпали с окончательной генерацией, лишних webview-файлов нет.
`takt/syntax-palettes.json` побайтно равен `editor/syntax-palettes.json`.

```text
4c320414eeebe701daa8f9985f8b163b1ca6a469d3e9c537d03e3fe359564a80  intellij-takt-0.8.0.zip
90b4ab78a508509c91975966c0ce3ffb5a30605c30c0cd10b6ae3d57efa22269  intellij-takt-0.8.0.jar
e8717bf1ac21f7c7148aaa9f39634a72b0098890169124e55d722096916d0013  takt/syntax-palettes.json
```

Окончательные SHA256 ресурсов (те же байты внутри JAR):

```text
7c696cfbf59569e5f6a6b9b4980c13ac0e3bda138fbf01f8c51fb90feef90755  app.css
75fcc4d4c6003406f3e2fa9998df8bed7c5b82037637611a4b8b5b6c91d9c438  execution.js
f189671ba3755e334ed81f49659d257e778f97cd39fe11a8e48d834c3af85f00  font/FiraCode-Regular.woff2
1dc26eac873726ad99c8c91b8dcecfb5a501ae11a9fa56773a80f1d37e65a7de  font/GOST2.304-81TypeA-Slanted.woff2
1d41e10031ab125302780a05ec4c91d218e47db0c7e37cf315cce5e608cdc25c  font/OFL-FiraCode.txt
20e347e1d23ff1aad7b58ea07b62d9cf505ef9bc73b412356f81703232a5b4f7  font/OFL-GOST.txt
eefb44adc4cc6db1001c845b31f9ad8ed6f21a135753aa1657b627c20095ac22  font/README.md
abf03e169b8bd52f0ae881b942ee29a94775972701c51a75ef2a6f09b1f74cc4  i18n.js
c2833586b38fe768459d661aba52e6076d48a52cc2e52fd5635c639a7d6b7278  i18n/en.json
666cde9ae82bf368915a7485680abd2e4cfa84b5073f57c3728f01b497fc9251  i18n/ru.json
38465e4e7c2acd0169df316473be5f75426775f4fcbabe513a70c5df9ab3bcdc  layout.js
ebe8c8abfb2ba531a74ca558497c936c9e7b6dc310c4d3312d5a144e8ec76445  legend.js
02ce48e5ad4656789ee00c6afa2e8b490884723d880fb0c3f45cd6308584c769  panels.js
936e72fc850658f3b3755c8b19cdc9119c3dfa7623e0c071b4299f4209b7de1d  scheme-geometry.js
2c4fa71e743437105f9b214b801d45c8bf7ad7dec47a2f1f501f9fdae79b736a  scheme-host-boot.js
518ba449d77b69f25cfa124c2ac681a4eb5766c9d573e323576b2923f19a0829  scheme-host.html
50035255bb056edec699b8997989f824c1366e5fe9a61c4b2c13122ed5f357c6  scheme-host.js
4b51464b1b1337d076da68ba7851ea61764f3b07c86e6046641cd3e66c35d3bd  scheme-run.js
bd02ee017b3c53d4e2b151c96d9bf2d12cfb3dd22eb1de16ca2bfe180d6f6780  scheme-settings.js
68983b6cbad6acdcb168197879a92b9ab670006dc498530ca0bd4c31e920cd00  scheme.js
35ccef567f1cdc771e4a5657727aaa7ebbb651a5c81c13266bdeeaf3cba5c759  tip.js
```

Сырые журналы и JSON проверки упаковки сохранены локально в
`/private/tmp/takt-780-evidence/`: base-checker.log/base-selftest.log,
preliminary-*.log, wasm-core.log/wasm-export.log, merged-before-generation.log,
final-generator*.log/final-checker.log/final-selftest.log/final-web.log,
final-gradle.log/final-gate-inputs.log/final-package.json.
Эта директория временная; основные результаты и контрольные суммы сохранены выше.

## Проверка границ diff и сдача

По сравнению с согласованным `439325c1` собственные изменения ограничены4
производными файлами, этим отчётом и добавленными записями PROTOCOL/CONTEXT.
Сравнение web/scripts/editor/Rust/Kotlin/Cargo/CHANGES с зависимостью → **0**.
`git diff --check` для рабочего, staged и base..HEAD → **0**.
Содержимое staged проверено по путям и diff; оба архива прежних ворот и
журнальные блоки779/781 сохранены. После финального коммита дерево проверяется на чистоту.
Сдача только ready; merge/push в main/v2, полный precheck и выкатка — отдельная роль.
Работа Takt Scheme/нативный UI и исправление768 не заявляются.

Документные проверки: `python3 scripts/check-links.py` → **0** (794 ссылки),
`python3 scripts/check-docs-style.py` → **0** (138 документов).

## Отчёт

Прочитан финальный отчёт780: JAR21webview/canonical asset и117тестов — предыдущие роли, сохранённые объединёнными воротами8. Новый UI публичного web прошёл. Своего native/JCEF запуска нет; Scheme768 не заявляется. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T16:00:11Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:51:16Z

Проверка: python3 scripts/check-plugin-webview.py; bash scripts/test-check-plugin-webview.sh; в extensions/intellij-takt ./gradlew --offline --no-daemon --max-workers=2 test buildPlugin --rerun-tasks. Ожидается checker21, W0–W4,117 тестов без failures/errors/skipped. ZIP build/distributions/intellij-takt-0.8.0.zip содержит21 точный webview-файл и editor/syntax-palettes.json. Независимый сырой Gradle-лог /private/tmp/takt-780-coordinator-gradle.log. Изменения установщика пользователя не затронуты.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:41:08Z

Штатно синхронизированы4 производных webview, без ручных правок. База770d8e114fdd6bedc55d894cd209e41e4c624341; исходный RED checker1/W0=1 сохранён c2e66df. Зависимость779+781 точного439325c1a861a992cd383a95f63bea574c52bd1f включена merge0085615e без конфликтов. Финальный коммит23e753e6b6be6b9a22f97686130db1bcb8356b57, ветка codex/takt-780, cwd /Users/pastor/.codex/worktrees/f092/Takt, дерево чистое.

Финально: generator0/checker21=0/W0–W4=0/идемпотентность cmp0; входы48/долг0; PRECHECK_STRICT=1 check-web219/219 skip0; Gradle --offline --no-daemon --max-workers=2 test buildPlugin0,117tests/fail/error/skip0. Свои fresh WASM0.66/lang0.19 offline/locked jobs2; Rust между базами неизменен. ZIP/JAR:21/21 webview, descriptor/classes и canonical palette побайтно проверены. ZIP sha256 4c320414eeebe701daa8f9985f8b163b1ca6a469d3e9c537d03e3fe359564a80; JAR90b4ab78a508509c91975966c0ce3ffb5a30605c30c0cd10b6ae3d57efa22269.

Отчёт docs/measurements/takt-780-plugin-webview-sync.md: RED, предварительные/окончательные команды/коды/SHA. PROTOCOL/CONTEXT дополнены; оба журнала/архива fail gates сохранены. links/style0; рабочий/staged/base..HEAD --check0. Относительно439325c1 только4 производных+3doc. Источникиweb/Rust/Kotlin/палитры/генератор/проверки/версии/lock не менялись. НативнаяScheme/768 не объявляются исправленными. Полныеворота/стенд/выкатка/main-v2 merge-push не выполнялись.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:17:19Z

Исходный RED на точном770d8e114fdd6bedc55d894cd209e41e4c624341 подтверждён: checker1, W0=1; четыре расхождения app.css, i18n/en.json, i18n/ru.json, scheme-settings.js. Штатная генерация21 файлов → checker0/W0–W4=0; повторный git diff --binary побайтно совпал. Предварительный коммит c2e66df (производные + отчёт с RED), codex/takt-780 в f092/Takt. Предварительный Gradle test/buildPlugin0; собственная WASM-сборка продолжается. Окончательные байты/упаковка и ready ждут согласованного координатором SHA779; продуктовые источники и проверки не менялись.
