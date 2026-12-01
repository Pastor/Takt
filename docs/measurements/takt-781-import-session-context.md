# TAKT-781 — исходная сессия асинхронного импорта

1 декабря 2026. Исполнитель: gpt-6.2. Задача aNaL22/id2058, родитель TAKT-770.
Ветка `codex/takt-781`, собственный worktree
`/Users/pastor/.codex/worktrees/544d/Takt`, исходный SHA
`770d8e114fdd6bedc55d894cd209e41e4c624341`.

## Воспроизведение

Независимый read-only репродуктор
`/private/tmp/takt-session-file-read-review.mjs` читает настоящие api/account
через `git show 770d8e11`, добавляет только in-memory export seam и использует
fake500 без сервера. Запуск завершился0. В обоих путях чтение File началось
под A; после переключения на B зафиксированы POST `/api/projects/import`
с Bearer B и PUT `/api/projects/project-b/files/from-a.takt` с Bearer B.
[Исходные SHA и запросы](takt-781/red-independent.json).

Собственные регрессионные проверки вызывают настоящие upload/uploadFile;
seam открывает приватные функции, подменяет только отрисовку/навигацию.
API настоящий, транспорт синтетический. Для importScenario берётся настоящий
текст функции из app.js, зависимости буфера/редактора заданы через VM.
Изменение identity, A→B→A, проекта, picked-файла и нового File проверяется до
снятия deferred-чтения; отдельно проверяются отказ чтения, поздний возврат
openFile и штатные положительные пути. Никаких копий алгоритма импорта.

Точный RED повторён на `git archive` исходного SHA с теми же21 проверками:
код1, 18 fail/3 pass. Включая подтверждённое перетирание scenario-буфера
файлом A после смены аккаунта, смены буфера/модели/выбора файла.
[Полный RED](takt-781/red.log); в сохранённых логах убраны только хвостовые пробелы.

```sh
mkdir -p /private/tmp/takt-781-red-source/web/tests
git archive 770d8e114fdd6bedc55d894cd209e41e4c624341 web/static |
  tar -x -C /private/tmp/takt-781-red-source
cp web/tests/import-context-tests.mjs /private/tmp/takt-781-red-source/web/tests/
node --test /private/tmp/takt-781-red-source/web/tests/import-context-tests.mjs
```

## Исправление и границы

API предоставляет проверку захваченной эпохи sessionGuard до первого await.
Account захватывает identityEpoch, id проекта, picked и сам File из input.
После чтения и перед продолжением старого импорта проверяется исходная цель;
write использует захваченный id. Очистка input принадлежит ещё действующему
выбору; поздний отказ чтения не показывает сообщение и не очищает новый выбор.
Успешная собственная очистка учитывается при следующих проверках.
После openFile проверяются identity/проект и уже собственный новый picked:
openFile поглощает sessionChanged, поэтому прежнего current недостаточно.

ImportScenario аналогично захватывает session, буфер, модель и File; перед
разбором/обновлением и показом отказа проверяет исходный контекст. Новый
сценарий не перетирается старым File. Штатные сообщения и повторный выбор
того же успешно импортированного файла сохранены.

Подписки account/draft из TAKT-779 не переписаны. Rust, сервер, схемы,
палитры, версии, lock-файлы, native, установщик и производные IDE-ресурсы
не менялись. Гипотеза OAuth без login не рассматривалась.

## Проверки клиента

- `node --test web/tests/import-context-tests.mjs`: код0,21/21,0 пропусков.
- `CARGO_TARGET_DIR=/private/tmp/takt-780-target PRECHECK_STRICT=1 ./scripts/check-web.sh`:
  код0,216/216,0 пропусков (до интеграции779).
- `git diff --check`: код0.

[GREEN](takt-781/green.log), [строгий check-web](takt-781/check-web.log).
Затем в ветку781 включён merge проверенной зависимости779:
`264600123112a5ebafa81935368062bfe8b228c0` (по точному указанию координатора).
Продуктовых конфликтов нет: diff к зависимости содержит только guard/helper
и два обработчика account, helper API и importScenario. Три документных
конфликта разрешены сохранением обоих блоков. Собственная логика PageDrafts779
полностью сохранена.

На совмещённом коде повторены целевые21/21 и полный строгий check-web219/219,
коды0,0 пропусков. Реальный совмещённый UI/API-прогон также завершился0:
[журнал](takt-781/browser-merged.log). Отдельно проверен нулевой diff Rust/server/Cargo/lock/.cargo
к исходному770d8e11. Финальный бандл `b/70804e3851b6` содержит207 файлов,
65 предсжатых gzip+brotli. [Совмещённый check-web](takt-781/check-web-merged.log),
[целевая проверка](takt-781/green-merged.log).

WASM0.66 взяты из разрешённого `/private/tmp/takt-780-target`.
Происхождение: `/private/tmp/takt-780-evidence/wasm-core.log` и `wasm-export.log`
содержат сборку из worktree f092; HEAD там `c2e66df0267ee6d980d69303061900ac05fb3027`,
его diff от исходного770d8e11 для Cargo.toml/Cargo.lock/takt-*/.cargo пуст.
`preliminary-summary.txt` прямо фиксирует base770d8e11 и этот generated SHA.
Проверены SHA256:

```text
19e1513bc030d140163a1582bbcc9ffc4273ab3f685769553a72cdd68a325ee5  takt_wasm.wasm
3c504bac975e4f88f3c935bb693d6c164c1b45a64fa3f545e2a577066ce9b9ab  takt_wasm_export.wasm
```

## Настоящий локальный UI/API

Свежий собственный backend собран в `/private/tmp/takt-781-server` с2 jobs
(код0), база создана в новом `/private/tmp/takt-781-pgdata` на loopback57781.
UTF8/libc/ru_RU.UTF-8 и полное SQL-предусловие763 прошли до запуска backend:
[результат](takt-781/sql-precondition.log). Схему создавал backend штатно;
ручных миграций/правки данных не было. Fixture создаются только HTTP API.

`web/tests/import-context-browser.mjs` запускает собственный headless Chromium,
два аккаунта, две вкладки в одном контексте. Сеть настоящая, нет route/mock
или подставных ответов. Задержаны только локальные File.text/arrayBuffer;
для хвоста openFile задерживается декодирование настоящего второго GET-ответа,
который уже получен от backend. После перехода в B старое завершение openFile
не меняет сообщение и не делает изменяющих запросов.

На совмещённом бандле повторены8 случаев,15 настоящих trusted storage events,
0 page errors; итоговые значения есть в ui.json. Проверены архив A→B; файл A→B/projectB; смена проекта и picked в том же
аккаунте; сценарий при смене identity; новый выбранный JSON; успешные архив и
файл; поглощённый stale-return openFile. Во всех отменённых случаях после
release0 изменяющих запросов. При закрытии проекта отдельно учитывается
разрешённый штатный PUT сохранения текущей модели — он происходит до release.
[Метаданные](takt-781/ui.json), [положительный импорт](takt-781/positive-1440.png),
[новая сессия после позднего ответа](takt-781/green-1440.png).
Снимки просмотрены исполнителем. Компилируемый положительный fixture даёт
сгенерированный C и отсутствие диагностик ошибок.

## Независимый повтор

Backend PID66348/UI58781 и PostgreSQL PID65932/57781 оставлены запущенными
по указанию координатора. Chromium тест закрывает сам. Данные fixture только
в собственной временной базе; пароли/токены не записаны в доказательства.

```sh
CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=/private/tmp/takt-781-server \
  cargo build --manifest-path web/server/Cargo.toml
CARGO_TARGET_DIR=/private/tmp/takt-780-target \
TAKT_WEB_DIST="$PWD/target/takt-781/dist" ./scripts/build-web.sh
TAKT_UI_URL=http://127.0.0.1:58781 node web/tests/import-context-browser.mjs
```

Если собственные процессы остановлены, команды старта:

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /private/tmp/takt-781-pgdata \
  -l /private/tmp/takt-781-postgres.log \
  -o '-h 127.0.0.1 -p 57781 -k /private/tmp' -w start
TAKT_WEB_DB=postgresql://takt781@127.0.0.1:57781/takt781 \
TAKT_WEB_HOST=127.0.0.1 TAKT_WEB_PORT=58781 \
TAKT_WEB_STATIC="$PWD/target/takt-781/dist" \
TAKT_WEB_PROJECTS=/private/tmp/takt-781-projects TAKT_WEB_RATE_LIMIT=10000 \
  /private/tmp/takt-781-server/debug/takt-web-server
```

PGCLIENTENCODING=UTF8 использовалась для preflight; SQL сохранён в
`/private/tmp/takt-781-preflight.sql`. Логи backend/PG/build —
`/private/tmp/takt-781-{backend,postgres,server-build,static-build}.log`.

make check, полный precheck, SSH, стенд, выкатка не выполнялись. Слияния в
main/v2 и push не выполнялись. Пользовательские профили и процессы не трогались.
Автоматическая проверка отклонила одну попытку межчатового сообщения статуса
из-за отсутствия найденного ею явного разрешения; повторов/обхода не было.
