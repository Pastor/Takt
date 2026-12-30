---
okf_version: 0.2
format: 2
type: Task
key: TAKT-825
list: ТАКТ
title: "C/Rust не объявляют локальную константу, используемую только в pattern match"
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-820
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T11:57:32Z
published: 2026-12-12T11:57:32Z
created: 2026-12-12T11:57:32Z
updated: 2026-12-12T11:57:32Z
anal:
  project: 22
  id: 2182
  version: 1
checksum: sha256:3147db9b53ece1c5ecf26c1b7c7e864a7e8240105921d62ae6ec726d41f16549
---

## Что не так
Локальная константа модели, используемая только как шаблон match, присутствует в сгенерированном case/if, но её объявление не попадает в C/Rust. Интерпретатор проходит; native-сверка отвергается компиляторами C и Rust. Найдено в TAKT-820, независимо воспроизведено координатором.

## Как воспроизвести
```takt
in sample: u8;
out result: u8;
model Classifier {
    const FLOOR_ZERO: u8 := 0;
    start Checking {
        always {
            match sample {
                FLOOR_ZERO => { result := 0; }
                _ => { result := 1; }
            }
        }
    }
}
start Main = Classifier;
```
Сценарий проверяет sample=0/result=0 и sample=1/result=1.
Команда: takt-sim compare-scenario match_const.takt -s match_const.json --target c --target rust -o native.
Проверенный локальный бинарник 0.19.0: /private/tmp/takt-820/target/debug/takt-sim. Исходная проба: /private/tmp/takt-820/simple-interfaces/probes/match_const.takt и match_const.json. Независимый отчёт: /private/tmp/takt-825-coordinator/report.json, exit1.

## След
C: use of undeclared identifier CONST_SCENARIO_CLASSIFIER_FLOOR_ZERO, scenario.c:27.
Rust E0425: cannot find value SCENARIO_CLASSIFIER_FLOOR_ZERO, scenario.rs:50.

## Что сделать
Исправить учёт ссылок на константы в pattern match при сборе/эмиссии объявлений. Проверить все затронутые backend, диапазоны/перечисления/импорт/локальные и общие const по фактическому пути. Регрессионный тест должен скомпилировать и выполнить native-код, а не только искать строку.
**Не трогать:** ZIP TAKT-820 и текущий эквивалентный if/elseif-обход, несвязанные изменения импорта TAKT-823, серверные лимиты.

## Где посмотреть глазами
Нового интерфейса нет. Native-отчёт: цели C/Rust matched вместо error; sample 0/1 корректно классифицируется.

## Готово, когда
Минимальная проба компилируется и исполняется в C/Rust, соответствует интерпретатору, проверки затронутых модулей проходят с кодом 0 и аналогичные backend оценены по фактическому изменению.
