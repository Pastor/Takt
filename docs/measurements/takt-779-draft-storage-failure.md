# TAKT-779 — резерв при отказе локального черновика

1 декабря 2026. Worktree `/Users/pastor/.codex/worktrees/5388/Takt`, ветка
`codex/takt-779`, точная база `770d8e114fdd6bedc55d894cd209e41e4c624341`.
RED-коммит `195bb54`, исправление с GREEN `1a93b83`. Модель: `gpt-6.2-sol`.

## Подтверждённая потеря и исправление

В собственной новой БД зарегистрированы два своих аккаунта. Две вкладки
одного browser context используют настоящий backend и storage-event. В A
открыт свой проект, последняя правка — валидный Takt с большим комментарием;
во второй вкладке выход и вход B. Повторный вход A и явное открытие проекта
возвращали серверный образец вместо последней правки. Отдельно то же
подтверждено с обычным исходником и отказом `Storage.prototype.setItem`
только для ключей `takt.draft.*`. Запись сессий/токенов не перехватывалась.

Начальный RED получен на исходной сборке до изменения продукта:
[данные](takt-779/red.json), [журнал](takt-779/browser-red.log), exit1.
Сценарий затем уточнён: читает логические строки редактора, ждёт окончания
открытия, fixture без завершающего LF. **Тот же финальный сценарий** повторён
на исходных index и всём дереве `web/static` из Git точной базы, с собственными
WASM/backend; запросы исходной статики обслужены из локальной копии через
Playwright route. API и БД настоящие. Оба исходника проверены WASM на валидность.

| Случай | Байт исходника | RED | GREEN |
|---|---:|---|---|
| Проект, большой комментарий | 84025 | последняя правка потеряна | полный текст восстановлен |
| Проект, Storage failure | 38 | последняя правка потеряна | полный текст восстановлен |
| Личный буфер, большой комментарий | 85027 | отдельный RED не заявляется | явное восстановление и экспорт |
| Личный буфер, Storage failure | 43 | отдельный RED не заявляется | явное восстановление и экспорт |

[Финальный RED](takt-779/red-final.json), [exit1](takt-779/browser-red-final.log),
[GREEN с SHA256 и повторными правками](takt-779/green.json).
Уточнение сценария устранило его ошибки чтения DOM и ожидания, продуктовую
потерю подтвердило повторно. Попытка повторения без старого бандла дала ошибку
настройки; она не считается RED. Финальное повторение использует полный Git tree.

`PageDrafts` хранит полный снимок в памяти страницы под точными owner/project/file.
Снимок создаётся до отвязки проекта и очистки редактора. В нём исходник,
сценарий и его файл/ревизия, раскладка, цель, аргументы и ревизия модели.
Пределы persistent storage остались прежними: 64КиБ/20записей.

Проект восстанавливается прежним аккаунтом при явном открытии, через существующее
сравнение с сервером; работает и кнопка восстановления выбранного файла.
Личный буфер восстанавливается отдельным явным действием. Полный JSON можно
скачать, исходник проекта также экспортируется штатной кнопкой сравнения.
Перезагрузка/закрытие страницы могут уничтожить аварийный резерв — это постоянно
написано в `.notice`. У B нет текста A, имён его файлов или кнопок его экспорта.
Сам резерв в localStorage и под B не пишется. Успешные persistent drafts идут
прежним путём. Вход без восстановления не потребляет личный снимок; новые правки
после восстановления заменяют прежний резерв. Успешное полное сохранение проекта
или явное перечитывание освобождает соответствующий резерв.

Компоненты сверены с `web/design/BOOK.md` §6–7 и §9: `.notice`, `.controls`,
штатные select/button, существующее сравнение. CSS и палитры не менялись.
Просмотрены снимки [1440](takt-779/large-green.png) и
[375](takt-779/personal-storage-375.png), горизонтального переполнения нет.
Все данные на снимках — собственные fixture и одноразовые аккаунты.

## Проверки

Все строки ниже, кроме явно обозначенного RED, завершились **exit0**.
Исходные журналы — `target/takt-779/evidence`; в копиях убраны конечные пробелы.
Сборки Rust выполнялись последовательно с `CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2`.

| Проверка | Результат |
|---|---|
| `CARGO_TARGET_DIR="$PWD/target/takt-779/core" cargo build -p takt-wasm --profile wasm --target wasm32-unknown-unknown --locked` | свежий core |
| Та же команда, `-p takt-wasm-export` | свежий export, последовательно |
| `CARGO_TARGET_DIR="$PWD/target/takt-779/server" cargo build --manifest-path web/server/Cargo.toml --locked` | свой backend |
| `PRECHECK_STRICT=1 CARGO_TARGET_DIR="$PWD/target/takt-779/core" scripts/check-web.sh` | [198/198, skipped0](takt-779/check-web.log) |
| `node --test --experimental-test-coverage web/tests/page-drafts-tests.mjs web/tests/session-tests.mjs` | [7/7, skipped0](takt-779/unit-green.log); новый модуль100%строк/94.44%ветвей |
| `node web/tests/draft-failure-browser.mjs` с env ниже | 4группы, ошибкистраницы0, экспортные SHA совпали, повторные правки/смены проходят |
| `node web/tests/cross-tab-session-browser.mjs` с URL58779 | [6групп](takt-779/session-browser-check.json), настоящие late GET/list/project/save и 401/refresh |
| `node web/tests/syntax-palette-browser.mjs` с URL58779 | [24сочетания×13ролей](takt-779/palette-browser-check.json), ошибки0 |
| `python3 scripts/check-design.py` | [656правил/8пар/36контролов](takt-779/design.log) |
| `scripts/check-module-size.sh` | [exit0](takt-779/module-size.log), новых превышений нет |
| SQL-предусловие763, `default_transaction_read_only=on` | [UTF8/libc/ru_RU.UTF-8, lower/ILIKE/FTS](takt-779/sql-precondition.log) |

[Версии и SHA собственного WASM](takt-779/build-evidence.json): package0.66.0,
language0.19.0. Статика собрана до GREEN-коммита, поэтому её version.json содержит
предыдущий RED-SHA; отпечаток исходных модулей соответствует исправлению1a93b83.
Общая метрика coverage API из целевого набора не является покрытием всего клиента.
Поведение account проверено реальным браузером; отдельный процент для него не заявляется.

## Повтор и оставленное окружение

PG18: новый `target/takt-779/pgdata`, UTF8/libc/ru_RU.UTF-8, loopback57779,
роль/БД`takt779`, PID46042. Backend loopback58779, PID49709. **Оба оставлены**.
Проверка PID выполнена через pg_ctl status/lsof своего порта.
Из корня указанного worktree:

```sh
export CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2
export CARGO_TARGET_DIR="$PWD/target/takt-779/core"
export TAKT_UI_URL=http://127.0.0.1:58779/
export TAKT_UI_ARTIFACTS="$PWD/target/takt-779/independent-browser"
export TAKT_CORE_WASM="$PWD/target/takt-779/core/wasm32-unknown-unknown/wasm/takt_wasm.wasm"
node web/tests/draft-failure-browser.mjs
TAKT_UI_ARTIFACTS="$PWD/target/takt-779/independent-session" node web/tests/cross-tab-session-browser.mjs
TAKT_UI_ARTIFACTS="$PWD/target/takt-779/independent-palettes" node web/tests/syntax-palette-browser.mjs
PRECHECK_STRICT=1 scripts/check-web.sh
```

Перезапуск только если собственные процессы уже остановлены:

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_ctl \
 -D "$PWD/target/takt-779/pgdata" -l "$PWD/target/takt-779/evidence/postgres.log" \
 -o "-h 127.0.0.1 -p 57779 -k $PWD/target/takt-779" -w start
TAKT_WEB_DB=postgresql://takt779@127.0.0.1:57779/takt779 \
 TAKT_WEB_HOST=127.0.0.1 TAKT_WEB_PORT=58779 \
 TAKT_WEB_STATIC="$PWD/target/takt-779/dist" \
 TAKT_WEB_PROJECTS="$PWD/target/takt-779/projects" TAKT_WEB_RATE_LIMIT=10000 \
 target/takt-779/server/debug/takt-web-server
```

Для собственного повторения RED сохранились `target/takt-779/red-index.html`
и `target/takt-779/red-tree/web/static` из точной базы:

```sh
TAKT_DRAFT_RED=1 TAKT_DRAFT_RED_INDEX="$PWD/target/takt-779/red-index.html" \
 TAKT_DRAFT_RED_STATIC="$PWD/target/takt-779/red-tree/web/static" \
 TAKT_UI_ARTIFACTS="$PWD/target/takt-779/independent-red" \
 node web/tests/draft-failure-browser.mjs
# Ожидается exit1 на финальном assert двух потерянных снимков.
```

Playwright/Chromium по умолчанию берутся из путей текущего локального runtime
в сценариях; `TAKT_PLAYWRIGHT_PATH`/`TAKT_CHROMIUM` их переопределяют.
Тесты принимают только127.0.0.1, создают собственные аккаунты и закрывают свой
браузер. Пароли/токены/пользовательские данные в доказательства не записаны.

Auto-review отказал SQL-файлу как возможной ручной миграции; после чтения
SHOW/SELECT/IF-RAISE разрешён read-only запуск, без DDL/DML. Отклонённая
попытка коммита отключала hooks; фактические коммиты выполнялись штатно.
Initial sandbox initdb отказал наshmget; разрешён обычный initdb своей новойБД.
Обхода auto-review не было. Схему подготовил только штатный локальный backend.

Сервер/схемы/Rust/native/палитры/версии/lock/checkers/чужой установщик не менялись.
TAKT-781 занимается upload/import, TAKT-780 — native-синхронизацией. Полные
precheck/Cargoматрицы, make check, стенд/SSH, ручные миграции, merge/push и выкатка
не выполнялись. Нужны независимый повтор координатора и новые общие ворота
после объединения задач; этот отчёт не заявляет готовность релиза.
