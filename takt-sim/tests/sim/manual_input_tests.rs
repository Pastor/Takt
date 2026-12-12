//! Ручной ввод значений портов посреди прогона.
//!
//! Предмет - место ручного значения относительно шага сценария и правило удержания:
//! значение ложится перед следующим тактом после шага сценария, побеждает его на
//! своём такте и держится, пока его не сменят. Проверки идут на значениях, а не на
//! факте перехода.

use std::collections::BTreeMap;

use takt_lang::semantic::tree::construct_model;
use takt_sim::json_input::SimStep;
use takt_sim::runner::{ManualInput, PortNames, SimulationRunner};
use takt_sim::{Value, build_unit};

/// Счётчик прибавляет `step` каждый такт; `step` - вход. По приращениям видно, какое
/// значение входа действовало на каждом такте.
const ADDER: &str = r#"
model Adder {
    in step: u8;
    inout mode: u8;
    var total: u16 := 0;
    start Run {
        always { total := total + step; }
        ref Run;
    }
}
start Root = Adder;
"#;

fn runner(scenario: &str, steps: Option<usize>) -> SimulationRunner {
    let (ast, _) = takt_lang::parse(ADDER, 0).expect("разбор модели");
    let model = construct_model(&ast, None, &[]).expect("семантика");
    let unit = build_unit(model.clone()).expect("построение Unit");
    let names = PortNames::from_model(&model.borrow());
    let steps_json: Vec<SimStep> = serde_json::from_str(scenario).expect("разбор сценария");
    SimulationRunner::new(unit, steps_json, steps, names)
}

fn total(runner: &SimulationRunner) -> i128 {
    match runner.unit().variable("total") {
        Some(Value::Number(n)) => n,
        other => panic!("total — число, получено {other:?}"),
    }
}

fn named(pairs: &[(&str, serde_json::Value)]) -> BTreeMap<String, serde_json::Value> {
    pairs
        .iter()
        .map(|(name, value)| (name.to_string(), value.clone()))
        .collect()
}

/// M1: ручное значение действует со следующего такта и удерживается.
#[test]
fn manual_value_applies_on_the_next_tick_and_holds() {
    let mut run = runner("[]", Some(10));
    run.step().expect("такт 1");
    assert_eq!(total(&run), 0, "без входа прибавлять нечего");
    run.set_manual_inputs(&named(&[("step", 2.into())]), &BTreeMap::new())
        .expect("постановка");
    assert_eq!(total(&run), 0, "постановка такта не делает");
    let step = run.step().expect("такт 2");
    assert_eq!(total(&run), 2, "значение действует на следующем такте");
    assert_eq!(
        step.manual,
        vec![ManualInput {
            name: "step".into(),
            field: "in",
            value: 2.into()
        }],
        "такт отдаёт применённое"
    );
    let step = run.step().expect("такт 3");
    assert_eq!(total(&run), 4, "значение удерживается");
    assert!(step.manual.is_empty(), "применённое отдаётся один раз");
}

/// M2: ручное значение побеждает шаг сценария на своём такте, следующий шаг сценария
/// ставит своё.
#[test]
fn manual_value_beats_the_scenario_step_of_its_tick() {
    let mut run = runner(
        r#"[{"in_ports": {"step": 1}}, {"in_ports": {"step": 1}}, {"in_ports": {"step": 10}}]"#,
        None,
    );
    run.step().expect("такт 1");
    assert_eq!(total(&run), 1);
    run.set_manual_inputs(&named(&[("step", 5.into())]), &BTreeMap::new())
        .expect("постановка");
    run.step().expect("такт 2");
    assert_eq!(
        total(&run),
        6,
        "на такте 2 действует ручное 5, а не 1 сценария"
    );
    run.step().expect("такт 3");
    assert_eq!(total(&run), 16, "такт 3: шаг сценария снова ставит своё");
}

/// M3: повторная постановка до такта заменяет значение; двунаправленный порт идёт своим
/// полем.
#[test]
fn a_second_setting_before_the_tick_replaces_the_first() {
    let mut run = runner("[]", Some(5));
    run.set_manual_inputs(&named(&[("step", 3.into())]), &BTreeMap::new())
        .expect("первая");
    run.set_manual_inputs(&named(&[("step", 7.into())]), &named(&[("mode", 1.into())]))
        .expect("вторая");
    let step = run.step().expect("такт 1");
    assert_eq!(total(&run), 7, "действует последнее поставленное");
    let fields: Vec<(&str, &str)> = step
        .manual
        .iter()
        .map(|input| (input.name.as_str(), input.field))
        .collect();
    assert_eq!(fields, vec![("step", "in"), ("mode", "inout")]);
}

/// M4: неизвестное имя, чужое направление и негодное значение отвергаются при
/// постановке, и ничего не ставится.
#[test]
fn a_bad_setting_is_refused_at_once_and_sets_nothing() {
    let mut run = runner("[]", Some(5));
    let error = run
        .set_manual_inputs(&named(&[("nope", 1.into())]), &BTreeMap::new())
        .expect_err("имени нет");
    assert!(
        error.contains("SIM-030") && error.contains("nope"),
        "{error}"
    );
    let error = run
        .set_manual_inputs(&named(&[("step", 1.into())]), &named(&[("step", 1.into())]))
        .expect_err("вход - не двунаправленный");
    assert!(error.contains("step"), "{error}");
    let error = run
        .set_manual_inputs(&named(&[("step", "много".into())]), &BTreeMap::new())
        .expect_err("строка");
    assert!(error.contains("step") && error.contains("много"), "{error}");
    let step = run.step().expect("такт 1");
    assert!(step.manual.is_empty(), "отказ ничего не поставил");
    assert_eq!(total(&run), 0);
}

/// M5: пустой ручной ввод трассу не меняет: она совпадает строка в строку.
#[test]
fn without_manual_input_the_trace_is_unchanged() {
    let scenario = r#"[{"in_ports": {"step": 1}}, {"in_ports": {"step": 3}}, {}]"#;
    let mut plain = runner(scenario, None);
    let mut touched = runner(scenario, None);
    touched
        .set_manual_inputs(&BTreeMap::new(), &BTreeMap::new())
        .expect("пустая постановка");
    for tick in 1..=3 {
        let a = plain.step().expect("такт").line;
        let b = touched.step().expect("такт").line;
        assert_eq!(a, b, "такт {tick}");
    }
}

/// Точный адрес блока меняет один экземпляр и сохраняется в записи сценария.
#[test]
fn signal_address_changes_only_its_instance_and_replays() {
    let source = ADDER.replace("start Root = Adder;", "start Root = Adder | Adder;");
    let make = |scenario: Vec<SimStep>| {
        let (ast, _) = takt_lang::parse(&source, 0).expect("разбор");
        let model = construct_model(&ast, None, &[]).expect("модель");
        let names = PortNames::from_model(&model.borrow());
        SimulationRunner::new(build_unit(model).expect("дерево"), scenario, Some(4), names)
    };
    let mut run = make(Vec::new());
    let signals = run.signal_values();
    let inputs: Vec<_> = signals
        .inputs
        .iter()
        .filter(|signal| signal.name.ends_with("::step"))
        .collect();
    assert_eq!(inputs.len(), 2);
    let address = format!("@{}", inputs[0].id);
    run.set_manual_inputs(&named(&[(&address, 7.into())]), &BTreeMap::new())
        .expect("точный вход");
    run.set_manual_inputs(&named(&[("step", 3.into())]), &BTreeMap::new())
        .expect("общий вход после точного");
    let step = run.step().expect("такт");
    let totals: Vec<_> = run
        .signal_values()
        .variables
        .into_iter()
        .filter(|signal| signal.name.ends_with("::total"))
        .map(|signal| signal.value)
        .collect();
    assert_eq!(totals, ["3", "3"]);
    let recorded = run.recorded_step(&step.manual);
    let mut replay = make(vec![recorded]);
    replay.step().expect("воспроизведение");
    let totals: Vec<_> = replay
        .signal_values()
        .variables
        .into_iter()
        .filter(|signal| signal.name.ends_with("::total"))
        .map(|signal| signal.value)
        .collect();
    assert_eq!(totals, ["3", "3"]);
    for (name, value) in [
        (address.as_str(), 256.into()),
        (address.as_str(), (-1).into()),
        ("@999:step", 1.into()),
    ] {
        assert!(
            run.set_manual_inputs(&named(&[(name, value)]), &BTreeMap::new())
                .is_err()
        );
    }
    run.step().expect("прежнее значение после отказа");
    let totals: Vec<_> = run
        .signal_values()
        .variables
        .into_iter()
        .filter(|signal| signal.name.ends_with("::total"))
        .map(|signal| signal.value)
        .collect();
    assert_eq!(totals, ["6", "6"]);
}

/// Наблюдаемое имя переменной не открывает ручную запись в её ячейку.
#[test]
fn variable_source_identity_is_typed_and_readonly() {
    let mut run = runner("[]", Some(3));
    let values = run.signal_values();
    let variable = values
        .variables
        .iter()
        .find(|value| value.name.ends_with("::total"))
        .unwrap();
    let encoded = serde_json::to_value(variable).unwrap();
    assert_eq!(encoded["source_name"], "Adder::total");
    assert_eq!(encoded["condition_field"]["kind"], "integer");
    assert_eq!(encoded["condition_field"]["type"], "u16");
    assert!(encoded.get("field").is_none());
    let address = format!("@{}", variable.id);
    assert!(
        run.set_manual_inputs(&named(&[(&address, 99.into())]), &BTreeMap::new())
            .is_err()
    );
    run.set_manual_inputs(&named(&[("step", 3.into())]), &BTreeMap::new())
        .unwrap();
    run.step().unwrap();
    assert_eq!(total(&run), 3);
}

/// Общие и точные записи сохраняют порядок действий, даже рядом с массивом.
#[test]
fn mixed_signal_recording_keeps_last_manual_action_and_composites() {
    let source = ADDER
        .replace(
            "in step: u8;",
            "in step: u8; in values: [u8;2]; in wide: u64;",
        )
        .replace("start Root = Adder;", "start Root = Adder | Adder;");
    let make = |scenario: Vec<SimStep>| {
        let (ast, _) = takt_lang::parse(&source, 0).expect("разбор");
        let model = construct_model(&ast, None, &[]).expect("модель");
        let names = PortNames::from_model(&model.borrow());
        SimulationRunner::new(build_unit(model).expect("дерево"), scenario, Some(4), names)
    };
    let snapshot = |run: &SimulationRunner| {
        let signals = run.signal_values();
        signals
            .inputs
            .into_iter()
            .chain(signals.variables)
            .map(|signal| (signal.id, signal.value))
            .collect::<BTreeMap<_, _>>()
    };
    let initial = make(Vec::new());
    let fields = initial.signal_values();
    let address = format!(
        "@{}",
        fields
            .inputs
            .iter()
            .find(|s| s.name.ends_with("::step"))
            .unwrap()
            .id
    );
    let wide = format!(
        "@{}",
        fields
            .inputs
            .iter()
            .find(|s| s.name.ends_with("::wide"))
            .unwrap()
            .id
    );
    for scenario_exact in [false, true] {
        for exact_last in [false, true] {
            let mut scenario = serde_json::json!({"in_ports":{"step":1,"values":[4,5]}});
            if scenario_exact {
                scenario["in_ports"][&address] = 9.into();
            }
            let mut run = make(vec![serde_json::from_value(scenario).expect("сценарий")]);
            let mut updates = vec![("step", 3.into()), (address.as_str(), 7.into())];
            if !exact_last {
                updates.reverse();
            }
            for (name, value) in updates {
                run.set_manual_inputs(&named(&[(name, value)]), &BTreeMap::new())
                    .expect("ручной вход");
            }
            run.set_manual_inputs(
                &named(&[(&wide, "18446744073709551615".into())]),
                &BTreeMap::new(),
            )
            .expect("точное u64");
            assert!(
                run.set_manual_inputs(
                    &named(&[(&wide, "18446744073709551616".into())]),
                    &BTreeMap::new()
                )
                .is_err()
            );
            let step = run.step().expect("живой такт");
            let recorded = run.recorded_step(&step.manual);
            let serialized = serde_json::to_string(&vec![recorded]).expect("запись");
            let mut replay = make(serde_json::from_str(&serialized).expect("сценарий записи"));
            replay.step().expect("повтор");
            assert_eq!(
                snapshot(&run),
                snapshot(&replay),
                "scenario_exact={scenario_exact}, exact_last={exact_last}, {serialized}"
            );
            let totals: Vec<_> = run
                .signal_values()
                .variables
                .into_iter()
                .filter(|signal| signal.name.ends_with("::total"))
                .map(|signal| signal.value)
                .collect();
            assert_eq!(
                totals,
                if exact_last {
                    vec!["7", "3"]
                } else {
                    vec!["3", "3"]
                }
            );
        }
    }
}
