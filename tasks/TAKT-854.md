---
okf_version: 0.2
format: 2
type: Task
key: TAKT-854
list: ТАКТ
title: Не выполнять SV Guard до инициализации автомата сбросом
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-830
  - TAKT-850
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T20:22:06Z
published: 2026-12-12T20:22:06Z
created: 2026-12-12T20:22:06Z
updated: 2026-12-12T20:22:06Z
anal:
  project: 22
  id: 2214
  version: 1
checksum: sha256:68b3667dbafb943227f055e7c2f8ef22714a25d428cca51ff4ff74e34b09f4a8
---

## Что не так
При baseline native compare штабелятора01 на неизменном контроллере19df SVdriver останавливается в time0 до первого resetclock: scenario.sv:264 assert(scenario_busy_next). C/Rust MATCHED, Takt/WASM/Phys48сценариев проходят. Это найдено во время850, исходники миграции не менялись. ST отдельно честно не предоставляет Guard-гарантию(ST022) — это другой документированный предел, не данный баг.

## Как воспроизвести
Артефакты /private/tmp/takt-850/compare-01/report.json, sv/scenario.sv, sv/driver.sv, sv/run.stdout. Driver initial: clk=0,rst_n=0,en=1; первыйposedge толькочерез#5. Verilator сasserts ужевtime0 выдаётassertfailed264. Координатор прочиталdriver/generatedassert/rawstdout.

## След
Generated comb case command_receiver_state ужепопадаетвAcceptingTask и asserts busy_next, хотя доresetпоумолчаниюenumпервый, busy=false. КомбинаторныеGuardпроверки не защищены reset/init. Точнуюответственностьgeneratorvscompare-driver и контрактen/reset установить свежим исполнителем; не объявлять временноеизменениеprojectконтроллера исправлением.

## Что сделать
Согласовать проверкуGuard вSV с действительным моментом инициализации/шагаTakt. До/во времяreset не должно быть ложногоотказа; послеинициализации настоящиенарушенияGuard обязаныотказывать. Сохранитьenable/posedge/nextstateсемантику иаппаратнуюсинтезируемость. Нужны minimalnestedFSMregression, disabled/reset vsvalid/invalidpostresetcases иactualnative compareстартовогоштабелятора. Не отключатьasserts/не ослаблятьflags/неправитьисходнуюFSMрадиобхода. **Не трогать:** frozen0.70.3payload/стенд/данные/56удалений,850controllersemantics/ожидаемыесценарии. Покаtodo, не блокировать переходнаPhysкакновуюрегрессию.

## Где посмотреть глазами
NativeSVtrace достигает первогоreset/шага безложногоasserttime0; намеренное нарушение послеreset всёещёловитсясGuard.

## Готово, когда
Baselineрепродукторнепадаетдоreset, actualSV/nativeTaktположительныешагисовпадают,negativepostresetGuardотказывает; прежниеSV/MMIO/APBtestsзелёные иникакихподавленийпроверок. ОтчётыaNaL/tmp.
