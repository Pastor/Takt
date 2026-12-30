---
okf_version: 0.2
format: 2
type: Task
key: TAKT-772
list: ТАКТ
title: "Web: персональная настройка палитры A/B/C с default C"
status: test
priority: mid
kind: BE
parent: TAKT-770
author: pastor
model: gpt-6.2
links:
  relates:
  - TAKT-771
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:36:53Z
published: 2026-12-01T16:36:53Z
created: 2026-12-01T10:59:46Z
updated: 2026-12-01T16:36:53Z
anal:
  project: 22
  id: 2048
  version: 7
checksum: sha256:4bfa32cf2c0597dc01ac3af01603114f30605c0172eef1357d62dcefcfc5576a
---

## Сейчас
Web хранит многие UI-настройки вlocalStorage; палитры A/B/C пока только в макете769. Владелец требует персональный выбор defaultC.

## Что сделать
1. Добавить выбор A/B/C в существующие Настройки по дизайн-буку, с локализованными именами/описанием, defaultC. Светлая/тёмная тема выбирается независимо; применение сразу.
2. Сохранить выбранную палитру на уровне учётной записи пользователя через штатный API/схему, не в проекте и не в общем localStorageключе. Смена аккаунта должна сбрасывать видимый выбор к его значению/C; чужой кеш и отложенные ответы не применяются. Для анонимного режима явно отдельный fallbackC/локальное предпочтение, не переносить его в аккаунт молча.
3. Минимальная миграция/валидация толькоa/b/c, чтение/обновление только текущегоавторизованногопользователя; 401/невалидные значения/параллельные входы безопасны. Реальных данных стенда не менять, миграции только кодом.
4. Использовать канонические палитры и контракт общей подзадачи, переданный координатором; сохранить прежние роли до полученияконтракта, невыдумыватьсвоюлегенду. Обновить renderer модификаторов/рольparameter/port/readonly по согласованию. Контраст/подсветка кода, редактора сценария и прочих областейдолжны бытьпоследовательны, общую UIтему не перекрашивать.
**Не трогать:** общую Rustсемантику, IDEA/Zed, версииWASM/языка, чужиеизмененияустановщика, решения768.

## Как проверить
ЗначимыеRED/GREENна defaultC, все3палитры/2темы, двааккаунтаодинбраузер иновыйбраузер, login/logout/сменааккаунта/позднийответ, persistenceAPI, невалидныйвыбор/авторизация, сохранностьпрочихнастроек. Полный клиентский scripts/check-web.sh, затронутыесерверныемодули+интеграцияна своей UTF8/libc/ru_RU.UTF-8 PG, реальные локальные UI/API1440/375ru/en. Полныеворота/стендне запускать.

## Где посмотреть глазами
Настройки→Страница→Подсветка, изолированные локальные пользователи; снимки1440/375сразу3палитры, отчёт.

## Готово, когда
Все3палитры реально работают, defaultC и персональнаяpersistнаaccountдоказаны, двапользователяне влияютдругнадруга, тесты/локальнаяреальнаяUI/API проходят; явныйкоммит/отчёт/ready.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-772-user-syntax-palette.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772-user-syntax-palette.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-772 — персональная палитра веб-редактора

1 декабря 2026. Собственный worktree `/Users/pastor/.codex/worktrees/93a8/Takt`,
ветка `codex/takt-772`, исходная база `006894a5df44f9b2f0eff7b42a286b0b4987fb9b`.
Зависимость TAKT-771 `3e528d60088a7a719cc21ca722df7642cf16dbb7` включена merge
`1653dd36`; общий классификатор не менялся исполнителем772.

## Результат

В Настройки → Страница → Подсветка кода доступны A «Чертёжная»,
B «Графитовая», C «Медная» (умолчание). Смена сразу перекрашивает области
кода, не меняя тему/оболочку/другие настройки страницы. Названия и описания
локализованы ru/en; применены существующие `.set-step-plain`, `.tip`,
`radiogroup/radio` и `aria-checked`, общие размеры и перенос ступеней.
Персональные настройки сохраняются сразу, как другие настройки страницы;
«Отменить» относится к раскладке схемы.

`GET/PUT /api/me/syntax-palette` работает только с текущим аутентифицированным
пользователем. PUT принимает ровно `{syntax_palette: "a"|"b"|"c"}`; чужой id
и неизвестные поля не принимаются. Запросы параметризованы, токены/пароли
не записываются в отчёты. Отсутствующая/невалидная клиентская настройка — C.
Гость использует отдельный C; его значение не переносится в аккаунт.

Хранилище — колонка `users.syntax_palette`, NOT NULL DEFAULT 'c', CHECK a/b/c.
Штатный носитель миграций переводит 11→12; свежая схема и миграционная
дорога сравниваются существующим HTTP-тестом. Тест миграции также проверяет
существующего пользователя, повторную подготовку и отказ DB на invalid.
ALTER требует краткой блокировки users; постоянный DEFAULT не требует
перезаписи таблицы на современных PostgreSQL. Откат старого бинарника
ограничен штатной защитой версии схемы: он отвергнет12. Обратную ручную
миграцию не предлагается выполнять; восстановление — отдельная штатная
операция из согласованной копии/совместимого выпуска. На стенде ничего
не применялось.

Клиент не хранит палитру в общем localStorage. Смена сессии сбрасывает видимое
значение, повышает поколение запросов и читает account API. Старый GET,
поздний login/refresh и 401 прежнего аккаунта не применяют его предпочтение
и не повторяют запись с токеном следующего пользователя. Быстрые выборы
сохраняются последовательно; старые ещё не начатые записи отменяются при
смене сессии. Ошибка записи показывается и перечитывается account-значение.
Storage-событие соседней вкладки также перечитывает сессию/предпочтение.

## Цвета и семантика

Единственный источник — `editor/syntax-palettes.json`. Генератор
`scripts/build-syntax-palettes.py` упаковывает легенду/цвета в
`web/static/syntax-colors.js` и помеченный блок `app.css`; его вызывает
`build-web.sh` до вычисления отпечатка. Исторические заметки макета,
включая рекомендацию A, не попадают в продукт. Runtime не читает
`docs/measurements`. Бандл содержит все нужные ресурсы.

Bridge использует названия modifier bits из упакованного asset. Renderer:
variable+port → port, затем variable+readonly → constant,
enumMember → constant; parameter остаётся parameter. Declaration цвет
не меняет, неизвестные bits игнорируются. Старые токеновые ответы с нулевой
маской продолжают работать. Все области кода используют общие `.tok-*`.

Свежий WASM собран из включённой771 собственным `cargo build`,
а не взят из установленного/опубликованного пакета. Реальная модель
`web/tests/data/syntax-palette.takt` показывает в UI порты, параметры функции
и readonly. В браузере отдельно проверены все13 вариантов renderer по
каноническим RGB, включая port>readonly и enumMember, в каждой комбинации.

## Проверки и коды возврата

| Проверка | Результат |
|---|---|
| Клиентский RED: отсутствует модуль настройки | exit1, ERR_MODULE_NOT_FOUND |
| API mutation RED: временно отключён маршрут | exit101, 2 теста отказали (404 вместо401/нет defaultC) |
| `node --test web/tests/syntax-palette-tests.mjs` | exit0, 5 passed |
| `cargo test … --lib --test http --test syntax_palette -- --nocapture` | exit0, 61+16+2 passed, без пропусков |
| `cargo clippy … --all-targets --locked -- -D warnings` | exit0 |
| `cargo fmt --manifest-path web/server/Cargo.toml --check` | exit0 |
| `cargo build -p takt-wasm -p takt-wasm-export --profile wasm --target wasm32-unknown-unknown --locked` | exit0 |
| `scripts/check-web.sh` целиком | exit0, 191 passed, без пропусков |
| `scripts/build-web.sh` | exit0, свежий WASM, gzip+Brotli |
| `scripts/check-design.py` | exit0, 656 правил, 8 пар, 36 контролов |
| `scripts/check-scheme-fonts.py` | exit0 |
| `scripts/check-module-size.sh` | exit0, собственных новых превышений нет |
| `node web/tests/syntax-palette-browser.mjs` | exit0, настоящий UI/API, 24 комбинации, 0 pageerrors |
| staged и base..HEAD diff, `git diff --check` | проверены перед сдачей |

SQL-предусловие TAKT-763 выполнено до тестов: server/client UTF8,
provider c/libc, обе локали ru_RU.UTF-8; lower/ILIKE/русский FTS проходят.
База собственной установки — localhost:57772/takt772; UI/API — localhost:58772.
Тесты используют свои схемы/файлы, браузер создаёт собственных локальных
пользователей с одноразовыми учётными данными. Никакого стенда.

Первый запуск Cargo внутри sandbox не мог подключиться к локальной PG и
по механизму harness фактически пропускал интеграцию; этот запуск не считается
доказательством. Все результаты таблицы с DB получены разрешённым запуском
на собственной PG, `--nocapture`, без строки «пропуск».
Первоначальные проверки выявили забытые реестры модулей/маршрутов и ключей
описаний, а браузерный сценарий — необходимость дождаться media-change и
окончания logout. Реестры и ожидания исправлены; приведены итоговые результаты.

## Снимки и воспроизведение

[Машинный результат](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772/browser-check.json),
[Настройки 1440 ru](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772/settings-1440-ru.png),
[Настройки 375 en](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772/settings-375-en.png),
[код C светлая1440 ru](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772/code-1440-ru-c-light.png),
[код C тёмная375 en](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-772/code-375-en-c-dark.png).
В каталоге —24 снимка кода и4 снимка настроек. Снимки на обеих ширинах
просмотрены: ступени переносятся, горизонтального переполнения нет.

Короткий повтор на уже поднятом собственном backend:

```sh
TAKT_UI_URL=http://127.0.0.1:58772/ \
TAKT_UI_ARTIFACTS=/tmp/takt-772-repeat \
node web/tests/syntax-palette-browser.mjs
```

Пути Playwright/Chromium можно задать `TAKT_PLAYWRIGHT_PATH` и `TAKT_CHROMIUM`.
Сценарий не подменяет API. Он регистрирует двух новых локальных пользователей,
выбирает A/B/C мышью в настройках, проверяет reload и другой browser context,
смену аккаунта и гостя. Для late-response он задерживает настоящий ответ GET
первого аккаунта через route.fetch/fulfill и выпускает его после входа второго.
Проверяются выбранная radio-ступень, сохранность переноса строк, тема,
computed RGB13ролей, реальные modifier-роли свежего WASM и отсутствие overflow.

Для повторного запуска оставленного собственного кластера (после остановки):

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_ctl \
  -D "$PWD/target/takt-772/pgdata" -l "$PWD/target/takt-772/evidence/postgres.log" \
  -o "-h 127.0.0.1 -p 57772 -k /tmp" start
```

Для самостоятельного запуска backend (только своя локальная БД):

```sh
export CARGO_TARGET_DIR="$PWD/target/takt-772/core"
export CARGO_BUILD_JOBS=2
cargo build -p takt-wasm -p takt-wasm-export --profile wasm --target wasm32-unknown-unknown --locked
TAKT_WEB_DIST="$PWD/target/takt-772/dist" ./scripts/build-web.sh
TAKT_WEB_DB=postgresql://takt772@127.0.0.1:57772/takt772 \
TAKT_WEB_PORT=58772 TAKT_WEB_STATIC="$PWD/target/takt-772/dist" \
TAKT_WEB_PROJECTS="$PWD/target/takt-772/projects" TAKT_WEB_RATE_LIMIT=10000 \
CARGO_TARGET_DIR="$PWD/target/takt-772/server" \
cargo run --manifest-path web/server/Cargo.toml --locked
```

Логи команд/SQL сохранены в `target/takt-772/evidence`, компактные доказательства
приложены в каталоге снимков. Для нового PG используется штатный initdb:
UTF8, locale-provider libc, locale ru_RU.UTF-8, отдельный каталог и порт;
SQL-предусловие — из отчёта763, без изменения системных пакетов.

## Ограничения сдачи

Только локальная готовность. Main/v2 не менялись и не пушились; выкатки,
публикации, checked/test/accept, полных precheck/make check, SSH/SQL стенда,
новых задач/чатов/субагентов не было. Чужой установщик и пользовательские
IDE-настройки не менялись. Перед выкладкой общий новый WASM требует новой
package-версии; опубликованная0.65 immutable, язык остаётся0.19.0.

## Отчёт

Собственный UI24×13, новые аккаунты defaultC, Settings немедленно, reload/newcontext/logout/login/A-B isolation/lateGET прошли; оболочка сохранена. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T15:59:39Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T11:24:13Z

Как проверить: после будущей выкатки войти в аккаунт, Настройки → Страница → Подсветка кода; C по умолчанию, A/B/C сразу меняют код и сохраняются после reload/в другом браузере. Два аккаунта имеют независимые значения. Общая тема/другие настройки сохраняются. До выкатки локальный воспроизводитель и28снимков в docs/measurements/takt-772/. Независимый повтор координатора: /private/tmp/takt-772-coordinator-browser/browser-check.json и логи /private/tmp/takt-772-coordinator-{web,server,browser}.log.

### agent · gpt-6.2-sol · от pastor · 2026-12-01T11:18:56Z

TAKT-772 реализована локально: 40e5b0c5fb524edc25394a70802e3eb73224a88c, codex/takt-772, cwd /Users/pastor/.codex/worktrees/93a8/Takt. Включена завершённая зависимость771 (3e528d60 через1653dd36). Account API GET/PUT /api/me/syntax-palette, schema11→12, UI A/B/C defaultC, canonical asset packaging, parameter/port/readonly renderer. Два аккаунта, reload/другой браузер/поздний настоящийGET,24 UI-комбинации1440/375 ru/en×A/B/C×темы проходят на свежем собственномWASM;0pageerrors. check-web191, server61lib+16HTTP+2palette/migration, clippy/fmt/design/fonts/size — exit0. PG собственная UTF8/libc/ru_RU.UTF-8 с SQL763. Staged/base..HEAD diff проверены, дерево чистое. Отчёт docs/measurements/takt-772-user-syntax-palette.md;28снимков и логи docs/measurements/takt-772/. Скрипт независимого повтора web/tests/syntax-palette-browser.mjs. Полных ворот/стенда/пуша/merge main-v2/выкатки не было; новый WASM требует отдельной версии перед выкладкой вместоimmutable0.65.
