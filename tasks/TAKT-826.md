---
okf_version: 0.2
format: 2
type: Task
key: TAKT-826
list: ТАКТ
title: Генерация C теряет приоритет при раскрытии составных cond
status: todo
priority: high
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-820
  - TAKT-840
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T12:29:31Z
published: 2026-12-12T12:29:31Z
created: 2026-12-12T12:29:31Z
updated: 2026-12-12T12:29:31Z
anal:
  project: 22
  id: 2184
  version: 1
checksum: sha256:e5dc0a961cd5e8aa1751d26560603125859a85d9ce7b9d747c7bd54554b6a80f
---

## Что не так
Именованное условие с OR при подстановке в составное условие с AND теряет группировку в C. Native C выдаёт true там, где интерпретатор и Rust дают false. Найдено при QA TAKT-820 и независимо воспроизведено координатором.

## Как воспроизвести
```takt
in allow: bool;
in first: bool;
in second: bool;
out result: bool;
cond Either = first | second;
cond AllowedEither = allow & Either;
model Example {
    start Checking {
        always {
            result := false;
            if AllowedEither { result := true; }
        }
    }
}
start Main = Example;
```
Сценарий: allow=false, first=false, second=true, guard result=false.
Команда: takt-sim compare-scenario cond_precedence.takt -s cond_precedence.json --target c --target rust -o native.
Бинарник /private/tmp/takt-820/target/debug/takt-sim (0.19.0); исходная проба /private/tmp/takt-820/simple-interfaces/probes/cond_precedence.takt и .json; независимый отчёт /private/tmp/takt-826-coordinator/report.json, exit1.

## След
C status different: tick1,port result,expected=false,actual=true.
Rust status matched. Добавление явной пары скобок вокруг формулы Either устраняет расхождение в примере, но генератор обязан сохранять смысл без такой ручной меры.

## Что сделать
Исправить сохранение приоритетов и ассоциативности при раскрытии cond в C. Оценить C-HAL и остальные затронутые пути; проверить AND/OR/NOT, вложенность, сравнения и повторные ссылки. Регрессионная проверка должна скомпилировать и исполнить native C на различающих наборах входов.
**Не трогать:** ZIP и эквивалентную явную группировку TAKT-820, импорт TAKT-823, несвязанные лимиты/сервер.

## Где посмотреть глазами
Нового UI нет. Отчёт compare-scenario показывает matched для C и Rust, guard result=false выполняется.

## Готово, когда
Минимальная проба и различающие логические таблицы совпадают с эталоном без обязательных ручных скобок в объявлении cond; native-проверки и проверки затронутых модулей завершаются кодом0.
