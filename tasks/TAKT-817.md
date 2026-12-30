---
okf_version: 0.2
format: 2
type: Task
key: TAKT-817
list: ТАКТ
title: "C: подстановка именованного условия с OR теряет группировку"
status: todo
priority: none
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-816
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-04T15:18:50Z
published: 2026-12-04T15:18:50Z
created: 2026-12-04T15:18:50Z
updated: 2026-12-04T15:18:50Z
anal:
  project: 22
  id: 2109
  version: 1
checksum: sha256:3970d87eb0b2e724caaebbb78cd40a6d327e3989df5c5373179181e5816548ca
---

## Что не так
При генерации C именованное условие с корневым OR без внешних скобок вставляется внутрь AND без сохранения приоритета. Эталон и Rust сохраняют смысл, C разрешает лишний переход.

## Как воспроизвести
В модели штабелятора TAKT-816: cond CarryHeight = (sense_loaded & pos_lift = 1) | (!sense_loaded & pos_lift = 0); затем ref MovingToCell: lift_done & ForkRetracted & !lift_busy & CarryHeight;. Сверка roundtrip --target c,rust: C SIGABRT в TransportInterlock на такте6, Rust matched. Исходная строка C: if (lift_done && ... && (loaded && pos_lift == 1) || (!loaded && pos_lift == 0)). Во второй ветви OR потеряны предпосылки lift_done и прочие.

## След
TAKT-816: /tmp/stacker-cycle-compare/report.json, c/scenario.c около строки1290, /tmp/cycle-c-debug. Явные внешние скобки вокруг всей CarryHeight устраняют расхождение; /tmp/stacker-cycle-compare2/report.json c/rust matched. Обход применён в примере; компилятор пока не исправлялся.

## Что сделать
Сохранять приоритет раскрываемого cond независимо от авторских скобок; добавить регрессию C против эталона для OR внутри AND и отрицания. Проверить другие цели без предположения, что дефект только в C. Не менять семантику условия и проект штабелятора без необходимости.

## Где посмотреть глазами
Сгенерированный C для условия перехода; видимого UI-дефекта без прогона нет.

## Готово, когда
C и эталон совпадают без дополнительных авторских скобок; тест приоритетов зелёный.
