// Вход потактовой сверки: тот же протокол штабелёра, один писатель на ячейку.

function replaceExactly(source, before, after, count = 1) {
  if (source.split(before).length - 1 !== count) {
    throw new Error("Изменилась форма модели штабелёра для потактовой сверки");
  }
  return source.replaceAll(before, after);
}

/**
 * Передаёт busy контроллеру движения, а lift_done подъёмнику.
 * Приём команды остаётся виден движению в том же такте через состояние приёмника.
 * Снятие lift_done происходит при возврате подъёмника в простой, после
 * снятия lift_request движением. Общие значения не заменяются локальными.
 */
export function singleWriterStacker(source) {
  let result = replaceExactly(source, "            busy := 1;\n", "");
  result = replaceExactly(result,
    "        ref DispatchMove: busy & Charged;",
    "        ref DispatchMove: (S(CommandReceiver) = AcceptingTask) & Charged;");
  result = replaceExactly(result,
    "    state DispatchMove {\n",
    "    state DispatchMove {\n        enter { busy := 1; }\n");
  result = replaceExactly(result, "            lift_done := 0;\n", "", 5);
  result = replaceExactly(result,
    "    start LiftIdle {\n        enter {\n",
    "    start LiftIdle {\n        enter {\n            lift_done := 0;\n");
  return replaceExactly(result,
    "            cmd_ack := 0;\n            cmd_done := 0;\n            busy := 0;",
    "            cmd_done := 0;\n            busy := 0;");
}
