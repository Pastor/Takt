---
okf_version: 0.2
format: 2
type: Task
key: TAKT-840
list: ТАКТ
title: Сохранить владельца наследуемого cond при локальном затенении массива
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-824
  - TAKT-826
  - TAKT-832
  - TAKT-855
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T15:22:10Z
published: 2026-12-12T15:22:10Z
created: 2026-12-12T15:22:10Z
updated: 2026-12-12T15:22:10Z
anal:
  project: 22
  id: 2199
  version: 1
checksum: sha256:e4bf4d9e7e781abdb68d260bbd77a7efe2c09f12d02c61f44180b31e8dfc025e
---

## Что не так
Независимая QA832 подтвердила P2 baseline-дефект сочетания inheritedcond с локальным массивом того же имени. Это НЕ новая регрессия832: старый/новый ST иSV побайтно совпадают и содержат неразрешённый data послеlowering; старый/новый actualWASM также одинаково используют неправильную lexical scope. Ограничение не следует скрывать общим обещанием поддержки всех сочетаний.

## Как воспроизвести
in data:[u8;2]; out seen:u8; cond Shared=data[0]>0; model Worker { var data:[u8;2]:={7,9}; start Run { always { if Shared { seen:=data[0]; } else { seen:=0; } } ref Run; } } start Main=Worker;
На root input data:[1,0]→[0,0] reference seen7→7, C/Rust7→0. ST/SV compile возвращает0, но внешнийкомпилятор отклоняет undeclared data. В отдельнойownerSystem пробе ручная запись точного@2:data успешна встаром иcandidateWASM, input меняется1→0, seenостаётся7.

## След
/private/tmp/takt-832-review/HANDOFF.md; edge-probes/cond_shadow_literal.takt; baseline-equality.json, cond-baseline-exact.mjs/.json; compare reports поцелям. port_split.rs:165–167 удаляет inheritedLeafCells key поимени, expr_path764–778/cond_path789–808 тоже теряют owningidentity. ST SHA c2a30174047fcd87ce2a3dea8389f7152ad39a1054b3bd54422748db67dba1a7,SV d07a074b1ba2eda014e7563148b13bd68f1194168691b3da65c32642d20f160c одинаковы старому/новому.

## Что сделать
Определить и сохранить lexical owning identity условий при семантическойсборке/исполнении/targetlowering, проверить inheritedcond+localshadow дляscalar/array/именованногоиндекса. NativeC/Rust/ST/SV и интерпретатор должны совпасть поустановленномуконтракту, с meaningfulpositive/negative cases. Не переписывать guardподошибочныйreference и не сниматьдиагностикуambiguousmapping. **Не трогать:** текущийрелиз823, квоты/версии/ZIP/GIF/профиль,56удалений инесвязанныеcondprecedence826/conddepth824. Задачаотдельная, сейчастолькоtodo; в832молчаеёнереализовывать.

## Где посмотреть глазами
НовогоUIнет; независимый compare показываетразличающуютрассу иsourceкомпиляторов.

## Готово, когда
Минимальныйrepro иварианты lexicalscope совпадают во всехзаявленныхцелях, неопределённыеусловия явно диагностируются, test/lintgreen. Доисправления ограничениеявноотражатьвобещанияхcapabilities.
