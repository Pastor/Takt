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

[Машинный результат](takt-772/browser-check.json),
[Настройки 1440 ru](takt-772/settings-1440-ru.png),
[Настройки 375 en](takt-772/settings-375-en.png),
[код C светлая1440 ru](takt-772/code-1440-ru-c-light.png),
[код C тёмная375 en](takt-772/code-375-en-c-dark.png).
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
