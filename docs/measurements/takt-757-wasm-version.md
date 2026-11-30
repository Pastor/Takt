# TAKT-757: пакетная версия WASM

Проверено 30 ноября 2026. Собственная ветка `codex/takt-757`, дерево
`/Users/pastor/.codex/worktrees/c52f/Takt`, база `ff960ee03f804c5035b5afd28c6e6c32fd439150`
из `v2`, уже содержащая TAKT-751. TAKT-753 здесь не включена.
Все сборки выполнены самостоятельно с `CARGO_BUILD_JOBS=2`, `MAKEFLAGS=-j2`
и `CARGO_TARGET_DIR=target/takt-757`. Полный precheck и `make check`
не запускались. Стенд и опубликованные файлы не менялись.

## Решение по версии

Обычными публичными HTTPS GET прочитаны `version.json`, `wasm/index.json`,
manifest и модули всех пяти опубликованных версий. Сборка 2701 указывает
пакет 0.64.0 и язык 0.19.0. Индекс содержит 0.62.2, 0.62.3, 0.62.4,
0.63.0 и 0.64.0; 0.65.0 свободна. Скачанные модули каждой версии
совпали с manifest по размеру и SHA-256. Проверен и локальный индекс
свежей упаковки базы: 0.65.0 в нём отсутствует.

Свежая штатная сборка точной базы дала другие байты обоих модулей:

| Модуль | Опубликованная 0.64.0: байт / SHA-256 | База с TAKT-751: байт / SHA-256 |
| --- | --- | --- |
| Ядро | 3165981 / `a79cd7382fd1c178c3f7ea6f6170b6cb787bc2e48384608794f221f86c744d5a` | 3380293 / `0a49480de2bf4f0060e0496b045cda91b7d75d8da1907968f6d03a66ab358b3f` |
| Экспорт | 4944214 / `bab64ce36c6b1a14c5fc97849f2a99c29592a3d68c40366ef7bdb32e2ceab5cc` | 4990763 / `dfbce2f25fee0d079b82b455b0545cdf528bd4695676282458592173cd98c70d` |

Сравнивались сами байты, размеры и суммы. Штатный `merge-wasm.py`
отверг упаковку изменённой 0.64.0 с кодом 1 и требованием поднять пакет.
После отказа весь скачанный архив остался неизменным.

Пакет `takt-lang` и его запись в корневом `Cargo.lock` подняты до 0.65.0.
Сравнение разобранных lock подтвердило: это единственное изменение,
зависимости сохранены. Язык остаётся 0.19.0. Другие пакеты и политика
неизменяемого архива не менялись. `build-web.sh` берёт текущие версии
из манифеста пакета и константы языка; второй ручной записи не добавлено.

## Команды и границы проверки

Нативные CLI каждой версии собирались командой:

```sh
CARGO_TARGET_DIR=target/takt-757 CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 \
  cargo build --offline --locked -p takt-lang --bins -p takt-sim
```

Обе нативные сборки — код 0. Новый `taktc --version` сообщает
`taktc 0.65.0`, язык Takt 0.19.0.
Свежая WASM и identity запускались для каждой версии штатным скриптом:

```sh
CARGO_TARGET_DIR=target/takt-757 CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 \
  PRECHECK_STRICT=1 CARGO_NET_OFFLINE=true bash scripts/check-wasm.sh
```

Скрипт собирает ядро и экспорт раздельно в новом временном каталоге,
проверяет размер и сравнивает результат с собственными CLI. Базовая
сборка — код 0: 84 генерации, 6 трасс, 6 файлов экспорта.
Корпус матрицы здесь не выгружался: редакторских входов 0; это не
заявлено как проверка редакторского слоя или матрицы TAKT-753.

На исходной базе и после подъёма версии:

- `cargo metadata --offline --locked --filter-platform aarch64-apple-darwin --format-version 1` — 0.
- `cargo metadata --offline --locked --no-deps --format-version 1` — 0.
- `cargo fmt --check` — 0.
- `PRECHECK_STRICT=1 sh scripts/check-language-version.sh` и
  `sh scripts/check-version-tag.sh` — по 0.
- `sh scripts/test-language-version.sh`, `sh scripts/test-version-tag.sh` — по 0.
- `python3 scripts/test-wasm-sidecars.py` — 0, семь регрессий.

Полный `cargo metadata --offline --locked --format-version 1` вернул
101: в локальном кеше отсутствует `anstyle-wincon 3.0.11`.
Вариант с `--filter-platform wasm32-unknown-unknown` вернул 101:
отсутствует `js-sys 0.3.103`. Эти проверки не пройдены. Автоматическая
проверка разрешений отклонила `cargo fetch --locked`, поскольку
сетевое разрешение задачи ограничено публичными GET релизных файлов.
Загрузка не выполнялась, повторов и обхода не было. Нужные самим
сборкам зависимости доступны: свежая компиляция и identity проверяются
отдельно и не подменяют полную metadata всех платформ.

Шесть генерируемых снимков книги совпали с новым CLI:
`TAKTC=$PWD/target/takt-757/debug/taktc sh scripts/check-book-generated.sh` — 0.
Генерируемые файлы книги не правились. Изменения генератора TAKT-753
и документации TAKT-755 должны войти в финальную сборку у выкатчика.

## Новая упаковка и сохранение архива

Свежая WASM 0.65.0 и повторная identity — код 0: 84 генерации,
6 трасс и 6 файлов экспорта, редакторских входов 0.
Операция `takt_version` вызвана в обоих реальных модулях: пакет 0.65.0,
язык 0.19.0. Получены следующие байты:

| Модуль 0.65.0 | Размер, байт | SHA-256 |
| --- | --- | --- |
| Ядро | 3390133 | `2421973733221ed495d76d3ede541c891c78e6e93e7f31cc402fd0591789846a` |
| Экспорт | 4993010 | `a06a95f4682831dcbb43f7beaffa753a2ec1c896b1f7787288c448ff8050e356` |

Упаковка выполнялась штатным скриптом со справкой и обязательным Brotli:

```sh
CARGO_TARGET_DIR=target/takt-757 CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 \
  TAKT_WEB_DIST=/private/tmp/takt-757/final-dist \
  TAKT_HELP_REQUIRED=1 TAKT_BROTLI_REQUIRED=1 bash scripts/build-web.sh
python3 scripts/merge-wasm.py /private/tmp/takt-757/final-dist/wasm
python3 scripts/merge-wasm.py /private/tmp/takt-757/final-dist/wasm \
  /private/tmp/takt-757/published
python3 scripts/merge-wasm.py /private/tmp/takt-757/final-dist/wasm
```

Все четыре команды — код 0. Новые manifest и `version.json` согласованы
на пакет 0.65.0 и язык 0.19.0; размеры и SHA-256 соответствуют файлам.
Итоговый индекс содержит все шесть версий с `latest=0.65.0`.
Все 15 прежних файлов — по два модуля и manifest каждой версии —
побайтно сохранены в объединённом архиве. Исходный скачанный архив,
включая его прежний индекс, остался неизменным.

`sh scripts/compress-wasm.sh /private/tmp/takt-757/final-dist/wasm` —
код 0. Сжатие и штатная побайтовая проверка декодирования выполнены
для всех модулей, manifest и итогового индекса. Дополнительно независимо
декодированы gzip/Brotli всех 12 модулей; каждый совпал с исходными
байтами. После сжатия снова сверены суммы всех 15 старых файлов.

Это локальный кандидат из базы с TAKT-751 и новой пакетной версией.
После включения TAKT-753 выкатчик должен заново собрать оба модуля,
получить их окончательные SHA-256 и повторить упаковку, identity и полные
ворота. Эти локальные суммы не являются суммами будущего объединённого
выпуска. Сборки и упаковки не публиковались.

## Артефакты

Подробные логи и скачанный архив находятся в `/private/tmp/takt-757/`:
`baseline-comparison.json`, `https-checks.json`, `published-snapshot.json`,
`baseline-checks.json`, `final-checks.json`, `lock-check.json`,
`baseline-merge-check.json`, `packaging-checks.json`, `packaging-result.json`,
`module-versions.json`, логи нативной и WASM-сборки.
Это локальные артефакты проверки; они не публиковались.
