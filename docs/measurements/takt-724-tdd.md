# TAKT-724: доказательства TDD

Постановка: aNaL, проект 22, дело 1988. Дата: 2026-11-28.
Исполнители GPT-6: исходное дерево `/private/tmp/takt-724`, продолжение
в `/private/tmp/takt-724-final`, ветка `codex/takt-724-command-boundary`.
Статус: реализация завершена, граница `for` подтверждена владельцем. Merge/push/deploy не выполнялись.

Пользователь хочет обозначать направление портового обмена стрелкой,
сохранив `:=` и прежнее чтение портов. Владелец подтвердил обе стрелки
для `inout`. Проверяемая гарантия: стрелки дают тот же результат, что
соответствующие присваивания; направления, типы и единственный писатель общие.

## RED и GREEN

- `69e2061`: тест `port_operators_accept_input_and_output` падает с `SY-002`.
  Команда: `cargo test -p takt-lang --test semantic port_operator_tests`.
  Результат: 1 failed, 2 passed; `/private/tmp/takt-724-red.log`.
- `04f9e59`: минимальная реализация даёт 3 passed той же командой;
  `/private/tmp/takt-724-green.log`.
- Последующая матрица покрывает литералы без пробелов, составные носители,
  направления, типы, затенение, диапазоны отказов, цепочки, старые сравнения,
  специализацию параметров, генераторы и однократность вычисления.

Все cargo-команды запускаются с `CARGO_TARGET_DIR=/private/tmp/takt-724-target`.

## Проверки

| Гарантия | Команда / проверка | Фактический результат |
| --- | --- | --- |
| Синтаксис, формат и покрытие конструкций примерами | `cargo test -p takt-lang --all-features --test syntax` | 387 passed |
| Направления, типы, параметры, диагностики и старые программы | `cargo test -p takt-lang --all-features --test semantic` | 876 passed |
| Общая семантика, const eval, AST и компилятор | `cargo test -p takt-lang --all-features --lib` | 1277 passed |
| Редакторный слой | `cargo test -p takt-lang --all-features --test lsp` | 177 passed |
| Генераторы и их матрицы | `cargo test -p takt-lang --all-features --test targets` | 636 passed |
| Такты и однократность вызовов, включая индекс назначения чтения | `cargo test -p takt-sim --all-features --test sim` | 217 passed |
| Браузерный мост, четыре цели и редакторные ответы | `cargo test -p takt-wasm --lib` | 60 passed |
| Компилируемость браузерной платформы | `cargo check -p takt-wasm --target wasm32-unknown-unknown --lib` | exit 0 |
| Rust lint по затронутым крейтам | `cargo clippy -p takt-lang -p takt-sim -p takt-wasm --all-targets --all-features -- -D warnings` | exit 0 |
| Примеры книги под реальными инструментами | `PRECHECK_STRICT=1 scripts/check-book-targets.sh` | 124 пары; 16 документированных границ; exit 0 |
| Примеры текста глав | `scripts/check-book-chapter-examples.py` | 164 блока, 129 разобрано, 7 обещаний; exit 0 |
| Качество диагностик | `scripts/check-diagnostic-quality.py` | 2821 сообщения, 83 достигнутых кода; exit 0 |
| Сообщения, реестр кодов книги, ключевые слова, glyphs, версия языка, размер модулей, исчерпывающие обходы | соответствующие `scripts/check-*` | exit 0 |

Журналы: `/private/tmp/takt-724-syntax-final.log`, `/private/tmp/takt-724-final-syntax-semantic.log`,
`/private/tmp/takt-724-lang-all.log`, `/private/tmp/takt-724-sim-full.log`,
`/private/tmp/takt-724-wasm-full.log`, `/private/tmp/takt-724-wasm32.log`,
`/private/tmp/takt-724-clippy.log`, `/private/tmp/takt-724-book-targets-final.log`,
`/private/tmp/takt-724-book-examples.log`, `/private/tmp/takt-724-diagnostics.log`.
Диагностический скрипт использовал локальную ссылку
`target/precheck/debug/taktc` на действительно собранный бинарник этого дерева;
скрипт не поддерживает переопределение пути переменной окружения.

Для строгой книги окружение:
`PATH=/private/tmp/takt-deploy-tools/matiec/bin:/private/tmp/takt-deploy-tools/oss-cad-suite/bin:$PATH`,
`IEC2C_LIB=/private/tmp/takt-deploy-tools/matiec/share/matiec/lib`,
`TAKTC=/private/tmp/takt-724-target/debug/taktc`.
Предварительные прогоны выявили отсутствующие PATH/путь IEC-библиотеки;
приведён итоговый строгий прогон с реальными инструментами, без пропусков из-за их отсутствия.

## Ограничения

- Полный precheck не запускался: он относится к отдельной выкатке.
- Процент покрытия строк не измерялся; перечислены проверяемые гарантии и фактические наборы.
- Live UI и установленный IntelliJ не запускались. Изменений интерфейса нет.
- IntelliJ-тесты лексера и подсветки не стартовали: Gradle `9.7.0` под
  установленным Homebrew JDK `25.0.5.1` завершился на конфигурации с
  `Class org.gradle.jvm.toolchain.JvmVendorSpec does not have member field
  'org.gradle.jvm.toolchain.JvmVendorSpec IBM_SEMERU'`.
  Команда `./gradlew test --tests org.takt.intellij.TaktLexerTest --tests
  org.takt.intellij.TaktSyntaxHighlighterTest`, временный
  `GRADLE_USER_HOME=/private/tmp/takt-724-gradle`, журнал
  `/private/tmp/takt-724-intellij.log`; `BUILD FAILED in 10m 46s`.
  PASS не заявлен; инфраструктура Gradle в эту задачу не включена.
  Проверен исходный diff: `<-` добавлен к существующему списку двухсимвольных
  `OPERATOR`; focused-тест `testPortArrows` проверяет обе стрелки и отсутствие
  `BAD_CHARACTER` на `led<-1; sensor->sample;`. Это чтение исходников,
  не выполненный тест IntelliJ.
- Документированное ограничение body goto сохраняется: переход в телах имеет
  прежний укрупнённый диапазон, как у `:=`; точное rename покрывается тестами.

## Независимая сверка координатора

Координатор собрал настоящий baseline `b7b5bf1a` в основном дереве и
сравнил восемь прежних выражений с актуальным бинарником, по четырём
целям C/Rust/ST/SV: **32 из 32** совпали побайтно и по коду возврата.
Включены отрицательный литерал, i64 MIN, дробь, экспонента, арифметический
хвост, степень, cast и двойной минус. Это отдельное доказательство против
предыдущей реализации; сравнение со spaced oracle его не заменяет.
Артефакт: `/private/tmp/takt724-baseline-1wxtog2i/results.json`:
`baseline=b7b5bf1a`, `total=32`, `passed=32`, `failures=[]`.

## Завершение после решения о for

Владелец подтвердил: стрелки разрешены только отдельными командами тела.
Заголовок `for` сохраняет прежние выражения и `:=`; `x<-y` остаётся
сравнением `x < -y`. `CommandExpr` отделён от `StatementExpr`, а
`SimpleStatement` параметризован формой выражения для тела либо заголовка.
Стрелки работают внутри тела цикла и вложенных блоков; чтение через `->`
в инициализации и шаге отвергается, запись через `<-` там не создаётся.

- RED `9a2b620`: `port_operators_keep_legacy_for_header_comparisons`
  падает с `SE-134`; `port_operators_are_commands_outside_for_headers`
  падает, поскольку `->` ещё принимается в заголовке.
  Журналы: `/private/tmp/takt-724-for-red-semantic.log`,
  `/private/tmp/takt-724-for-red-syntax.log`.
- GREEN `d063153`: те же наборы `port_operator_tests` дают 15 semantic,
  6 syntax и 4 sim PASS. Команды:
  `cargo test -p takt-lang --test semantic port_operator_tests`,
  `cargo test -p takt-lang --test syntax port_operator_tests`,
  `cargo test -p takt-sim --test sim port_operator_tests`.
  Журналы `/private/tmp/takt-724-for-green-{semantic,syntax,sim}.log`.
- Старый шаг сравнения и его spaced-форма дают побайтно один код C/ST/Rust;
  в SV обе формы сохраняют прежнюю документированную границу `SV-002`
  (шаг не разворачивается в синтезируемую схему). Это проверка равенства
  поведения, а не утверждение поддержки произвольного шага в SV.
- Итоговый полный прогон указанными выше командами: lib 1277, LSP 177,
  semantic 876, syntax 387, targets 636, sim 217, WASM 60 PASS.
  Журналы `/private/tmp/takt-724-for-final-{lang,sim,wasm}.log`.
  Clippy, wasm32 и fmt exit 0; журналы
  `/private/tmp/takt-724-for-final-{clippy,wasm32,build}.log`.
- Независимый повтор координатора на `d0631535`: syntax/semantic/LSP
  1440 PASS, sim 217 PASS, WASM 60 PASS, `git diff --check` exit 0.
  Настоящий baseline `b7b5bf1a` и новый компилятор: 4/4 сравнения `for`
  совпали (C/Rust/ST побайтно; SV оба `rc=1`, `SV-002`). Артефакт
  `/private/tmp/takt724-for-baseline-kx98zo2n/results.json`.

Процент покрытия строк не измерялся; отказы и успешные сценарии границы
покрыты перечисленными интеграционными тестами. Полный precheck и выкатка
по-прежнему относятся к следующей отдельной стадии.

Финальная проверка книги на свежем бинарнике продолжения также прошла:
`scripts/check-book-chapter-examples.py` — 164 блока, 129 разобрано,
7 обещаний, долга 0; `PRECHECK_STRICT=1 scripts/check-book-targets.sh` —
124 пары, 16 документированных границ. Окружение совпадает с указанным
выше, `TAKTC=/private/tmp/takt-724-target/debug/taktc`. Журналы
`/private/tmp/takt-724-for-final-book-{examples,targets}.log`.
`check-comments.py` — 1848 файлов, нарушений нет; остальные повторные
структурные и документальные проверки перечислены в журналах
`/private/tmp/takt-724-for-final-{messages,keywords,book-diagnostics,glyphs,version,modules,exhaustive,comments}.log`.
