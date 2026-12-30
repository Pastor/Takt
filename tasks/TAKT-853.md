---
okf_version: 0.2
format: 2
type: Task
key: TAKT-853
list: ТАКТ
title: "Не оставлять static C-функции, используемые только недостижимыми моделями"
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-823
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T19:53:05Z
published: 2026-12-12T19:53:05Z
created: 2026-12-12T19:53:05Z
updated: 2026-12-12T19:53:05Z
anal:
  project: 22
  id: 2213
  version: 1
checksum: sha256:3df53a640a833b7975cff5b7264cf01bff016c102492964c2622b76a1693ecf7
---

## Что не так
Свежая независимая QA3058 нашла baseline без import: функция вызывается только из неисполняемой модели, корневая модель её не использует. PublicWASM0.70.2 и0.70.3 одинаково оставляют static App_advance в C; строгий cc -Wall -Wextra -Werror -c отказывает на unused-function. Контроль с просто неиспользуемой fn без такой модели успешно prune. Это не новая регрессия823 и не блокировка остальных17проверенных задач.

## Как воспроизвести
Точный source/probe в /private/tmp/takt-823-qa-3058/, результаты unreachable-function-compile.json и baseline probes. Сравнить генерацию обоими сохранёнными публичными WASM и реально скомпилироватьполученныйC. Координатор прочитал JSON: обеexit1 на app.c:10:16 unused App_advance.

## След
static uint8_t App_advance(uint8_t value) остаётся в обоих generated app.c. Соответствующая модель не исполняется/не генерирует вызов; -Wunused-function становится -Werror.

## Что сделать
Связать owning анализ использования функций с реальной достижимостью моделей/ветвей после prune. Удалять только недостижимое; сохранить функции, вызываемые корнем/достижимыми моделями/другими функциями/включёнными guards по действующему контракту. Проверить plainC/C-HAL и соседние поддерживаемые цели гдеприменимо. Не подавлять warning атрибутом/флагом и не добавлять искусственный вызов. **Не трогать:** immutable0.70.3,данныестенда,квоты,56удалений, текущие832/829/Physпроекты. Сейчасtodo, отдельнаясвежаярольпозже.

## Где посмотреть глазами
В generated C отсутствует ненужная static функция, строгая настоящаяCкомпиляция зелёная; у достижимого контроля функция/поведение сохранены.

## Готово, когда
Содержательные negative/positive reachabilitycases совпадают с эталоном, actualCdebug/NDEBUGс -Wall -Wextra -Werror проходят, вызовы/guards/соседниецели не регрессируют; исходные baselineRED сохранены, отчётaNaL/tmp.
