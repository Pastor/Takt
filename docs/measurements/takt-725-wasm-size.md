# TAKT-725: размер WASM-ядра

## RED

Исходный commit `49d45a89` повторно проверен официальным
`scripts/check-wasm.sh` с `PRECHECK_STRICT=1`, стандартным профилем `wasm`
и лимитом по умолчанию 3700 КиБ. Результат: exit 1, ядро 3862 КиБ,
экспорт 5608 КиБ. Лимит не переопределялся. Лог:
`/private/tmp/takt-725-red-wasm.log`.

Команда:
```
PRECHECK_STRICT=1 CARGO_TARGET_DIR=/private/tmp/takt-725-target \
TAKTC=/private/tmp/takt-724-target/debug/taktc \
TAKT_SIM=/private/tmp/takt-724-target/debug/takt-sim \
bash scripts/check-wasm.sh
```

Измерение порождённого LALRPOP-парсера из прежнего кэша:
до портовых стрелок — 3 183 795 байт и 1138 action-функций;
после — 3 639 663 байт и 1223 action-функции.
Это наблюдение о росте парсера, а не утверждение о включении растеризатора.
В `build.rs` с марта 2026 принудительно отключён штатный lane-table
алгоритм LALRPOP (`LALRPOP_LANE_TABLE=disabled`).

## Проверяемая гарантия

Уменьшить таблицы/код парсера при неизменных грамматике, токенах,
AST и семантике. Реальная оптимизированная сборка должна пройти прежний
лимит и полный WASM identity. Валидные и невалидные программы проверяются
наборами syntax/semantic/LSP/lib/targets/sim и сравнением с исходной сборкой.

## GREEN

Штатный lane-table алгоритм включён явно для воспроизводимости, без зависимости
от внешнего значения `LALRPOP_LANE_TABLE`. Встроенный генератор теперь работает
с 882 состояниями вместо 4872; его Rust-исходник — 1 995 652 байта вместо
3 639 663. Грамматика, токены, AST и семантический код не менялись.

История отключения: `c5c2703d1` от 2026-03-22 (`AI testing`), без объяснения
причины. Исходники закреплённого LALRPOP `f67f874` подтверждают, что lane-table
является штатным алгоритмом по умолчанию. Возврат к нему не меняет класс LR(1).

`force_build(true)` нужен для корректного инкрементального обновления:
LALRPOP иначе считает неизменный `.lalrpop` свежим даже после смены алгоритма
в `build.rs`. Сам build script запускается Cargo лишь при изменении входов.
На первом A/B-прогоне обнаружен именно такой старый артефакт; его размер
не выдавался за результат новой генерации.

Повтор той же официальной команды с нативными инструментами текущего дерева
`TAKTC=/private/tmp/takt-725-target/debug/taktc` и
`TAKT_SIM=/private/tmp/takt-725-target/debug/takt-sim` завершился **exit 0**.
Лимит 3700 КиБ и `PRECHECK_STRICT=1` не менялись. Лог:
`/private/tmp/takt-725-green-wasm.log`.

| Артефакт | До, байт | После, байт | После, КиБ |
| --- | ---: | ---: | ---: |
| Ядро | 3 954 892 | 3 144 296 | 3070 |
| Экспорт | 5608 КиБ (округление проверки) | 4 932 825 | 4817 |

Экономия ядра — 810 596 байт. SHA-256 результата:

- ядро: `11d5dd54f978daaec34898e7c3b57150adee009ed969856d9d911841f94509ee`;
- экспорт: `22f1729cfc1703346bf38280fc7ca4233e9453c209c6e66e4368c72ccc0455ba`.

Официальная identity: 84 компиляции, 6 трасс, 1032 редакторских входа,
6 файлов экспорта. Это настоящие optimized WASM-артефакты, не debug-сборка.

## Проверки совместимости

Полные native-наборы на новой генерации:
`cargo test -p takt-lang --all-features --lib --test syntax --test semantic
--test lsp --test targets`: lib 1277, LSP 177, semantic 876, syntax 387,
targets 636 PASS. Лог `/private/tmp/takt-725-native.log`.

Собственная дифференциальная проверка 223 входов (invalid/broken fixtures,
160 детерминированных удалений текста, глубины 256/512/1024/2048):
207 совпали по полному выводу, 16 различаются только хвостом «ожидалось …»
у `SY-002`. После исключения этой подсказки 223/223 совпали по коду возврата,
форматированному выводу, числу и порядку ошибок и проблемным токенам.
Артефакт `/private/tmp/takt-725-differential-fmt.json`.

Независимый проверяющий сопоставил ещё 213 случаев, включая 198 invalid:
коды, позиции, порядок, число ошибок и recovery совпали во всех случаях.
Списки ожидаемых токенов могут стать короче: буквальная идентичность всего
текста синтаксических диагностик не обещается. Это принятая координатором
граница; язык и портовые диагностики не меняются. Артефакт:
`/private/tmp/takt725-review-med0sm6e/results.json`.

## Дополнительные проверки

Повтор `--test targets` с реальными MatIEC/Verilator/Yosys:
`PATH=/private/tmp/takt-deploy-tools/oss-cad-suite/bin:$PATH`,
`IEC2C_PREFIX=/private/tmp/takt-deploy-tools/matiec` — 636 PASS (72,03 с).
Лог `/private/tmp/takt-725-targets-real.log`.

`cargo test -p takt-sim --all-features --test sim` — 217 PASS;
`cargo test -p takt-wasm --lib` — 60 PASS. Логи:
`/private/tmp/takt-725-sim.log`, `/private/tmp/takt-725-wasm-lib.log`.
Все cargo-команды используют `CARGO_TARGET_DIR=/private/tmp/takt-725-target`.

Независимый прогон координатора на `fc27ae5`:
syntax/semantic/LSP 1440 PASS, sim 217 PASS, WASM 60 PASS.

`cargo fmt --all -- --check`, проверки комментариев, каталогов сообщений,
размеров модулей, исчерпывающих обходов и версии языка — exit 0.
`cargo clippy -p takt-lang -p takt-sim -p takt-wasm --all-targets
--all-features -- -D warnings` — exit 0, 14,74 с;
лог `/private/tmp/takt-725-clippy.log`.

## Границы

Полный precheck и выкатка относятся к отдельной сессии. Стенд не менялся,
merge/push/deploy не выполнялись. Процент покрытия строк не измерялся.
IntelliJ-тесты не повторялись: генератор не затрагивает Kotlin-лексер,
а известная ошибка Gradle `IBM_SEMERU` описана в отчёте TAKT-724.
