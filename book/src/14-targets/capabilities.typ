// Создано scripts/check-target-capabilities.py --write; источник docs/target-capabilities.json.
== Матрица возможностей и гарантий <target-capabilities>
Эквивалентность относится к проверенному общему подмножеству при одинаковых входах, порядке исполнения, профиле времени и настройках защит. Успех генерации не доказывает совпадение трасс. Матрица фиксирует базу 9aaea95026fb2fad138546b431c2e3b53865134f. Проверенные вложенные таймеры и начальный отсчёт корневого after 2t SV описаны раздельно. «Да» означает поддержку конструкции, а не доказательство всех её сочетаний. Парные цели наследуют ограничения языка вывода.

#text(size: 8pt)[
#table(columns: (2fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr),
table.header([Конструкция / режим], [`c`], [`c-hal`], [`rust`], [`st`], [`st-at`], [`sv`], [`sv-mmio`], [`sim`]),
[Порты без адресов], [HAL], [нет], [HAL], [да], [нет], [выводы], [выводы], [да],
[Пересечение физических выходов], [HAL], [отказ], [HAL], [без AT], [отказ], [выводы], [отказ], [без раскладки],
[invariant и : [Guard], проверки включены], [assert], [assert], [assert!], [пропуск], [пропуск], [assert], [assert], [останов/журнал],
[--guard-disable], [выкл.], [выкл.], [выкл.], [выкл.], [выкл.], [выкл.], [выкл.], [отдельно],
[loop/while и динамический for], [да], [да], [да], [да], [да], [нет], [нет], [да],
[Вызов extern fn], [HAL], [HAL], [HAL], [заглушка], [заглушка], [нет], [нет], [подмена],
[S(Сосед) = Состояние в условии], [да], [да], [да], [да], [да], [да], [да], [да],
[Именованный assembly], [c], [c], [rust], [st], [st], [sv], [sv], [пропуск],
[float без --float-as-q], [да], [да], [да], [да], [да], [нет], [нет], [f64],
[--bounds-check, переменный индекс], [да], [да], [да], [да], [да], [да], [да], [да],
[after/every внутри реализации состояния], [сверено], [сверено], [сверено], [сверено], [сверено], [сверено], [сверено], [эталон],
[Корневой clock 1kHz, after 2t], [да], [да], [да], [да], [да], [да], [да], [эталон],
[Вычисляемый after в профиле часы], [да], [да], [да], [нет], [нет], [условно], [условно], [да],
[--bus=apb], [нет], [нет], [нет], [нет], [нет], [нет], [да], [н/п],
[Размер массива именем const], [да], [да], [да], [да], [да], [да], [да], [да],
[Ноль и init packed bit/bool, N≤64], [да], [да], [да], [да], [да], [да], [да], [да],
[Одномерные numeric-array порты], [≤256; индекс], [≤256; индекс/адрес], [индексный HAL + legacy adapter], [scalar-листья], [scalar-листья/адрес], [scalar-листья], [scalar-листья/адрес], [типизированный массив],
)
]

=== Порты без адресов
Диагностика: `SE-052`. c-hal и st-at требуют адреса используемых портов; sv-mmio оставляет безадресный порт выводом модуля. Адреса не проверяют физическое оборудование.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/address_map_tests.rs")[`address_map_tests.rs`]: `resolve_used_port_without_address_is_se052`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/address_map_tests.rs")[`address_map_tests.rs`]: `resolve_external_fills_used_port`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/sv_mmio_tests.rs")[`sv_mmio_tests.rs`]: `port_without_address_stays_module_port`.

=== Пересечение физических выходов
Диагностика: `SE-139`. Адресные цели отвергают доказанное пересечение итоговых адресов исполняемых экземпляров. C HAL сравнивает байтовые диапазоны и биты, SV MMIO — битовые срезы номера регистра, ST AT — одинаковые номера в одной области %Q/%M, без выдуманного байтового шага между номерами. Раздельные поля и входы-читатели допустимы. Семантическая проверка validate и редактор без аппаратной цели предупреждают: внешняя карта и раскладка могут изменить результат. Зависимость от порядка байтов C также даёт предупреждение. Неизвестные адреса, анонимные ячейки, внешние HAL и атомарность не доказаны; --allow-multiple-writers не разрешает физический alias.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/physical_address_overlap_tests.rs")[`physical_address_overlap_tests.rs`]: `physical_overlap_exact_outputs_refused_by_address_targets`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/physical_address_overlap_tests.rs")[`physical_address_overlap_tests.rs`]: `physical_overlap_bits_preserve_disjoint_fields_and_readers`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/physical_address_overlap_tests.rs")[`physical_address_overlap_tests.rs`]: `physical_overlap_validate_warns_without_target_and_plain_compile_stays_legal`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/physical_address_overlap_tests.rs")[`physical_address_overlap_tests.rs`]: `physical_overlap_sv_addresses_are_register_numbers_not_bytes`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/physical_address_overlap_tests.rs")[`physical_address_overlap_tests.rs`]: `physical_overlap_byte_order_dependency_is_visible_but_not_an_error`.

=== invariant и : [Guard], проверки включены
Диагностика: `ST-022`, `SIM-025`. ST предупреждает и продолжает генерацию без проверки. C assert зависит от NDEBUG; Rust assert! останавливает исполнение; SV assert зависит от инструмента и не становится аппаратной защитой. Симулятор по умолчанию останавливается; мягкий tick_soft записывает нарушение и продолжает, потактовая эквивалентность с assert для него не обещается. Симулятор в жёстком режиме останавливается, в мягком записывает нарушение и продолжает; потактовая сверка с целями относится к жёсткому режиму.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/guard_targets_tests.rs")[`guard_targets_tests.rs`]: `sv_emits_guard_assertion`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/guard_targets_tests.rs")[`guard_targets_tests.rs`]: `st_warns_about_untranslatable_guard_and_still_compiles`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/guard_targets_tests.rs")[`guard_targets_tests.rs`]: `st_output_without_guards_is_silent`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/src/unit/tick.rs")[`tick.rs`]: `pub fn tick_soft`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/src/unit/tick.rs")[`tick.rs`]: `pub fn tick_soft`.

=== --guard-disable
Диагностика: специальной диагностики нет. Отключает генерацию охранных проверок, а не доказывает свойство. Симулятор имеет собственный режим проверок; проверка модели не гарантирует защиту готового изделия.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/guard_targets_tests.rs")[`guard_targets_tests.rs`]: `sv_guard_disable_suppresses_assertions`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/mod.rs")[`mod.rs`]: `pub guard_enable: bool`.

=== loop/while и динамический for
Диагностика: `SV-002`. Для программных целей цикл должен завершаться в пределах такта. SV допускает статический for с вычислимыми при синтезе границами; произвольный цикл не синтезируется.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/sv/sv_stmt.rs")[`sv_stmt.rs`]: `loop_is_sv002`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/sv_loop_variable_tests.rs")[`sv_loop_variable_tests.rs`]: `loop_variable_gets_a_sink`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_loop_forms_tests.rs")[`conformance_loop_forms_tests.rs`]: `#[test]`.

=== Вызов extern fn
Диагностика: `ST-009`, `SV-005`, `SIM-019`. C/Rust требуют внешнюю реализацию через интерфейс HAL. ST выдаёт предупреждение ST-009 и функцию с нейтральным результатом, а не внешнее поведение. Симулятор требует подмену результата, без неё останавливается. Эквивалентность внешнего кода не проверяется генератором.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/st/st_func.rs")[`st_func.rs`]: `ST-009`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/sv/sv_call.rs")[`sv_call.rs`]: `sv005`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/sim/extern_stub_tests.rs")[`extern_stub_tests.rs`]: `#[test]`.

=== S(Сосед) = Состояние в условии
Диагностика: `SE-033`. Штатная фикстура conformance_state_observe переводится всеми целями. Rust сверяется потактово; тест ST проверяет перевод. Это не обещание произвольного доступа к чужим полям или состояния как значения в теле.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_state_observe_tests.rs")[`conformance_state_observe_tests.rs`]: `state_observation_matches_the_reference_in_rust`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_state_observe_tests.rs")[`conformance_state_observe_tests.rs`]: `state_observation_is_translated_in_st`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/c_state_ref_tests.rs")[`c_state_ref_tests.rs`]: `S(Ping) != Done`.

=== Именованный assembly
Диагностика: `SE-129`. Исполняется только совпадающий язык вывода; безымянный блок исполняется всеми, включая эталон. Именованный блок намеренно меняет поведение целей. Неизвестная метка отвергается.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/target_blocks_tests.rs")[`target_blocks_tests.rs`]: `named_assembly_reaches_only_its_target`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/target_blocks_tests.rs")[`target_blocks_tests.rs`]: `unknown_target_label_is_refused`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_target_blocks_tests.rs")[`conformance_target_blocks_tests.rs`]: `simulator_executes_unnamed_assembly`.

=== float без --float-as-q
Диагностика: `SV-003`, `SV-004`. SV требует явного перехода к Q. Изменение точности и округления исключает общее обещание совпадения; для C точность задаёт --float-width, для embedded действует --float-embedded.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/mod.rs")[`mod.rs`]: `pub float_as_q: Option<(u8, u8)>`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/generator/sv/sv_fixed.rs")[`sv_fixed.rs`]: `SV-003`.

=== --bounds-check, переменный индекс
Диагностика: `SE-028`, `SIM-010`. С флагом неверный доступ пропускается и выставляет bounds_fault. Без флага симулятор останавливается, универсальной защиты целевого кода нет. Константный неверный индекс отвергается семантикой.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_bounds_guard_tests.rs")[`conformance_bounds_guard_tests.rs`]: `bounds_guard_matches_generated_c`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_bounds_guard_tests.rs")[`conformance_bounds_guard_tests.rs`]: `bounds_guard_matches_generated_st`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_bounds_guard_tests.rs")[`conformance_bounds_guard_tests.rs`]: `without_the_flag_the_reference_still_stops`.

=== after/every внутри реализации состояния
Диагностика: специальной диагностики нет. После исправлений вложенных реализаций after/every трассы исходных моделей совпадают с эталоном: C/Rust/ST на 20 тактах, SV на 32 отсчётах; ST и SV проверены в формах case/table. Дополнительно проверены повторный вход, фаза every при пропуске сроков ST и reset/enable SV. Это не покрывает все профили времени. Контроль C/Rust исходных моделей начинается в 0 мс; при начале часов в 1234 мс известен отдельный ранний after в C. В профиле внешних часов SV/SV-MMIO сохраняют время фактического перехода: строгий контроль docs/measurements/takt-751-clock-enable-reproducer/check.py совпадает на всех 54 отсчётах в case/table. Проверены повторный вход, reset с en=0, паузы, смешанный after Nt, самопереход и фаза every при пропуске сроков, включая начало в 123 мс и корневой start End. Вложенный пользовательский End сохраняет отдельную прежнюю коллизию с признаком завершения, воспроизводимую и без таймеров; это сочетание не входит в гарантию.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_time_implementation_tests.rs")[`conformance_time_implementation_tests.rs`]: `after_in_state_implementation_matches_generated_c`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_time_implementation_tests.rs")[`conformance_time_implementation_tests.rs`]: `every_in_state_implementation_matches_generated_rust`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_time_implementation_st_tests.rs")[`conformance_time_implementation_st_tests.rs`]: `nested_every_keeps_period_phase_when_scans_skip_deadlines`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/implementation.rs")[`implementation.rs`]: `nested_time_reentry_reset_enable_matches_sv`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_time_implementation_st_tests.rs")[`conformance_time_implementation_st_tests.rs`]: `clock_origin_does_not_change_nested_time`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `clock_profile_tick_timer_matches_sv`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `clock_profile_every_enable_entry_matches_sv`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `clock_entry_preserves_phase_with_skipped_deadlines`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `clock_entry_start_named_end_has_zero_initial_elapsed`.

=== Корневой clock 1kHz, after 2t
Диагностика: `SE-069`. С --tick-hz=1000 SV и SV-MMIO дают result=0,0,0,1 как эталон; без флага сохраняется SE-069. Reset предшествует первому рабочему фронту, en=1, период модели 1 мс. Дополнительная потактовая сверка охватывает 0/1/2/3/255/256t, корень и вложенную реализацию, case/table, reset/enable, повторный вход и every 1ms в профиле тактов. Это проверенные сочетания, а не гарантия всех моделей. Воспроизведение: python3 docs/measurements/takt-736-sync-reproducer/check.py. Контроль C/Rust/ST совпал на 0/1/2/3/255t в корне и реализации. На 256t C сохраняет слишком узкий счётчик, Rust отвергает литерал; ST и SV совпадают. Это отдельные ограничения C/Rust, подтверждённые на исходной базе.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `initial_after_two_ticks_matches_sv_and_mmio`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `tick_boundaries_reset_enable_every_and_reentry`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/conformance/conformance_sv_time_tests/ticks.rs")[`ticks.rs`]: `wide_tick_boundaries_match_sv`.

=== Вычисляемый after в профиле часы
Диагностика: `ST-016`, `SE-069`. ST требует профиль такты для вычисляемой выдержки. При пересчёте миллисекунд в такты частота должна быть кратна 1000; профиль и разрешение времени должны совпадать у сравниваемых прогонов.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/duration_targets_tests.rs")[`duration_targets_tests.rs`]: `st_refuses_dynamic_dwell_in_clock_profile`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/duration_targets_tests.rs")[`duration_targets_tests.rs`]: `dynamic_dwell_refuses_frequency_not_multiple_of_kilohertz`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/duration_targets_tests.rs")[`duration_targets_tests.rs`]: `dynamic_dwell_multiplies_milliseconds_by_ticks_per_milli`.

=== --bus=apb
Диагностика: специальной диагностики нет. Адаптер применим только к sv-mmio с адресными регистрами. Проверка протокола и адресов не доказывает поведение физической шины.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/src/compile_cli/target_flags.rs")[`target_flags.rs`]: `bus_is_refused_for_every_target_but_sv_mmio`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/sv_apb_adapter_tests.rs")[`sv_apb_adapter_tests.rs`]: `the_flag_emits_the_adapter_next_to_the_core`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/sv_apb_adapter_tests.rs")[`sv_apb_adapter_tests.rs`]: `bus_without_registers_is_refused`.

=== Размер массива именем const
Диагностика: `SE-038`, `SE-083`, `SE-085`, `SE-137`. Размер разрешается общим константным вычислителем в текущей или объемлющей модели, включая цепочки, константные функции и импортированные const/alias. Верхний предел 1024 сохранён; большое значение не усекается в u16. Неизвестное имя, переменная, цикл и неверный диапазон дают явный отказ.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/semantic/array_size_tests.rs")[`array_size_tests.rs`]: `constant_size_supports_forward_chain_alias_nested_model_and_struct_field`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/semantic/array_size_tests.rs")[`array_size_tests.rs`]: `invalid_dimensions_are_diagnostics_without_wrapping`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/semantic/array_size_tests.rs")[`array_size_tests.rs`]: `imported_constant_and_alias_dimensions_keep_the_library_scope`.

=== Ноль и init packed bit/bool, N≤64
Диагностика: `SE-123`, `SE-138`. Packed-вектор хранится числовым значением. Без init все разряды нулевые; scalar init и агрегат из N логических разрядов имеют одно представление. Неверный элемент и агрегат шире 64 отвергаются. Вектор шире 64 с числовым init сохраняет существующий массив слов.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/sim/array_contract_tests.rs")[`array_contract_tests.rs`]: `array_contract_packed_bool_defaults_explicit_and_aggregate`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/sim/array_contract_tests.rs")[`array_contract_tests.rs`]: `array_contract_nonzero_aggregate_initializes_packed_bits`.

=== Одномерные numeric-array порты
Диагностика: `CC-015`, `RS-016`, `RS-005`, `SE-130`. Rust поддерживает индексный HAL одномерных массивов целых/float с рабочими defaults к прежним обязательным scalar-leaf методам. Packed ≤64 сохраняет прежний scalar HAL Rust. Остальные composite-формы проходят существующие понижения/отказы. Native compare поддерживает одномерные целые на C/Rust/ST/SV и сохраняет каждый индекс; float/структурные входы/многомерные массивы не обещаны. Для ST/SV индекс numeric-array порта вычисляется при компиляции; динамический индекс явно отвергается SE-130.
Проверка:
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-lang/tests/targets/rust_array_hal_tests.rs")[`rust_array_hal_tests.rs`]: `previous_scalar_leaf_hal_runs_without_source_changes`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/sim/array_contract_tests.rs")[`array_contract_tests.rs`]: `array_contract_partial_and_full_snapshots_native`.
- #link("https://github.com/Pastor/Takt/blob/9aaea95026fb2fad138546b431c2e3b53865134f/takt-sim/tests/sim/array_contract_tests.rs")[`array_contract_tests.rs`]: `array_contract_c_hal_index_boundary_is_explicit`.

Таблица строится из `docs/target-capabilities.json`. Проверка
`python3 scripts/check-target-capabilities.py` сверяет её с реестром,
кодами диагностик и свидетельствами. Режим `--check-git`, обязательный в precheck,
проверяет пути и символы в коммите `base`; без него `--root` допускает архив без Git.
Проверка не заменяет исполнение тестов.
