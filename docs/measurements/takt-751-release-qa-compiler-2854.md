# Независимая проверка компилятора выпуска 2854

1 декабря 2026 года. Проект aNaL 22, исполнитель GPT-6.
Ветка `codex/takt-sv-release-qa-compiler` создана от точного
`9c374b24f763f98b428510b231da86015b790550`.
Прочитаны AGENTS.md, RTK.md, R80, R84, S45 и все 23 постановки.
Исходники продукта, проверки, ожидания и данные стенда не менялись.

## Публичная сборка

Свежие HTTPS GET `https://pastor.axatel.ru/takt/version.json` и `/health`
подтвердили build **2854**, commit **9c374b24f763**, branch `v2`,
пакет **0.65.0**, язык **0.19.0**, bundle **9a5a3363b438**, status `ok`.
Публичный ответ содержит 12 знаков SHA; полный SHA задан исходным Git-деревом.
Все назначенные дела перед проверкой имели статус `check`.

| Модуль 0.65.0 | Размер, байт | SHA256 |
|---|---:|---|
| core | 3382290 | `0f5fb23f8a7a2e6b5df9a311f064265afcf0a5d7f02b8abfdf4d266bf5007474` |
| export | 4981962 | `bf8cd99a05aed374ee424b43ebbedb0c978c3d1b9000331e33f9fe09de15c976` |

Скачаны 54 файла: raw, gzip и Brotli обоих модулей и manifest для
0.62.2/0.62.3/0.62.4/0.63.0/0.64.0/0.65.0. Размеры и SHA совпали с manifest;
все сжатые варианты декодируются в соответствующий raw. Дополнительно
24 HTTPS-запроса с Accept-Encoding подтвердили Content-Encoding и точные
переданные sidecar-байты для каждого модуля всех шести версий.

15 старых raw/manifest совпали с историческими хешами TAKT-757.
Все 45 старых файлов, включая сжатые, совпали с сохранённым перед выкаткой
снимком `backup.wasm_before` из
`/private/tmp/takt-751-release-gates-7/remote-verification.json`.
Это сравнение свежих публичных байтов с прежним снимком, а не повторное
наблюдение прошлого стенда. Локальная пробная упаковка TAKT-757 имеет
другие gzip-байты; её нельзя использовать вместо снимка опубликованного архива.

Публичные core/export исполнены через настоящий WebAssembly runtime Node.
Собственные CLI точного SHA дали тот же результат: **84 генерации,
6 трасс, 1032 редакторских входа, 6 экспортных файлов**, код 0.
Первый запуск без выгруженного корпуса имел 0 редакторских входов;
после штатного matrix_corpus_is_exported_for_editor_plugins проверка
повторена с полным корпусом. Старые версии не выдаются за текущий runtime.

Полная книга заново собрана в HTML; производная справка имеет 431 заголовок.
`make -C book pdf` также завершился кодом 0; свежий PDF Subject содержит
Typed Automata Kernel and Toolchain.
Она побайтно равна публичному `b/9a5a3363b438/help.html`, SHA256
`516b9cfaf7aaec3981e43231c16ab633fa8749be2216c24652e5d628cfa75f20`.
Первоначальные предположения об адресах `help/index.html` и `book.pdf`
дали 404; фактический адрес справки взят из сборочного скрипта.

## Исполнение RTL и пользовательские команды

Свежая собственная сборка CLI с all-features: код 0.
`taktc` и `takt-lsp` сообщают 0.65.0/язык 0.19.0;
`takt-sim` имеет собственную версию 0.17.0. Все три сообщают contract=1.

Исходная четырёхотсчётная проба через CLI и настоящий Verilator:
SV и SV-MMIO дают **0,0,0,1**, код 0. Исходная проба внешних часов:
все **54 пары** совпали для SV/SV-MMIO × case/table, код 0.
Байты моделей, сценария, драйверов и эталона сравнены с e636499b/c8394d88;
они сохранены. Точка выборки не сдвигалась.

Дополнительно скачанный публичный core породил RTL обеих исходных проб
для SV/SV-MMIO × case/table: **8 генераций**, побайтно равных свежему CLI.
Именно эти файлы прошли Verilator `--lint-only -Wall`, Yosys synthesis
и настоящее исполнение Verilator с исходными драйверами и эталонами.
Все восемь проверок дали 0. Получение текста SV в Node отдельно
от исполнения RTL не считалось доказательством временной эквивалентности.

| Свежая проверка | Результат |
|---|---|
| conformance_sv_time_tests | 14 passed, 0 failed/ignored; 320.99 с |
| conformance_time_implementation | 10 passed, 0 failed/ignored |
| verify | 66 passed, 0 failed/ignored |
| scenario_compare | 23 passed, 0 failed/ignored |
| WASM execution | 7 passed, 0 failed/ignored |
| CLI-пробы матрицы | 50/50 |
| Примеры книги под C/ST/Rust/SV | 128 пар; 16 штатных границ; инструментальных отказов нет |
| Generated comments | 10 отрицательных/положительных проб; 85 файлов/85 шапок |

Временные регрессии исполняют Verilator/Yosys и охватывают
0/1/2/3/255/256t, reset с приоритетом над enable, паузы, повторный вход,
every, корень/вложения, case/table, обе SV-цели, start End и пропуск сроков.
Сверка сценария проверяет настоящий расходящийся backend, точные u64,
структуры, вложенные таймеры, отсутствие toolchain и неподдержанные формы.
Verify проверяет CLI/JSON schema_version=1, пять статусов, scope,
абстракции и непроверенный smt; отсутствие доказательства не стало успехом.

Отдельные 12 CLI-прогонов сохранены: четыре регулярных сценария дают
точные типизированные 0,0,0,1 и равные reference/target trace;
восемь нерегулярных time_ms дают код 1/error до создания эталона и цели.

## Настоящая IntelliJ

Свежие prepareSandbox/test: **110 тестов**, 0 ошибок/пропусков, код 0.
Настоящая Community 2024.2.5, IC-242.24807.4, LSP4IJ 0.20.1:
unitTestMode=false, headless=false, отдельные config/system/plugins/log.
Пользовательская IntelliJ и sier4-camunda не выбирались и не менялись.

Первый свежий запуск выявил непригодное предусловие старого пускателя:
`/private/tmp/takt-750-old` содержал ссылки на установленные CLI,
которые уже обновились до 0.65.0. Сценарий ожидал отказ совместимости,
остановился на Apply old, затем пускатель завершился по таймауту 124.
Это не объявлено дефектом продукта и не скрыто успешным повтором.

Для повтора настоящие старые CLI 0.62.2 собраны офлайн из Git
`151bdcd8^`, полный SHA сохранён в evidence summary. У них действительно
нет --capabilities. Продукт и сценарий не правились. Новый профиль
`/private/tmp/takt-2854-qa-compiler/ide-legacy-fixed` завершил сценарий
и пускатель кодом **0**, BUILD SUCCESSFUL.
Проверены Settings Apply/OK, Compile, Simulate, initialize/didOpen/takt/graph,
contract=2, старые CLI, отсутствующие файлы, повторные Apply и восстановление.
Проверка журнала на синхронный вызов CLI с EDT дала 0.
Прежнее IDE-доказательство от 30 ноября использовалось только как инструкция.

## Индивидуальные критерии дел

| Дело, id | Что проверено в этой сессии |
|---|---|
| TAKT-716, 1972 | Typed Automata Kernel and Toolchain в README, книге и IntelliJ; опубликованная справка соответствует |
| TAKT-733, 2009 | Исторический критический отчёт со срезом 9765c774, сравнением пяти семейств, свидетельствами и границами; его старые дефекты не выданы за нынешние |
| TAKT-734, 2010 | 10 временных conformance, 23 scenario_compare, реальные MatIEC/C/Rust и вложенные after/every |
| TAKT-735, 2011 | 14 SV-временных регрессий, вложенный after/every, повторный вход/reset/enable, Verilator/Yosys |
| TAKT-736, 2012 | Матрица 14×8 согласована с книгой/README; 50 CLI-проб и 50 Git-свидетельств |
| TAKT-737, 2013 | 66 verify; действительные CLI/JSON, статусы/границы и отсутствие успеха для smt |
| TAKT-738, 2014 | Пробы защит всех семи целей повторены; ADR2611300 v3 прочитана, остаётся draft; умолчания не менялись |
| TAKT-744, 2020 | 23 scenario_compare, позитивные и негативные реальные исполнения, 12 сохранённых CLI-прогонов |
| TAKT-749, 2025 | 11 пар и 2 отдельные формы, C/Rust, fmt идемпотентность/комментарии и 5 граничных отказов; рекомендации не приняты за владельца |
| TAKT-750, 2026 | 110 plugin tests и свежий полный настоящий IDE-сценарий с исправленным локальным предусловием старых CLI |
| TAKT-751, 2027 | Исходные 4 отсчёта, строгие граничные регрессии, публичный WASM → настоящее RTL |
| TAKT-753, 2029 | Исходные 54 отсчёта × 4 формы, постоянные временные регрессии, публичный WASM → настоящее RTL |
| TAKT-755, 2031 | Diff fd1e0870: ровно 30 замен в авторской прозе четырёх документов; прочие байты сохранены; style/selftest 0 |
| TAKT-756, 2032 | Структура тематической цели принята checker/selftest; все 7 прежних execution-тестов прошли |
| TAKT-757, 2033 | Текущий пакет 0.65.0/язык 0.19.0, публичные суммы/исполнение и сохранение прежних 45 файлов |
| TAKT-758, 2034 | 9 повреждений × 8 режимов = 72 настоящих отказа нижней границы; gate inputs/selftest 0 |
| TAKT-759, 2035 | Сборка CLI на строке 428 раньше checker на 438/439; реальные 10 проб и 85 файлов дали 0 |
| TAKT-760, 2036 | Точные четыре регулярные трассы 0,0,0,1 и восемь нерегулярных отказов, весь scenario_compare 23/23 |
| TAKT-761, 2037 | Python 3.15.2, fontTools 4.69.1, brotli 1.2.1; настоящая строгая проверка шрифтов и её самопроверка 0 |
| TAKT-762, 2038 | Все 50 свидетельств в base 971f6630; 7 Git-отказов; старый base даёт ровно 4 отсутствия; архивные режимы сохранены |
| TAKT-763, 2039 | Свой loopback PG57854: UTF8/libc/ru_RU.UTF-8, lower/ILIKE/FTS и исходные retention 7/7; штатно остановлен |
| TAKT-764, 2040 | neighbour_order.takt равен прежним байтам; 128 пар книги и 7 execution; действующие ссылки работают |
| TAKT-765, 2041 | Diff 7958636c содержит ровно пять чисел 112/18/7/116/36; checker/selftest 0 |

755–765 проверяют подготовку и состав выпуска локально; отдельные
изменения работающего стенда этим карточкам не приписываются.

Все 23 назначенных дела получили отдельные отчёты checked и статус test:
TAKT-716, TAKT-733–738, TAKT-744, TAKT-749–751, TAKT-753, TAKT-755–765.
Непереведённых назначенных дел нет. Повторное чтение TAKT-752/754
подтвердило todo; эти дела не менялись. Другие девять веб-дел этой
сессией не переводились. Состояние ADR2611300 осталось draft.

## Команды, артефакты и границы

Все проверки использовали CARGO_TARGET_DIR=$PWD/target/qa-2854,
CARGO_BUILD_JOBS=2, MAKEFLAGS=-j2 и Python PATH
`/Users/pastor/.local/share/takt-verification-tools/bin:$PATH`.
Для старых CLI использован вложенный изолированный `qa-2854/legacy`.
Ссылка target/precheck → qa-2854 обслуживала прежние скрипты с фиксированным путём.
Основные команды:

```sh
cargo build --offline --locked --all-features --bin taktc --bin takt-sim --bin takt-lsp
cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_sv_time_tests -- --test-threads=1 --nocapture
cargo test --offline --locked --all-features -p takt-sim --test conformance conformance_time_implementation -- --test-threads=1 --nocapture
cargo test --offline --locked --all-features -p takt-sim --test sim scenario_compare -- --test-threads=1 --nocapture
cargo test --offline --locked --all-features -p takt-lang --test verify -- --test-threads=2
cargo test --offline --locked -p takt-wasm --test execution -- --test-threads=2 --nocapture
python3 scripts/check-target-capabilities.py --check-git --self-test
python3 scripts/check-target-capabilities.py --check-git --probe "$CARGO_TARGET_DIR/debug/taktc"
python3 docs/measurements/takt-762-reproducer.py
TAKTC="$CARGO_TARGET_DIR/debug/taktc" sh scripts/check-book-targets.sh
node scripts/check-wasm-identity.mjs /private/tmp/takt-2854-qa-compiler/public/wasm/0.65.0/takt.wasm "$CARGO_TARGET_DIR/debug/taktc" "$CARGO_TARGET_DIR/debug/takt-sim" /private/tmp/takt-2854-qa-compiler/public/wasm/0.65.0/takt-export.wasm
```

Точные дополнительные команды, коды, HTTP-заголовки и хеши:
[summary.json](takt-751-release-qa-compiler-2854-evidence/summary.json).
Сводный свежий журнал:
[checks.log.gz](takt-751-release-qa-compiler-2854-evidence/checks.log.gz).
Снимки собственной IDE:
[good](takt-751-release-qa-compiler-2854-evidence/settings-good.png),
[contract2](takt-751-release-qa-compiler-2854-evidence/settings-contract2.png),
[old](takt-751-release-qa-compiler-2854-evidence/settings-old.png),
[missing](takt-751-release-qa-compiler-2854-evidence/settings-missing.png),
[recovery](takt-751-release-qa-compiler-2854-evidence/restored-settings.png).
Полные входы, промежуточные файлы, RTL и команды сохранены в
`/private/tmp/takt-2854-qa-compiler/`.

Полный precheck и выкатка в этой QA-сессии не запускались.
Прежний full gate 0 и числа 4434/7, 84/6/1032/6, web186, server61+80
относятся к предыдущей сессии выкатчика, а не к этому прогону.
Авторизованный веб-UI и девять других дел проверяет параллельная QA.
Новых учёток, задач и тестовых данных стенда не создавалось;
SSH, docker exec, производственный SQL и миграции не применялись.
TAKT-752/754 остаются вне выпуска; их исправление не заявляется.
Физические FPGA/ПЛК и другие версии IntelliJ не проверялись.

Автоматическая проверка отклонила сообщение координатору, не признав
разрешение писать в указанный чат. Повторной отправки и обхода не было;
полный итог доступен координатору через wait_threads.
