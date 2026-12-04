# Штабелятор: полный цикл

Учебная дискретная модель склада 10×20×10, язык Takt 0.19.0.
Задание WMS задаёт штабель X (1–10), секцию Y (1–20) и уровень Z (1–10).
Приёмка (0,1,1), выдача (11,1,1), зарядка (0,0,0). Смена X только на Y=0.

## Управление

Три параллельных автомата: CommandReceiver принимает одно задание;
MovementController выдаёт транспортные цели X/Y/Z; LiftController
выполняет технологический ход подъёмника и операции вил. Порядок такта:
приём команды → транспорт → подъёмник. У каждого сигнала один писатель.

`task_row_no` и `cmd_target_row` задают уровень. Внутри уровня выделен
технологический ход `pos_lift`: 0 — вилы под паллетой / паллета на опоре,
1 — паллета приподнята над опорой. Это два учебных положения, расстояние
в миллиметрах не задано. `cmd_lift_target` задаёт нужное положение;
`cmd_lift_enable` разрешает его отработку. Уровень и ход — части одной
оси Z; транспортный и технологический режимы взаимно исключаются.

Цикл захвата: прибытие на уровень → нижнее положение хода Z →
выдвижение вил → подтверждение выдвижения → подъём в верхнее положение
и подтверждение груза → уборка вил → подтверждение возврата → перевозка.
Цикл укладки: прибытие на уровень с грузом → верхнее положение хода Z →
выдвижение → подтверждение → опускание и подтверждение снятия груза →
уборка → подтверждение возврата → завершение.

## Команды и датчики

- `sense_fork_retracted`, `sense_fork_extended` подтверждают положения вил.
  Оба нуля допустимы во время хода, две единицы означают ошибку.
- `pos_lift` подтверждает технологический ход Z, допустимы 0 и 1.
- `sense_loaded` подтверждает наличие груза. Требуются и высота, и груз.
- `cmd_fork`: 1 — цель выдвинуть, 0 — цель убрать. Команда действует
  только при `cmd_fork_enable=1`; ноль разрешения означает останов/удержание.
- `cmd_move_enable` разрешает движение к `cmd_target_*`. Цель сама по себе
  не разрешает движение. При нулевом разрешении привод удерживает положение.
- `cmd_ack` подтверждает приём; `cmd_done` — импульс успешного завершения;
  `cmd_reject` — неверное задание; `cmd_aborted` — отмена или ошибка.
- `cmd_fault`: 0 — нет ошибки, 1 — датчики/условия подъёмника,
  2 — таймаут подъёмника, 10 — ошибка/таймаут транспортного автомата.
- `fault_reset` — явный сброс после восстановления датчиков и положения.

Транспорт разрешён только с подтверждённо убранными вилами, без активного
цикла подъёмника и с согласованным положением груза: пусто/низ либо груз/верх.
`lift_done` выдаётся после фактического возврата вил, не по команде уборки.
Файл `stacker.takt-map` покрывает все порты для C-HAL, ST-AT и SV-MMIO.

## Таймауты и восстановление

Каждому этапу подъёмника отведено `LIFT_TIMEOUT=20` тактов, каждому
транспортному участку — `MOVE_TIMEOUT=80`. При частоте сценария 10 Гц это
2 и 8 секунд. Счётчики насыщаются; подтверждение в граничном такте имеет
приоритет перед таймаутом. На следующем такте ошибка уже зафиксирована.

При низком заряде задание отменяется. В фазе позиционирования или
выдвижения вилы возвращаются; начатый перенос нагрузки сначала
заканчивается с подтверждением высоты и груза. Только после подтверждённого
возврата разрешается поездка на зарядку. Если подтверждения нет,
фиксируется ошибка, разрешения приводов снимаются; успех не выдаётся.

Ошибка удерживается. Сброс требует `fault_reset=1`, снятого запроса WMS,
заряда, согласованных датчиков и убранных вил. После сброса — возврат на
зарядку; новое задание возможно только с пустыми вилами. Аварийный груз
снимает внешняя система. Сам сброс не утверждает, что груз куда-либо уложен.

## Проверки и сценарии

Сценарии задают входы привода и независимые ожидаемые команды.
Имена `_expect` проверяются сборщиком как ожидаемые состояния; `guard`
исполняется штатным симулятором. `_failure` обозначает намеренное нарушение
runtime-инварианта; остальные аварии завершаются штатным состоянием ошибки.
LTL описывают порядок фаз. Runtime Guard и потактовые проверки контролируют
данные и межблокировки; доказательство LTL не подменяет испытания датчиков.

Сборка из корня репозитория:

```sh
python3 scripts/test_stacker_cycle.py
python3 scripts/build-stacker-project.py
```

Для запуска отдельного сценария: `takt-sim stacker.takt -s stacker_03_roundtrip.json`.
В веб-приложении откройте LiftController и выберите сценарий из списка.

## Ограничения

Физический привод моделируется сценариями; размеры, скорости, торможение
и грузоподъёмность не заданы. Нет учёта занятости ячеек, очереди WMS,
аварийного стопа и сертифицированной цепи безопасности. Датчик груза один.
Guard останавливает сценарий при невозможных координатах или смещении
каретки во время работы вил. Аппаратные блокировки должен реализовать
привод, соблюдающий разрешения. Это полный учебный цикл операций,
а не готовая прошивка конкретного промышленного оборудования.

| Сценарий | Такты | Назначение | Проверка |
| --- | --- | --- | --- |
| [stacker_01_inbound.json](stacker_01_inbound.json) | 48 | 01 inbound | Ожидаемые команды и состояния |
| [stacker_02_outbound.json](stacker_02_outbound.json) | 60 | 02 outbound | Ожидаемые команды и состояния |
| [stacker_03_roundtrip.json](stacker_03_roundtrip.json) | 107 | 03 roundtrip | Ожидаемые команды и состояния |
| [stacker_04_inbound_corners.json](stacker_04_inbound_corners.json) | 241 | 04 inbound corners | Ожидаемые команды и состояния |
| [stacker_05_outbound_corners.json](stacker_05_outbound_corners.json) | 285 | 05 outbound corners | Ожидаемые команды и состояния |
| [stacker_06_axis_routes.json](stacker_06_axis_routes.json) | 179 | 06 axis routes | Ожидаемые команды и состояния |
| [stacker_07_busy_updates.json](stacker_07_busy_updates.json) | 48 | 07 busy updates | Ожидаемые команды и состояния |
| [stacker_08_held_request.json](stacker_08_held_request.json) | 102 | 08 held request | Ожидаемые команды и состояния |
| [stacker_09_request_edges.json](stacker_09_request_edges.json) | 107 | 09 request edges | Ожидаемые команды и состояния |
| [stacker_10_invalid_addresses.json](stacker_10_invalid_addresses.json) | 25 | 10 invalid addresses | Ожидаемые команды и состояния |
| [stacker_11_initial_load.json](stacker_11_initial_load.json) | 4 | 11 initial load | Ожидаемые команды и состояния |
| [stacker_12_low_battery_idle.json](stacker_12_low_battery_idle.json) | 4 | 12 low battery idle | Ожидаемые команды и состояния |
| [stacker_13_inbound_abort.json](stacker_13_inbound_abort.json) | 9 | 13 inbound abort | Ожидаемые команды и состояния |
| [stacker_14_outbound_abort.json](stacker_14_outbound_abort.json) | 9 | 14 outbound abort | Ожидаемые команды и состояния |
| [stacker_15_partial_position.json](stacker_15_partial_position.json) | 53 | 15 partial position | Ожидаемые команды и состояния |
| [stacker_16_delayed_grip.json](stacker_16_delayed_grip.json) | 66 | 16 delayed grip | Ожидаемые команды и состояния |
| [stacker_17_delayed_release.json](stacker_17_delayed_release.json) | 78 | 17 delayed release | Ожидаемые команды и состояния |
| [stacker_18_battery_priority.json](stacker_18_battery_priority.json) | 2 | 18 battery priority | Ожидаемые команды и состояния |
| [stacker_19_long_shift.json](stacker_19_long_shift.json) | 271 | 19 long shift | Ожидаемые команды и состояния |
| [stacker_20_loaded_recovery.json](stacker_20_loaded_recovery.json) | 67 | 20 loaded recovery | Ожидаемые команды и состояния |
| [stacker_21_bad_stack.json](stacker_21_bad_stack.json) | 2 | 21 bad stack | SensorStackRange |
| [stacker_22_bad_row.json](stacker_22_bad_row.json) | 2 | 22 bad row | SensorRowRange |
| [stacker_23_bad_section.json](stacker_23_bad_section.json) | 2 | 23 bad section | SensorSectionRange |
| [stacker_24_false_charge.json](stacker_24_false_charge.json) | 2 | 24 false charge | ChargeSensorConsistent |
| [stacker_25_lost_load.json](stacker_25_lost_load.json) | 11 | 25 lost load | Ожидаемые команды и состояния |
| [stacker_26_lost_load.json](stacker_26_lost_load.json) | 24 | 26 lost load | Ожидаемые команды и состояния |
| [stacker_27_pickup_drift.json](stacker_27_pickup_drift.json) | 6 | 27 pickup drift | HoldWaitingForkAtPickup |
| [stacker_28_cell_drift.json](stacker_28_cell_drift.json) | 19 | 28 cell drift | HoldWaitingForkAtStorage |
| [stacker_29_extension_sensor_loss.json](stacker_29_extension_sensor_loss.json) | 31 | 29 extension sensor loss | Ожидаемые команды и состояния |
| [stacker_30_extension_timeout.json](stacker_30_extension_timeout.json) | 30 | 30 extension timeout | Ожидаемые команды и состояния |
| [stacker_31_transfer_timeout.json](stacker_31_transfer_timeout.json) | 30 | 31 transfer timeout | Ожидаемые команды и состояния |
| [stacker_32_retraction_timeout.json](stacker_32_retraction_timeout.json) | 32 | 32 retraction timeout | Ожидаемые команды и состояния |
| [stacker_33_load_sensor_timeout.json](stacker_33_load_sensor_timeout.json) | 31 | 33 load sensor timeout | Ожидаемые команды и состояния |
| [stacker_34_position_timeout.json](stacker_34_position_timeout.json) | 29 | 34 position timeout | Ожидаемые команды и состояния |
| [stacker_35_delayed_retraction.json](stacker_35_delayed_retraction.json) | 15 | 35 delayed retraction | Ожидаемые команды и состояния |
| [stacker_36_contradictory_sensors.json](stacker_36_contradictory_sensors.json) | 7 | 36 contradictory sensors | Ожидаемые команды и состояния |
| [stacker_37_motion_interlock.json](stacker_37_motion_interlock.json) | 4 | 37 motion interlock | Ожидаемые команды и состояния |
| [stacker_38_motion_timeout.json](stacker_38_motion_timeout.json) | 84 | 38 motion timeout | Ожидаемые команды и состояния |
| [stacker_39_cancel_position.json](stacker_39_cancel_position.json) | 9 | 39 cancel position | Ожидаемые команды и состояния |
| [stacker_40_cancel_extension.json](stacker_40_cancel_extension.json) | 10 | 40 cancel extension | Ожидаемые команды и состояния |
| [stacker_41_cancel_transfer.json](stacker_41_cancel_transfer.json) | 12 | 41 cancel transfer | Ожидаемые команды и состояния |
| [stacker_42_cancel_retraction.json](stacker_42_cancel_retraction.json) | 12 | 42 cancel retraction | Ожидаемые команды и состояния |
| [stacker_43_fault_reset.json](stacker_43_fault_reset.json) | 87 | 43 fault reset | Ожидаемые команды и состояния |
| [stacker_44_load_loss_retracting.json](stacker_44_load_loss_retracting.json) | 10 | 44 load loss retracting | Ожидаемые команды и состояния |
| [stacker_45_invalid_lift_position.json](stacker_45_invalid_lift_position.json) | 7 | 45 invalid lift position | Ожидаемые команды и состояния |
| [stacker_46_release_timeout.json](stacker_46_release_timeout.json) | 50 | 46 release timeout | Ожидаемые команды и состояния |
| [stacker_47_confirmation_deadline.json](stacker_47_confirmation_deadline.json) | 26 | 47 confirmation deadline | Ожидаемые команды и состояния |
| [stacker_48_confirmation_too_late.json](stacker_48_confirmation_too_late.json) | 27 | 48 confirmation too late | Ожидаемые команды и состояния |
