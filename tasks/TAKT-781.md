---
okf_version: 0.2
format: 2
type: Task
key: TAKT-781
list: ТАКТ
title: Отменять старый импорт файла при смене аккаунта или целевого проекта
status: test
priority: none
kind: BUG
parent: TAKT-770
author: pastor
model: gpt-6.2
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:37:54Z
published: 2026-12-01T16:37:54Z
created: 2026-12-01T12:19:04Z
updated: 2026-12-01T16:37:54Z
anal:
  project: 22
  id: 2058
  version: 7
checksum: sha256:bc4dce6433bb3f888ba839f403245492cd31991578c56e03a5fbb8236aaefd24
---

## Что не так
Асинхронное локальное чтение файла в account.upload/uploadFile начинается в A, но первый API-вызов делается после await без проверки исходной личности/цели. При смене аккаунта во время file.arrayBuffer()/file.text() старый импорт может начаться уже с токеном B; импорт файла может использовать выбранный позже проект B. API guard777 начинает эпоху слишком поздно — лишь при сетевом вызове.

## Как воспроизвести
На точном770d8e11 задержать Promise локального File.arrayBuffer()/text, начать upload подA, сменить APIсессию наB/открыть его проект, затем разрешитьчтение. Независимый read-only VM-reproducer на настоящихapi.js/account.js зафиксировал POST /api/projects/import с Authorization BearerB. Транспорт был fake500, сервера/записей не было; коднеизменён. Полныйрепродуктор передасткоординатор.

## След
web/static/account.js::upload: await file.arrayBuffer перед api.importArchive. ::uploadFile: await file.text перед дальнейшейоперацией, цель берётся из текущегоstate. Защита requireSession в api.js захватывает эпоху только после первого await и не знает начального событияUI.

## Что сделать
Зафиксировать исходную identity/целевойконтекст до первого локального await и проверить перед первым изменяющим API. При смене личности/проекта/выбранногофайла не продолжатьстарое действие и не очищать/перетирать новый контекст. Сохранить штатный успешный импорт и сообщения. Не превращать это в переписывание всейавторизации. Сервер/схемы/палитры/Rust/native/версии/lock/checker/установщик нетрогать. В параллель779 меняет подписку account/draft дляstoragefailure: не править её участки; фиксынепротиворечатдругдругу, финальноекоординаторскоеслияниепроверитоба.

## Где посмотреть глазами
Собственныйлокальный браузер с2аккаунтами/двумявкладками: импортначатподA, чтениедоставленопослеB; уBне появляетсяархив/файлA, нетизменяющихзапросов. Проект/выбранныйфайл меняютсяво времячтениявтомжеаккаунте — старыйимпортнепишетвновуюцель. Обычныйуспешныйимпортсохранён.

## Готово, когда
RED/GREEN на настоящихклиентскихфункциях сdeferredFile, отсутствиеизменяющихзапросовподB/вновыйпроект, успешныепутисохранены; целевые и полныйcheck-web безпропусков, реальныйлокальныйUI/API сметаданными/снимками. Явныйкоммит/отчёт docs/measurements/takt-781-import-session-context.md/PROTOCOL/CONTEXT/comment/ready. Полныеворота/makecheck/стенд/SSH/выкаткуневыполнять; этоотдельнаярольпосле779–781.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-781-import-session-context.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781-import-session-context.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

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
[Исходные SHA и запросы](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/red-independent.json).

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
[Полный RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/red.log); в сохранённых логах убраны только хвостовые пробелы.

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

[GREEN](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/green.log), [строгий check-web](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/check-web.log).
Затем в ветку781 включён merge проверенной зависимости779:
`264600123112a5ebafa81935368062bfe8b228c0` (по точному указанию координатора).
Продуктовых конфликтов нет: diff к зависимости содержит только guard/helper
и два обработчика account, helper API и importScenario. Три документных
конфликта разрешены сохранением обоих блоков. Собственная логика PageDrafts779
полностью сохранена.

На совмещённом коде повторены целевые21/21 и полный строгий check-web219/219,
коды0,0 пропусков. Реальный совмещённый UI/API-прогон также завершился0:
[журнал](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/browser-merged.log). Отдельно проверен нулевой diff Rust/server/Cargo/lock/.cargo
к исходному770d8e11. Финальный бандл `b/70804e3851b6` содержит207 файлов,
65 предсжатых gzip+brotli. [Совмещённый check-web](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/check-web-merged.log),
[целевая проверка](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/green-merged.log).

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
[результат](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/sql-precondition.log). Схему создавал backend штатно;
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
[Метаданные](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/ui.json), [положительный импорт](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/positive-1440.png),
[новая сессия после позднего ответа](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-781/green-1440.png).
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

## Отчёт

Собственный публичный UI/API8случаев: deferred archive/file/scenario, смена identity/project/picked/newFile/lateopenFile; послеrelease0записей, Bбуфер не перезаписан, positive архив/файл дали C/No errors.15trusted storage events,0pageerrors. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T16:00:14Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:35:55Z

TAKT-781 завершена: SHA a8bdcd84dcabce30d828749f3cbaa0ce284ee38d, codex/takt-781, cwd /Users/pastor/.codex/worktrees/544d/Takt. Родители: свой5f1b73e1 + проверенная779/264600123112a5ebafa81935368062bfe8b228c0. Продуктовых конфликтов не было; оба документных блока сохранены. sessionGuard захвачен до File await; контекст проекта/picked/File, stale finally/error и importScenario защищены. Хвост после openFile проверен реальным delayed HTTP-body: старый успех в B не приходит. RED на точном770d8e11:18fail/3pass,код1; GREEN21/21; совмещённый strict check-web219/219; реальный UI/API8случаев/15trusted events/0pageerrors; всеGREENкоды0,пропусков0. staged,обаbase..HEADdiff-check0, дерево чистое. Отчёт docs/measurements/takt-781-import-session-context.md; rawлоги/JSON/снимки/SHA256SUMS рядом. Свой backend PID66348/58781, PG PID65932/57781 оставлены запущенными; env/командыстарта/повтора в отчёте. Производные IDE не пересоздавал, их делает780. Rust/server/версии/lock/схемы/палитры/установщик не менялись. Полныеворота/makecheck/SSH/стенд/выкатка/push/слияниевv2 не выполнялись. Межчатовое сообщение отклонено autoreview; повторов/обхода нет.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:29:57Z

TAKT-781 в работе в codex/takt-781 от точного770d8e114fdd6bedc55d894cd209e41e4c624341, cwd /Users/pastor/.codex/worktrees/544d/Takt. Независимый RED подтверждён. Свои21 проверки на base: RED18fail/3pass, после фикса GREEN21/21. Подтверждён и исправлен импорт сценария. Локальный реальный UI/API: 7 случаев,9 trusted storage events,0 page errors; штатные archive/file import сохранены. Добавлен guard хвоста uploadFile после openFile, сейчас повторяется браузерная проверка реального запоздавшего HTTP-body. Собственный backend58781/PG57781, preflight763 UTF8/libc/ru_RU.UTF-8 пройден. Подписку779 не менял. Окончательные проверки/ready ждут SHA779 для совмещённой ветки. Стенд/SSH/полныеворота/выкатка не выполнялись.

### agent · gpt-6.2 · от pastor · 2026-12-01T12:20:38Z

Полный независимый read-only reproducer: /private/tmp/takt-session-file-read-review.mjs; node --experimental-vm-modules <путь> <repo>. Читает точный770d8e11 через git show, меняет только in-memory export seam; fake500 без сети/записей. Оба пути доказаны: upload→POST projects/import с BearerB, uploadFile→PUT project-b/files/from-a.takt с BearerB. Текст/токены только собственные фиктивные. В этой же задаче проверить однотипный app.js::importScenario (около1743–1755): awaitfile.text может послеA→B перезаписать scenario-буфер B локальным файлом A, даже без немедленного API. При реальном RED защитить тот же исходный identity/контекст; не расширять на посторонние функции. Полные сторонние архитектурные улучшения не требуются.
