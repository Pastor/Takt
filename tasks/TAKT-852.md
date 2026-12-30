---
okf_version: 0.2
format: 2
type: Task
key: TAKT-852
list: ТАКТ
title: Сохранять отдельные адресные операторы при импортах портов и автоматов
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
  at: 2026-12-12T19:58:40Z
published: 2026-12-12T19:58:40Z
created: 2026-12-12T19:44:30Z
updated: 2026-12-12T19:58:40Z
anal:
  project: 22
  id: 2212
  version: 2
checksum: sha256:c19cc5a3a22a7c7e45aca2e62dbee180aca8b2b8503874e6a705b7275c0a964d
---

## Дополнительное подтверждённое baseline-воспроизведение

QA также проверила legacy executable import с отдельным `address seen=...`: обе public0.70.2/0.70.3 одинаково дают SE048; inlineaddress проходит. Сохранить оба reproduction и проверить owning binding для выборочного импорта порта и обёртки исполняемого импортированного автомата. Точную общую/разную причину установить кодом, не объявлять заранее; не переписывать пользовательские объявления inline ради обхода. Артефакты те же /private/tmp/takt-823-qa-3058/baseline-results.json и probes. Оба кейса baseline, не regression823.

## Что не так
Свежая QA3058 обнаружила baseline дефект: selective import порта с отдельным оператором address теряет привязку и даётSE052 при C-HAL генерации. То же поведение в0.70.2 и0.70.3; inlineaddress проходит в обеих версиях. Это не новая регрессия823, но ограничение нужно устранить отдельно.

## Как воспроизвести
ТочныеactualWASMinputs/результаты /private/tmp/takt-823-qa-3058/baseline-results.json, baseline-probes.log и probes. Библиотека объявляет out seen и отдельно address; потребитель выборочно импортирует порт/модель и используетего. Ожидаемыйbinding0x40000100 виденвработающемinlineконтроле.

## След
Public0.70.2/0.70.3 selectiveAddress:SE052, 'порт seen ... не имеет адреса'; inlineAddress обеихверсий successful и App_Out_NumericPort__ADDR содержит0x40000100.

## Что сделать
Найти owning потерю metadata отдельного address при selectiveimport/copy/alias и сохранитьадрес выбранного порта с правильнымвладельцем/путём. Поддержать scalar/array с индексами/bitoffset в пределах действующегоконтракта, transitive/renamedselection; не дублировать переменные и не ослаблять unknown/conflict/overlapдиагностики. СравнитьсnativeCLIи другимиaddressedtargets; standaloneaddress не подменятьinlineпереписываниемпользовательскогоисходника. **Не трогать:** frozen/deployed0.70.3,квоты,56удалений,данныестенда,несвязанные832/829/Physисправления. Покаtodo,неблокировать3058какновуюрегрессию; новыйexecutor/fenceпозже.

## Где посмотреть глазами
СгенерированнаяC-HALкартаимпортированногопорта содержитреальныйадрес, SE052 не возникает из-за потериmetadata.

## Готово, когда
Репродукторselective+standaloneaddress иinlineконтроль проходят наnative/actualWASM; renamed/transitive/scalar/array/conflictcases согласованы, соседниеcodegenboundsнеизменны; source/проверки/limits описаны вaNaL.
