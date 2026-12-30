---
okf_version: 0.2
format: 2
type: Task
key: TAKT-777
list: ТАКТ
title: Согласовать смену web-сессии из соседней вкладки с интерфейсом аккаунта
status: test
priority: none
kind: BUG
parent: TAKT-770
author: pastor
model: gpt-6.2
generated:
  by: agent/gpt-6.2
  for: human:pastor
  at: 2026-12-01T16:37:06Z
published: 2026-12-01T16:37:06Z
created: 2026-12-01T11:34:42Z
updated: 2026-12-01T16:37:06Z
anal:
  project: 22
  id: 2053
  version: 7
checksum: sha256:e95ae3013e1aa3efcbde671469cb22622514a66f7b54c09a90537c7bf6c8708a
---

## Что не так
Новый storage-listener TAKT-772 в app.js перечитывает api.session и палитру, но не синхронизирует имя пользователя, видимость авторизации и открытый проект account.js. После входа другого аккаунта или выхода в соседней вкладке виден старый пользователь/проект, а API уже использует другую сессию.

## Как воспроизвести
На локальном backend открыть две страницы одного browser context. В первой войти A и открыть проект. Во второй выйти и войти B. В первой возникает настоящий storage-event: api.configure перечитывает B, но account.refresh/сброс проекта/showSignedIn не вызваны. Проверить также logout, clear storage и поздние запросы списка/проекта/сохранения.

## След
web/static/app.js:207–210 — configure без account sync. account.js:enter/leave/refresh самостоятельно обновляют имя и права; обход этих путей оставляет старый state при новом токене. Замечание независимого ревью после публикации772; точный RED сохранить.

## Что сделать
Исправить причину единым согласованным уведомлением о смене личности/сессии, безопасно обновить UI/палитру/права и сбросить привязанный к старому аккаунту контекст. Сохранить несохранённый текст доступным для восстановления по принятому паттерну, не переносить его молча в аккаунт B. Не допускать отложенных ответов/записей A с токеном B. Проверить обычный вход/выход/refresh и две вкладки; не выполнять автоматический destructive reload с потерей текста. Не трогать server/schema/палитры/Rust/IDE/версии/пользовательский установщик.

## Где посмотреть глазами
Настоящие две вкладки собственного локального UI/API, A→logout→B, имя/видимость/панель проектов/палитра и доступные действия; 1440/375, снимки в собственном отчёте.

## Готово, когда
RED воспроизведён и GREEN на реальном storage-event, личность UI и API согласованы, старый проект не сохраняется под B, несохранённый текст не потерян. Полный check-web, затронутые клиентские тесты и реальные browser cases дают0 без пропусков; отчёт, PROTOCOL/CONTEXT, явный коммит, ready. Полные ворота/стенд не запускать.

## Результаты, сохранённые при уборке TAKT-786

Подробности из HEAD 28b18dd7; сырые журналы и снимки доступны в истории Git. Статус и прежняя постановка сохранены.

### Исторический отчёт: takt-777-cross-tab-session.md

[Исходник и относительные вложения в Git](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777-cross-tab-session.md). Текст ниже сохранён как исторический результат, не новая инструкция; относительные пути относятся к каталогу исходника.

# TAKT-777 — сессия в соседней вкладке

1 декабря 2026. Собственный worktree `/Users/pastor/.codex/worktrees/3dca/Takt`,
ветка `codex/takt-777`, точная база `3fa88e7fff0a6ea7400a6ed9dacd3149f9f28f5d`.
Пакет 0.66.0, язык 0.19.0; версии не менялись.

## Причина и исправление

Storage-listener из TAKT-772 вызывал `api.configure`, но account.js
обновлял себя только по своим путям входа/выхода. API уже использовал B,
когда шапка, проект и кнопка сохранения первой вкладки ещё принадлежали A.

Account теперь подписан на существующее уведомление API о смене сессии.
Смена личности синхронно сохраняет черновики модели/раскладки и сценария,
сбрасывает привязку проекта, права, выборы, конфликт, импортируемые тексты,
шапку и старые формы, затем обновляет видимость входа, список и профиль.
Записи на сервер при таком закрытии нет. Новая сессия не получает текст A.
Черновик проекта восстанавливается при явном открытии его прежним автором,
через существующее сравнение локальной и серверной версий. Безымянный буфер
хранится штатным механизмом черновиков под отдельным `account:<login>`
и восстанавливается при следующем входе этого же логина. Общий безымянный
буфер при уходе личности очищается. Пределы хранилища — прежние 20 записей,
64 КиБ; ошибки записи сообщаются существующим предупреждением.

Обновление токенов того же логина сохраняет открытый проект и формы.
Повторное чтение неизменившейся сессии не создаёт уведомлений и не
инвалидирует запросы. API проверяет эпоху после получения и декодирования
ответов, включая архивы, импорт, 204, 401 и конфликты ревизий. Старый ответ
не продолжает цепочку сохранения под новым аккаунтом. В account дополнительно
защищены продолжения, в которых внутренний обработчик уже поглотил отказ.

Компоненты и взаимодействия сверены до изменений с `web/design/BOOK.md`:
§6–7 (доступность и состояния), §9 (список проектов, действия и сообщения).
Разметка, CSS, палитры и сервер не менялись. Применены ECC TypeScript,
security-review, e2e-testing; проверены относящиеся к состоянию UI frontend-паттерны.

## RED

Исходная статика собрана до изменения продукта со свежим собственным WASM.
`TAKT_SESSION_RED=1 node web/tests/cross-tab-session-browser.mjs` — **exit1**:
два настоящих `storage` события с `isTrusted=true`; localStorage уже B,
UI ещё A, проект A и кнопка сохранения остались видны.
[Точные данные](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/red.json), [снимок 1440](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/red-1440.png),
[журнал](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/browser-red.log).

Три первоначальных транспортных стража тоже дали **exit1**: старые успешные
ответы возвращались вызывающему коду, configure повторно уведомлял,
смена сессии во время декодирования не учитывалась.
[Журнал RED](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/unit-red.log). Добавлен отдельный страж для
старых 204/401/409. Исходный код RED — точная база, указанная выше.

## Проверки

Все итоговые строки ниже — **exit0**, без пропусков тестов.
Артефакты компиляции находятся только в собственном `target/takt-777`.
В копиях журналов удалены только конечные пробелы строк; исходные логи
команд остаются в `target/takt-777/evidence`.
Native/backend и две WASM-сборки выполнялись последовательно с jobs=2.

| Команда / проверка | Результат |
|---|---|
| `CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR="$PWD/target/takt-777/core" cargo build -p takt-wasm --profile wasm --target wasm32-unknown-unknown --locked` | свежий core WASM |
| Та же команда с `-p takt-wasm-export` | свежий export WASM, отдельная сборка |
| `CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR="$PWD/target/takt-777/server" cargo build --manifest-path web/server/Cargo.toml --locked` | собственный native backend |
| `node --test web/tests/session-tests.mjs web/tests/syntax-palette-tests.mjs` | 9/9, skipped0 |
| `PRECHECK_STRICT=1 CARGO_TARGET_DIR="$PWD/target/takt-777/core" scripts/check-web.sh` | 195/195 = прежние191 + новые4, skipped0 |
| `CARGO_TARGET_DIR="$PWD/target/takt-777/core" TAKT_WEB_DIST="$PWD/target/takt-777/dist" scripts/build-web.sh` | свежие WASM, package0.66.0/lang0.19.0, gzip+Brotli |
| `node web/tests/cross-tab-session-browser.mjs` | 6 групп, настоящие UI/API/storage-event, pageerrors0 |
| `TAKT_UI_URL=http://127.0.0.1:58777/ TAKT_UI_ARTIFACTS="$PWD/target/takt-777/palette-regression" node web/tests/syntax-palette-browser.mjs` | 24 сочетания, 13 ролей, 0 ошибок |
| `python3 scripts/check-design.py` | 656 правил, 8 пар, 36 контролов |
| `scripts/check-module-size.sh` | exit0, новых превышений нет |
| `git diff --check`, staged и base..HEAD | проверены; дерево после коммита чистое |

[Полный check-web](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/check-web.log), [целевые тесты](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/unit-green.log),
[браузер](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/browser-check.json), [палитры](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/palette-browser-check.json),
[SQL-предусловие](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/sql-precondition.log),
[версии и SHA256 собственного WASM](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/build-evidence.json).

В браузере: две вкладки одного context; A открывает свой проект, последняя
правка вводится непосредственно перед выходом во второй вкладке. Выход → B
обновляет UI/API и права в первой; A-текст отсутствует в B, исходный черновик
сохранён. Reload B читает его палитру. Повторный вход A и явное открытие проекта
показывают его несохранённый текст и сравнение. Настоящий backend 401 и
refresh_token обмен сохраняют проект той же личности и палитру в соседней
вкладке. Для проверки этого пути непригодный access задаётся только в памяти
одной вкладки, валидный refresh остаётся её собственным; токены не логируются.

Настоящие ответы GET списка, GET проекта и PUT модели A получены от backend
с кодом200 и удержаны через route.fetch до смены аккаунта. После их доставки
A не появляется, PUT/PATCH/POST продолжений под B нет. Дополнительно проверены
`localStorage.clear()`, обычные вход/выход, авторизация и отсутствие действий
записи без проекта. Все аккаунты созданы только внутри собственной одноразовой БД.

[GREEN 1440](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/green-1440.png), [GREEN 375](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/green-375.png),
[восстановление A](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/recovered-1440.png). Снимки просмотрены;
внешнего горизонтального переполнения нет. После переключения на375 и обратно
сохраняется предусмотренная настройка ширины оболочки.

Промежуточные браузерные попытки выявили ошибки самого сценария:
после clear storage вкладке-источнику нужен reload; двойной клик по строке,
сдвигающейся после выбора, заменён выбором + штатной кнопкой «Открыть»;
route handlers теперь завершаются до удаления перехвата. Эти попытки
не считаются GREEN. Итоговые логи и снимки получены заново.

## Проверка контракта OAuth по замечанию координатора

Успешный `complete` в `web/server/src/oauth/api.rs:514–520` безусловно
возвращает `login: user.login`. Новая запись проходит `auth::check_login`
(минимум3символа), существующая загружается как User. Интеграционный тест
`web/server/tests/oauth.rs:244–253` проверяет успешный обмен и точный login
`ivan`. Клиент `api.oauthComplete` уже на базе устанавливает `pair.login`
до `remember`/`changedSession`, поэтому listener получает конечный непустой
login. Цепочка «OAuth даёт пустой login, /me заполняет без уведомления»
не соответствует фактическому контракту сервера. Проба с искусственно
удалённым обязательным полем не засчитывалась как продуктовый RED и исключена
из финального сценария; сервер и OAuth-код не менялись.
Точечная проверка реального клиента с обязательным login по этому контракту
прошла: `node docs/measurements/takt-777/oauth-contract-check.mjs`, exit0.
Она проверяет конечный login до уведомления, отсутствие повторного события
на обычном refreshMe и события внешней смены/выхода.
[Исходник](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/oauth-contract-check.mjs), [результат](https://github.com/Pastor/Takt/blob/28b18dd7bdab8362e8a309457e883b05ecd2fd73/docs/measurements/takt-777/oauth-contract.log).
Дополнительного полного прогона для этого замечания нет: итоговый исходный сценарий уже прошёл6групп.

## Собственное окружение и повтор

PG18: новый `target/takt-777/pgdata`, loopback57777, роль/БД `takt777`,
UTF8/libc/ru_RU.UTF-8. До backend выполнено SQL-предусловие TAKT-763:
server/client UTF8, provider c, locale, lower, ILIKE и русский FTS — проходят.
Первый sandbox initdb отказал на shmget; разрешённый запуск с теми же
параметрами прошёл. Ветки/index также потребовали разрешённого запуска
из-за расположения служебной .git за пределами worktree. Отказов auto-review
и обхода ограничений не было.

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_ctl \
  -D "$PWD/target/takt-777/pgdata" -l "$PWD/target/takt-777/evidence/postgres.log" \
  -o "-h 127.0.0.1 -p 57777 -k $PWD/target/takt-777" -w start
TAKT_WEB_DB=postgresql://takt777@127.0.0.1:57777/takt777 \
TAKT_WEB_HOST=127.0.0.1 TAKT_WEB_PORT=58777 \
TAKT_WEB_STATIC="$PWD/target/takt-777/dist" \
TAKT_WEB_PROJECTS="$PWD/target/takt-777/projects" TAKT_WEB_RATE_LIMIT=10000 \
  target/takt-777/server/debug/takt-web-server
```

В другом терминале: `node web/tests/cross-tab-session-browser.mjs`.
Пути Playwright/Chromium переопределяются через `TAKT_PLAYWRIGHT_PATH` и
`TAKT_CHROMIUM`; URL принимает только127.0.0.1. Тест закрывает собственный
браузер. По последнему указанию координатора собственные backend и PostgreSQL
оставлены запущенными для независимого повтора: PID10142 на58777 и
postmaster PID7839 на57777. Остановку после повтора выполняет координатор. База и локальные тестовые аккаунты остаются в игнорируемом target,
секреты и пароли в доказательства и коммит не включены.

## Граница сдачи

Только локальный коммит и ready TAKT-777. Main/v2 не менялись и не пушились.
Полные precheck/make check, стенд/SSH/docker exec/SQL стенда, deploy,
publish/check/test/accept, новые задачи/чаты/субагенты не выполнялись.
Сервер/схемы/Rust/версии/палитры/IDE и чужой установщик не менялись.
Штатная подготовка схемы происходила только при запуске своего backend.

## Отчёт

Собственные6cross-tab UI/API групп, trusted storage, projectdetach/права/палитра/черновикA; реальные late200list/project/save и204/401/409 отвергнуты sessionChanged, после release0запросов. Refresh после401 прошёл. Независимая QA после успешного rollout9/e571b336: build2967, bundle11969de28c5e, exact source f44ba36f1d2e2501599376d5cc999e60eea210f2, pkg0.66/lang0.19/schema12 (schema из отчёта9). Отчёт docs/measurements/takt-770-palette-qa.md/.json, rawgzip/SHA и снимки рядом. Первые auth429/tmp-ошибки сборщика отражены, успешные сценарии повторены без ослабления. Только test; accept/done владельцу.

## Комментарии

### agent · gpt-6.2 · от pastor · 2026-12-01T15:59:56Z

Выкатка роли9 завершена: product f44ba36f1d2e2501599376d5cc999e60eea210f2, build2967/bundle11969de28c5e, pkg/WASM0.66.0/lang0.19.0/schema12, healthy. Копия schema11+28файлов восстановлена отдельно networknone; stop→healthy21.837с. Все54старыхimmutable побайтно сохранены до/после, public identity84/6/1032/6=0, gzip/Brotli/help проверены. Отчёт docs/measurements/takt-770-deploy-9.md/.json/.log.gz в codex/takt-palette-deploy-9 (коммит сообщу родителю); publicUI — новая отдельнаяQA. Только deploy, checked/accept не выполняю.

### agent · gpt-6 · от pastor · 2026-12-01T11:54:33Z

TAKT-777 готова локально: 186f8ba02d4d710f36e6ba93cd163394e03b4143, codex/takt-777, /Users/pastor/.codex/worktrees/3dca/Takt; точная база3fa88e7f. Реальный RED сохранён (storage-event: API B/UI A). Единое уведомление обновляет account UI, локально сохраняет черновики и отвязывает прежний проект; поздние ответы/401/409/204 не продолжают операции A под B. Итоговые exit0: строгий check-web195/195 skipped0 со своими свежими WASM0.66.0/lang0.19.0; целевые9/9; настоящий двухвкладочный UI/API6групп; палитры24сочетания×13ролей; дизайн/размеры; OAuth-контракт. Гипотеза OAuth без login не соответствует обязательному server complete: login:user.login; производственных правок OAuth нет. Staged/base..HEAD проверены, дерево чистое. Отчёт docs/measurements/takt-777-cross-tab-session.md, доказательства docs/measurements/takt-777/. По последнему указанию оставлены свои backend127.0.0.1:58777 PID10142 и PG57777 PID7839 для повтора координатором. Полных ворот/стенда/merge/push/deploy и других переходов нет.

### agent · gpt-6.2 · от pastor · 2026-12-01T11:38:28Z

Независимое ревью подтвердило цепочку по исходникам: app.js подписывает onSessionChange только на палитру; storage вызывает configure. Подписи и body[data-auth] меняет account.refresh, штатный сброс проекта — account.leave; оба пути пропущены. После соседней вкладки A→logout→B первая страница имеет API-сессию B при старом UI/state A. Исполнитель запущен отдельно от точной v2 3fa88e7fff0a6ea7400a6ed9dacd3149f9f28f5d, нужны RED/GREEN и реальный двухвкладочный контроль. Выпуск палитр ждёт этого исправления.
