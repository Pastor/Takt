# TAKT-748: повторная интеграция сравнения ревизий

30 ноября 2026. Исполнитель: Codex, модель gpt-6.2.
Рабочее дерево: `/Users/pastor/.codex/worktrees/c7a3/Takt`.
Ветка: `codex/takt-748-review`, создана от сохранённой `codex/takt-748`
(`4590addc`). Включены `v2 f0177c05` `v2 c6c8ddb1`, затем `v2 d8f6f7f9` (исправление записи журнала).
Прежнее дерево `1f94` не менялось. Первичная реализация и её контракты —
в [исходном отчёте](takt-748-revision-diff.md).

## Результат интеграции

Сохранены независимые CSS-блоки `.revision-*` и `.scenario-*`, оба демо
`RevisionComparison` и `paintExecution`, импорты тестов и полный реестр
модулей страницы. Объединённые JSON-словари разбираются и проходят проверку
полноты. Ресурсы плагина регенерированы `build-plugin-webview.py`.
Сохранены все записи актуальных CONTEXT и PROTOCOL: прежняя ветка содержала
их устаревшие версии. Изменений Rust, эталона, генераторов и семантики
относительно включённой v2 нет.

Три новых D2 в первоначальном PROTOCOL исправлены обычной правкой текста.
Проверка комментариев дополнительно нашла типографский знак в комментарии
скрипта и висячий дефис в описании diff; оба замечания устранены.
Списки исключений и проверки не менялись.

## Настоящий локальный API

Для воспроизведения применяется существующий скрипт. Он создаёт отдельный
кластер PostgreSQL в `/private/tmp`, запускает сервер на loopback со штатной
подготовкой схемы, регистрирует тестовые учётки через API и завершает
PostgreSQL и API при выходе. Подмены fetch/route/mock в этом сценарии нет.

Использованы собственные каталоги сборок: `/private/tmp/takt-748-review-build`
и `/private/tmp/takt-748-review-server`. Они созданы копированием локальных
кешей автора через `cp -cR`; оригиналы не изменялись. WASM и сервер затем
собраны скриптом из текущего дерева (`-j 2`), коды 0.

```sh
CARGO_TARGET_DIR=/private/tmp/takt-748-review-build \
TAKT_CONFLICT_SERVER_TARGET=/private/tmp/takt-748-review-server \
TAKT_CONFLICT_PG_PORT=57518 TAKT_CONFLICT_API_PORT=57519 \
TAKT_UI_ARTIFACTS=/private/tmp/takt-748-review-ui \
TAKT_PLAYWRIGHT_PATH=/Users/pastor/.npm/_npx/e41f203b7505f1fb/node_modules/playwright \
bash scripts/test-revision-conflict-local.sh
```

Код **0**. [Полный журнал](takt-748/integration-review/takt-748-review-green.log).
Кластер и статика: `/private/tmp/takt-748-local.JYBa0n`.
Два настоящих UI-сеанса, повторный 409 при изменении сервера во время diff,
явная перезапись, отмена, экспорт точного UTF-8, перечитывание, локальная
правка при открытом сравнении, восстановление черновика, отдельная ревизия
`model.json`, HTML-подобный текст и отзыв доступа перед PUT/GET прошли.
На 1440/375 нет переполнения сравнения и ошибок страницы.
Оба снимка просмотрены: [1440](takt-748/integration-review/conflict-1440.png),
[375](takt-748/integration-review/conflict-375.png).

Красная регрессия запускается той же командой с изменениями:

```sh
CARGO_TARGET_DIR=/private/tmp/takt-748-review-build \
TAKT_CONFLICT_SERVER_TARGET=/private/tmp/takt-748-review-server \
TAKT_CONFLICT_PG_PORT=57528 TAKT_CONFLICT_API_PORT=57529 \
TAKT_CONFLICT_BASELINE_REV=61139ea7 \
TAKT_UI_ARTIFACTS=/private/tmp/takt-748-review-red-ui \
TAKT_PLAYWRIGHT_PATH=/Users/pastor/.npm/_npx/e41f203b7505f1fb/node_modules/playwright \
bash scripts/test-revision-conflict-local.sh
```

Остальные переменные и команда совпадают с успешным запуском.
Код **1** после настоящего PUT → 409: `REGRESSION: конфликт не содержит
сравнения текстов`, `0 !== 1`.
[Журнал](takt-748/integration-review/takt-748-review-red.log).
Кластер: `/private/tmp/takt-748-local.mBnQzU`; процессы завершены.
Исходные файлы берутся через `git show` в отдельную собранную статику;
ветка базы и чужие рабочие деревья не меняются.

Первый запуск без расширения разрешений не смог создать shared memory
PostgreSQL (sandbox). Один подготовительный запуск прерван изменением длины
комментария читаемого bash-скрипта; после завершения редактирования выполнен
полный успешный повтор выше. Невыполненные запуски не засчитывались.

## Клиентские регрессии

Для следующих команд:

```sh
export TAKT_PLAYWRIGHT_PATH=/Users/pastor/.npm/_npx/e41f203b7505f1fb/node_modules/playwright
export TAKT_UI_ARTIFACTS=/private/tmp/takt-748-review-regressions
```

| Команда | Код и результат |
|---|---|
| `node web/tests/scenario-values-browser.mjs /private/tmp/takt-748-review-wasm/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0; точные u64/i64, enum/JSON, вложения, экземпляры, время/порядок, импорт/экспорт, 1440/375 |
| `node web/tests/run-history-browser.mjs /private/tmp/takt-748-review-wasm/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0; шаги, порция, запись, просмотр истории, возврат, правка/reset |
| `node web/tests/diagnostics-browser.mjs /private/tmp/takt-748-review-wasm/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0; текущие и старые диагностики, обратный порядок ответов Worker, файлы и цели, 1440/375 |
| `node web/tests/debug-stop-browser.mjs /private/tmp/takt-748-review-wasm/wasm32-unknown-unknown/wasm/takt_wasm.wasm` | 0; значения guard, подсветка, шаг/продолжение, равенство трасс, изоляция истории |
| `TAKT_VERIFY_WASM=/private/tmp/takt-748-review-wasm/wasm32-unknown-unknown/wasm/takt_wasm.wasm node web/tests/verify-browser.mjs` | 0; пять статусов, исходник/схема, отмена, RU/EN, неверная схема, 1440/375 |
| `node web/tests/execution-browser.mjs /private/tmp/takt-748-local.JYBa0n/dist` | 0; композиция, таблица, тёмная тема, история/verify/останов, 1440/375 |

Путь `review-wasm` содержит копии актуальных WASM из разрешённого для чтения
`target/coordinator`; чужой target не менялся. Для настоящего API и итоговой
проверки клиента использована собственная свежая сборка `review-build`.
У verify путь задаётся переменной `TAKT_VERIFY_WASM`, а не позиционным
аргументом. Первый неверный запуск не засчитан; код теста не менялся.
При браузерных проверках применены ECC e2e-testing и существующие сценарии.
[Журналы](takt-748/integration-review/) содержат результаты каждого набора.
Проверки перечисленных соседних возможностей используют локальные ответы
учётной записи; настоящие права и конфликт проверены отдельно выше.

## Применимые проверки precheck

| Точная команда | Код / результат |
|---|---|
| `CARGO_TARGET_DIR=/private/tmp/takt-748-review-build PRECHECK_STRICT=1 bash scripts/check-web.sh` | 0; 184/184, без пропусков |
| `CARGO_TARGET_DIR=/private/tmp/takt-748-review-wasm bash scripts/test-check-web.sh` | 0; B1–B8 |
| `python3 scripts/build-plugin-webview.py` | 0 |
| `python3 scripts/check-plugin-webview.py` | 0; 21 файл |
| `bash scripts/test-check-plugin-webview.sh` | 0; W0–W4 |
| `python3 scripts/check-design.py` | 0; 622 правила, 8 пар, 36 контролов |
| `bash scripts/test-check-design.sh` | 0; все контрольные пробы |
| `python3 scripts/check-links.py` | 0 |
| `python3 scripts/check-comments.py` | 0; собственных нарушений нет |
| `bash scripts/test-check-docs-style.sh` | 0 |
| `bash scripts/check-module-size.sh` | 0; превышения только в прежнем списке исключений |
| `python3 scripts/check-messages.py` | 0; 1178 ключей, паритет ru/en |
| `bash -n scripts/test-revision-conflict-local.sh` | 0 |
| `git diff --check v2` | 0 |

Общие проверки базы не объявляются успешными:

- `python3 scripts/check-docs-style.py`: после включения `d8f6f7f9` код 1,
  только прежние 30 D3 в исследовании. Собственных замечаний нет.
  Первоначальный [журнал](takt-748/integration-review/takt-748-review-docs-final.log)
  относится к `c6c8ddb1` и содержит дополнительное замечание записи координатора;
  актуальный повтор — ниже.
- `python3 scripts/check-message-literals.py`: код 1, 18 L1 в коде
  compare-scenario из TAKT-744. Координатор поручил их исправление
  отдельной сессии; здесь эти сообщения не менялись. Актуальные статусы — в aNaL.
  [Журнал](takt-748/integration-review/takt-748-review-messages.log).
- `python3 scripts/check-gate-inputs.py`: код 1, G1 у
  `check-target-capabilities.py`, который совпадает с v2 и не входит
  в изменения задачи. Проверка и список исключений не ослаблялись.

Текстовый разбор старого `4590addc:docs/PROTOCOL.md` даёт ровно три D2;
разбор новой версии не даёт D2. До включения `d8f6f7f9` остаток совпадал с `c6c8ddb1:docs/PROTOCOL.md`
по коду и формулировке (номера строк сдвинуты вставками).
[Контрольный журнал](takt-748/integration-review/takt-748-review-doc-regression.log).

## Передача

Координатору: интегрировать собственную ветку по принятому процессу,
учесть перечисленные замечания базы. Ручная проверка: открыть проект в
двух сеансах, изменить и сохранить в одном, сохранить во втором; проверить
оба текста, diff и экспорт. Во время diff снова изменить сервер, убедиться
в повторном конфликте при перезаписи. Повторить для сценария и после
отзыва доступа.

Полный precheck компилятора/генераторов не запускался: Rust-код относительно
включённой v2 не менялся. Браузер — Chromium; остальные движки и сборка
IDE не проверялись, проверен паритет ресурсов плагина. Автослияния и полной
истории версий нет; ограничения diff описаны в исходном отчёте.
`make check`, стенд, push и выкатка не использовались.

## Повтор проверки документов

30 ноября 2026 включена `v2 d8f6f7f9`, меняющая только запись журнала.
Продуктовый код и ресурсы не изменились. Повторный полный
`python3 scripts/check-docs-style.py` завершился кодом 1: только прежние
30 D3 в исследовании, без новых замечаний.
[Журнал полного повтора](takt-748/integration-review/takt-748-docs-followup-full.log).

Дополнительный анализ читает каждый документ целиком из объединения
`git diff --name-only v2`, `git diff --name-only HEAD`,
`git diff --cached --name-only` и `git ls-files --others --exclude-standard`.
Для каждого файла сравниваются находки штатного анализатора с содержимым
того же файла из `git show v2:<путь>`. Если индекс отличается от рабочего
файла, отдельно проверяется и `git show :<путь>`. Сравнение учитывает код, формулировку
и число повторений; номера строк исключены, поскольку вставки сдвигают
прежние замечания. Так отдельно учтены прежние замечания дизайн-бука,
который не входит в корни полной проверки. Новых находок нет, код 0.
[Команда и реализация анализа](takt-748/integration-review/check-changed-docs.py),
[журнал](takt-748/integration-review/takt-748-docs-followup-changed.log).
Точная команда: `python3 docs/measurements/takt-748/integration-review/check-changed-docs.py v2`.
Проверка повторена после staging; рассматриваются те же файлы.
