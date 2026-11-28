# TAKT-724: доказательства TDD

Постановка: aNaL, проект 22, дело 1988. Дата: 2026-11-28.
Исполнитель GPT-6, дерево `/private/tmp/takt-724`, ветка
`codex/takt-724-port-operators`. Статус: реализация проверяется;
граница стрелок в `for` ожидает решения владельца. Merge/push/deploy не выполнялись.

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
| Синтаксис, формат и покрытие конструкций примерами | `cargo test -p takt-lang --all-features --test syntax` | 386 passed |
| Направления, типы, параметры, диагностики и старые программы | `cargo test -p takt-lang --all-features --test semantic` | 875 passed |
| Общая семантика, const eval, AST и компилятор | `cargo test -p takt-lang --all-features --lib` | 1277 passed |
| Редакторный слой | `cargo test -p takt-lang --all-features --test lsp` | 177 passed |
| Генераторы и их матрицы | `cargo test -p takt-lang --all-features --test targets` | 636 passed |
| Такты и однократность вызовов, включая индекс назначения чтения | `cargo test -p takt-sim --all-features --test sim` | 216 passed |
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
- IntelliJ Gradle-тесты лексера и подсветки запущены с установленным JDK 25
  и временным `GRADLE_USER_HOME=/private/tmp/takt-724-gradle`; первая загрузка
  зависимостей ещё выполняется. PASS до завершения не заявлен.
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
