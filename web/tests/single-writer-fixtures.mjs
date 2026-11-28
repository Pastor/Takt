// Входы проверок адресов и подсветки: та же композиция, собственная память экземпляров.
// Учебные модели с общим протоколом требуют явного CLI-режима предупреждения;
// браузерный эталон строгий и проверяет здесь независимые экземпляры.
export function isolatedHeater(source) {
  return source.replace("model Heater {", "model Heater {\n    var target: float := 80.0;\n    var meas: float := 25.0;\n    var ctrl: float := 0.0;");
}
export function isolatedElevator(source) {
  return source.replace("model Engine {", "model Engine {\n    var has_call: u8 := 0;");
}
