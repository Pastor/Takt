# Кнопка проверки свойств: проверка интерфейса

1 декабря 2026. Ветка `codex/takt-766`, точная база
`9c374b24f763f98b428510b231da86015b790550`.
Рабочее дерево: `/Users/pastor/.codex/worktrees/1438/Takt`.

Кнопка использует существующие `.icon-btn` и `.icon`: стандартные размеры,
SVG со скобками и галочкой, без видимого текста. Перевод меняет только
`data-tip` и `aria-label`; `data-i18n` снят, поэтому SVG сохраняется.
Подсказка использует общий компонент `.tip`: нативный `title` запрещён
разделом «Подсказка» книги контролов. Витрина дополнена тем же значком.
Обработчики панели, компилятор, WASM, версии пакета и языка не изменялись.

## Проверки

В репозитории нет `package.json`. Полный клиентский набор задаёт
`scripts/check-web.sh`, который запускает `web/tests/web-tests.mjs`.
Для изолированной сборки скопированы готовые локальные модули пакета
0.65.0 из `/private/tmp/takt-757/final-wasm` в
`/private/tmp/takt-766-target/wasm32-unknown-unknown/wasm`.
Ядро SHA-256: `2421973733221ed495d76d3ede541c891c78e6e93e7f31cc402fd0591789846a`.
Это проверка клиентской части с готовым модулем, без пересборки компилятора.

| Команда | Код и результат |
|---|---|
| `CARGO_TARGET_DIR=/private/tmp/takt-766-target PRECHECK_STRICT=1 scripts/check-web.sh` | 0; статика 0.65.0, 47 JS-модулей, 2 словаря, 186/186 тестов, 0 пропусков |
| `CARGO_TARGET_DIR=/private/tmp/takt-766-target PRECHECK_STRICT=1 scripts/test-check-web.sh` | 0; самопроверка клиентского проверки |
| `scripts/test-check-design.sh` | 0; все ловушки проверки |
| `python3 scripts/check-design.py` | 0; 647 правил, 8 пар, 36 контролов |
| `python3 scripts/check-links.py --self-test` | 0 |
| `python3 scripts/check-links.py` | 0; 541 ссылка после оформления |
| `scripts/test-check-docs-style.sh` | 0 |
| `python3 scripts/check-docs-style.py` | 0; повторная проверка после оформления |
| `node web/tests/verify-icon-browser.mjs` | 0; обе ширины, оба языка, подсказки и управление |
| `node web/tests/verify-browser.mjs` | 0; существующий сценарий панели, ошибок JavaScript нет |
| `git diff --check` | 0 |

Браузерные команды используют следующие переменные:

```sh
export TAKT_PLAYWRIGHT_PATH=/Users/pastor/.npm/_npx/2334a3ea0ef73d73/node_modules/playwright
export TAKT_CHROMIUM='/Users/pastor/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
export TAKT_VERIFY_WASM=/private/tmp/takt-757/final-wasm/takt_wasm.wasm
TAKT_UI_ARTIFACTS=docs/measurements/takt-766 node web/tests/verify-icon-browser.mjs
TAKT_UI_ARTIFACTS=/private/tmp/takt-766-verify node web/tests/verify-browser.mjs
```

Сервер привязан к loopback и закрывается вместе с изолированным Chromium.
Учётная запись и пустой список проектов локальные, клиент и модуль настоящие.
Проверены смена ru/en и фактический текст `.tip`, сохранение SVG и доступного
имени, размер как у соседней справки, мышь, Enter/Space, Escape, кнопка
закрытия, `aria-pressed`, удержание и возврат фокуса, отсутствие переполнения.
Существующий сценарий панели покрывает результаты проверки и переходы.

## Снимки

Снимки «до» получены перед правкой разметки на точной базе, в том же
локальном браузерном сценарии с `TAKT_ICON_BEFORE=1`; для них использован
готовый модуль из основного локального `target/precheck`.
Снимки «после» и итоговая проверка используют модуль 0.65.0, указанный выше.
Снимки 1440 × 900 и 375 × 900 просмотрены: кнопка компактна,
текст на ней отсутствует, полоса переносится без переполнения.

| Ширина | До | После | Панель |
|---|---|---|---|
| 1440 | [До](takt-766/before-1440.png) | [После](takt-766/after-1440.png) | [ru](takt-766/panel-ru-1440.png), [en](takt-766/panel-en-1440.png) |
| 375 | [До](takt-766/before-375.png) | [После](takt-766/after-375.png) | [ru](takt-766/panel-ru-375.png), [en](takt-766/panel-en-375.png) |

Первый запуск без разрешения на loopback завершился кодом 13; запуск с
неуказанным Chromium — кодом 1 из-за отсутствующего ожидаемого бинарника.
Первый сценарий baseline завершился кодом 1 на поиске динамической кнопки
закрытия по отсутствующему `data-i18n`. Поиск исправлен на доступное имя,
повторный baseline и итоговый прогон завершились кодом 0.
Самопроверка проверки без `CARGO_TARGET_DIR` сначала сообщила пропуск;
учтён только полный повтор с локальными модулями и строгим режимом.

Полные ворота и `make check` не запускались по указанию владельца.
Стенд не использовался; merge, push и выкатки не было.
