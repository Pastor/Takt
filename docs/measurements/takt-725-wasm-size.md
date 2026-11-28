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

Пока не подтверждён.
