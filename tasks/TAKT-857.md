---
okf_version: 0.2
format: 2
type: Task
key: TAKT-857
list: ТАКТ
title: "Phys: передавать старшие биты scalar u64 без превращения числа в строку"
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-830
  - TAKT-839
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T22:37:19Z
published: 2026-12-12T22:37:19Z
created: 2026-12-12T22:37:19Z
updated: 2026-12-12T22:37:19Z
anal:
  project: 22
  id: 2218
  version: 1
checksum: sha256:e683f58af7499f88af60e7af888931b0cff8b940284412a78a65f4e42f2d0d9e
---

## Что не так
Независимая локальная QA нашла унаследованное ограничение Phys: feedback bit 63 обычного порта u64 сохраняется строкой и native simInputs отказывает. Тот же случай воспроизводится на исходном Phys 0.72; это не новая регрессия 0.74. Packed [bool;64] и [bool;65] уже передаются точно. Текущие проекты этим scalar-случаем не блокируются.

## Как воспроизвести
Источник: `in bits:u64; out mirror:u64; start Run { always { mirror:=bits; } }`. Через PhysPorts.write(inputs,{port:'bits',bit:63},true) получить bits="9223372036854775808", затем BridgeModel.tick(inputs). Actual core 0.74 и исходный 0.72 отказывают. Прямой точный JSON numeric literal 9223372036854775808 принимает и возвращает точный mirror. Контроль u32/bit31 проходит.

## След
«значение bits=\"9223372036854775808\" не число, не логическое и не массив». Доказательства: /private/tmp/takt-phys-qa-01a26c11/adversarial.json, scalar-baseline.json и соответствующие mjs/logs; HANDOFF.md.

## Что сделать
Исправить owning descriptor-based conversion для обычных wide unsigned integer ports в physicalInputValue/точном транспортном пути, сохраняя JSON-safe history, диапазон, направление in/inout и остальные биты. Никакого BigInt→Number округления. Границы signed/enum/структур и неподдержанные формы должны явно отказывать.
**Не трогать:** квоты, сценарии и модели проектов, обычный legacy simInputs, права записи variable/output и immutable WASM. Не исправлять попутно неподтверждённые nested-array ограничения.

## Где посмотреть глазами
Phys с u64/bit63 выполняет шаг, показывает точный mirror и сохраняет результат после rewind. Это отдельная будущая задача; текущая выкатка выполняется без ворот по указанию владельца.

## Готово, когда
Scalar u64 high-bit probe и rewind проходят без потери точности; u32 и packed64/65 controls сохранены. Проверки только затронутого JS/actual WASM контракта, без повторного прогона всего компилятора.
