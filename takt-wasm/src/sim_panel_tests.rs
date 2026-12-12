//! Панель прогона: порты с родом поля, ручной ввод и значения после такта.

use super::*;
use serde_json::{Value, json};

/// Насос и вентилятор параллельно: по порту каждого рода, двусмысленное имя `on`.
const PLANT: &str = "enum Mode { Off, Slow = 3, Fast }\n\
model Pump {\n in on: bit;\n in armed: bool;\n in level: i16;\n in hold: duration;\n \
in gain: q(8, 8);\n in ratio: float;\n in mode: Mode;\n in mask: [bit;4];\n inout bus: u8;\n \
out speed: u8;\n out flags: [u8;2];\n \
start Run { always { if on { speed := level as u8; } } ref Run; }\n}\n\
model Fan { in on: bit; start Idle { ref Idle; } }\n\
start Main = Pump | Fan;\n";

fn json_of(text: &str) -> Value {
    serde_json::from_str(text).expect("ответ моста — JSON")
}

fn opened() -> (u32, Value) {
    let reply = json_of(&open(PLANT, "", 0, 0, Default::default(), Some(20)));
    assert_eq!(reply["ok"], true, "{reply}");
    (reply["id"].as_u64().expect("id") as u32, reply)
}

fn named(value: Value) -> std::collections::BTreeMap<String, Value> {
    serde_json::from_value(value).expect("словарь")
}

/// P1: порты отдаются с родом поля, границами и вариантами; двусмысленное имя -
/// квалифицированными формами.
#[test]
fn ports_carry_the_field_kind() {
    let (id, reply) = opened();
    let by_name = |name: &str| -> Value {
        reply["ports"]
            .as_array()
            .expect("ports")
            .iter()
            .find(|port| port["name"] == name)
            .cloned()
            .unwrap_or_else(|| panic!("нет порта {name}: {reply}"))
    };
    assert_eq!(
        by_name("Pump::on"),
        json!({"name": "Pump::on", "direction": "in", "type": "bit", "kind": "bit"})
    );
    assert_eq!(by_name("Fan::on")["kind"], "bit");
    assert_eq!(by_name("armed")["kind"], "bool");
    assert_eq!(
        by_name("level"),
        json!({"name": "level", "direction": "in", "type": "i16", "kind": "integer", "min": "-32768", "max": "32767"})
    );
    assert_eq!(by_name("hold")["kind"], "duration");
    assert_eq!(
        by_name("gain"),
        json!({"name": "gain", "direction": "in", "type": "q(8, 8)", "kind": "fixed", "m": 8, "n": 8, "sat": false})
    );
    assert_eq!(by_name("ratio")["kind"], "float");
    assert_eq!(
        by_name("mode")["variants"],
        json!([{"name": "Off", "value": "0"}, {"name": "Slow", "value": "3"}, {"name": "Fast", "value": "4"}])
    );
    assert_eq!(
        by_name("mask")["kind"],
        "composite",
        "бит-вектор - массив разрядов"
    );
    assert_eq!(by_name("bus")["direction"], "inout");
    assert_eq!(by_name("speed")["direction"], "out");
    assert_eq!(by_name("flags")["kind"], "composite");
    assert!(
        !reply["ports"]
            .as_array()
            .unwrap()
            .iter()
            .any(|port| port["name"] == "on"),
        "голого двусмысленного имени нет"
    );
    assert_eq!(reply["values"]["speed"], "0", "значения до первого такта");
    close(id);
}

/// P2: ручной ввод ложится перед следующим тактом, такт отдаёт применённое и значения.
#[test]
fn inputs_reach_the_next_tick() {
    let (id, _) = opened();
    let first = json_of(&tick(id, 1, false, None));
    assert_eq!(first["values"]["speed"], "0");
    assert_eq!(first["manual"], json!([[]]));
    let set = json_of(&inputs(
        id,
        &named(json!({"Pump::on": 1, "level": 42})),
        &named(json!({"bus": 7})),
    ));
    assert_eq!(set, json!({"ok": true, "set": 3}));
    let second = json_of(&tick(id, 2, false, None));
    assert_eq!(second["values"]["speed"], "42", "{second}");
    assert_eq!(second["values"]["bus"], "7", "{second}");
    assert_eq!(
        second["manual"],
        json!([
            [
                {"name": "Pump::on", "field": "in", "value": 1},
                {"name": "level", "field": "in", "value": 42},
                {"name": "bus", "field": "inout", "value": 7}
            ],
            []
        ]),
        "по списку на строку, применённое - на первом такте порции"
    );
    close(id);
}

/// P3: отказ ввода - текст эталона; закрытый прогон отвечает отказом.
#[test]
fn a_bad_input_is_refused_by_the_reference() {
    let (id, _) = opened();
    let refused = json_of(&inputs(id, &named(json!({"on": 1})), &Default::default()));
    assert_eq!(refused["ok"], false, "{refused}");
    let text = refused["error"]["message"].as_str().expect("текст");
    assert!(
        text.contains("SIM-031") && text.contains("Pump::on"),
        "{text}"
    );
    close(id);
    let closed = json_of(&inputs(
        id,
        &named(json!({"level": 1})),
        &Default::default(),
    ));
    assert_eq!(closed["ok"], false, "{closed}");
}

#[test]
fn recorded_ticks_replay_inputs_and_guards() {
    let scenario = r#"[{"in_ports":{"Pump::on":1,"level":7}},
        {"guard":{"out":{"speed":42}},"time_ms":9},{}]"#;
    let open_run = |scenario| {
        let reply = json_of(&open(PLANT, scenario, 0, 0, Default::default(), Some(3)));
        assert_eq!(reply["ok"], true, "{reply}");
        reply["id"].as_u64().unwrap() as u32
    };
    let id = open_run(scenario);
    assert_eq!(
        json_of(&inputs(
            id,
            &named(json!({"Pump::level":42})),
            &Default::default()
        ))["ok"],
        true
    );
    let run = json_of(&tick(id, 3, true, None));
    let recorded = run["recorded"].as_array().expect("записанные шаги");
    assert_eq!(recorded.len(), 3);
    assert_eq!(
        json_of(recorded[0].as_str().unwrap())["in_ports"]["level"],
        42
    );
    let scenario = format!(
        "[{}]",
        recorded
            .iter()
            .map(|step| step.as_str().unwrap())
            .collect::<Vec<_>>()
            .join(",")
    );
    let replay = open_run(&scenario);
    let again = json_of(&tick(replay, 3, true, None));
    assert_eq!(again["lines"], run["lines"]);
    close(id);
    close(replay);
}

#[test]
fn edits_replace_only_unplayed_ticks() {
    let source = "in x: u8; out y: u8; start Read { always { y := x; } ref Read; }";
    let scenario = r#"[{"in_ports":{"x":3}},{},{}]"#;
    let edited = r#"[{"in_ports":{"x":9}},{},{"in_ports":{"x":8}}]"#;
    let opened = json_of(&open(source, scenario, 0, 0, Default::default(), Some(3)));
    let id = opened["id"].as_u64().unwrap() as u32;
    assert_eq!(json_of(&tick(id, 1, false, None))["values"]["y"], "3");
    assert_eq!(
        json_of(&tick(id, 1, false, Some(edited)))["values"]["y"],
        "3"
    );
    assert_eq!(json_of(&tick(id, 1, false, None))["values"]["y"], "8");
    close(id);

    let opened = json_of(&open(source, edited, 0, 0, Default::default(), Some(3)));
    let id = opened["id"].as_u64().unwrap() as u32;
    assert_eq!(json_of(&tick(id, 1, false, None))["values"]["y"], "9");
    close(id);
}

#[test]
fn recording_keeps_completed_ticks_before_a_guard_failure() {
    let source = "out x: u8; start Read { ref Read; }";
    let scenario = r#"[{},{"guard":{"out":{"x":42}}}]"#;
    let opened = json_of(&open(source, scenario, 0, 0, Default::default(), Some(2)));
    let id = opened["id"].as_u64().unwrap() as u32;
    let reply = json_of(&tick(id, 2, true, None));
    assert_eq!(reply["recorded"], json!(["{}"]));
    assert_eq!(reply["lines"].as_array().unwrap().len(), 1);
    assert!(reply["failure"].is_string());
    close(id);
}

#[test]
fn recorded_ticks_keep_the_external_stub_beyond_the_scenario() {
    let source =
        "extern fn read() -> u8; out x: u8; start Read { always { x := read(); } ref Read; }";
    let scenario = r#"[{"extern":{"read":42}}]"#;
    let opened = json_of(&open(source, scenario, 0, 0, Default::default(), Some(2)));
    let id = opened["id"].as_u64().unwrap() as u32;
    let reply = json_of(&tick(id, 2, true, None));
    assert_eq!(reply["values"]["x"], "42", "{reply}");
    let recorded = reply["recorded"].as_array().unwrap();
    assert_eq!(recorded.len(), 2);
    assert_eq!(recorded[0], recorded[1]);
    assert_eq!(json_of(recorded[1].as_str().unwrap())["extern"]["read"], 42);
    close(id);
}

#[test]
fn signal_snapshots_separate_instances_and_shared_parents() {
    let source = "var x: u8 := 9; model C { var x: u8 := 1; in a: bit; out b: bit; inout bus: u8; start S { always { x := x + 1; } ref S; } } start Main = C | C;";
    let reply = json_of(&open(source, "", 0, 0, Default::default(), Some(10)));
    assert_eq!(reply["ok"], true, "{reply}");
    let variables = reply["signals"]["variables"].as_array().unwrap();
    assert_eq!(
        variables.len(),
        3,
        "общий родитель один, локальные ячейки раздельны: {reply}"
    );
    let ids: std::collections::BTreeSet<_> = variables
        .iter()
        .map(|v| v["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids.len(), 3);
    assert_eq!(reply["signals"]["inputs"].as_array().unwrap().len(), 4);
    assert_eq!(reply["signals"]["outputs"].as_array().unwrap().len(), 4);
    let id = reply["id"].as_u64().unwrap() as u32;
    let stepped = json_of(&tick(id, 1, false, None));
    let after = stepped["signals"]["variables"].as_array().unwrap();
    assert_eq!(
        after.iter().map(|v| &v["id"]).collect::<Vec<_>>(),
        variables.iter().map(|v| &v["id"]).collect::<Vec<_>>()
    );
    assert_eq!(
        after.iter().filter(|v| v["value"] == "2").count(),
        2,
        "{stepped}"
    );
    close(id);
}

#[test]
fn signal_delta_uses_the_last_two_ticks_of_a_batch() {
    let source = "var count: u64 := 9007199254740992; start S { always { if count = 9007199254740992 { count := count + 1; } } ref S; }";
    let opened = json_of(&open(source, "", 0, 0, Default::default(), Some(10)));
    assert_eq!(
        opened["signals"]["variables"][0]["value"],
        "9007199254740992"
    );
    let id = opened["id"].as_u64().unwrap() as u32;
    let batch = json_of(&tick(id, 2, false, None));
    assert_eq!(
        batch["signals"]["variables"][0]["value"],
        "9007199254740993"
    );
    assert_eq!(
        batch["signals"], batch["previous_signals"],
        "последний такт не менял ячейку: {batch}"
    );
    let empty = json_of(&tick(id, 0, false, None));
    assert_eq!(empty["signals"], empty["previous_signals"]);
    close(id);
    let reset = json_of(&open(source, "", 0, 0, Default::default(), Some(10)));
    assert_eq!(
        reset["signals"]["variables"][0]["value"],
        "9007199254740992"
    );
    close(reset["id"].as_u64().unwrap() as u32);
}

#[test]
fn signal_ids_survive_switching_between_state_implementations() {
    let source = "model C { var value: u8 := 0; start S { always { value := value + 1; } next Done; } state Done; } model Parent { start First = C | C { next Second; } state Second = C { next Finished; } state Finished; } start Main = Parent;";
    let opened = json_of(&open(source, "", 0, 0, Default::default(), Some(20)));
    assert_eq!(opened["ok"], true, "{opened}");
    let original = opened["signals"]["variables"].as_array().unwrap();
    assert_eq!(original.len(), 3, "неактивная реализация уже имеет ячейку");
    let ids = original.iter().map(|v| v["id"].clone()).collect::<Vec<_>>();
    let id = opened["id"].as_u64().unwrap() as u32;
    for _ in 0..5 {
        let step = json_of(&tick(id, 1, false, None));
        assert_eq!(
            step["signals"]["variables"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["id"].clone())
                .collect::<Vec<_>>(),
            ids,
            "{step}"
        );
    }
    close(id);
}

/// У блока есть собственный адрес и тип; отказ не портит предыдущую постановку.
#[test]
fn signal_inputs_validate_type_and_direction_before_tick() {
    let (id, opened) = opened();
    let field = |bare: &str| -> Value {
        opened["signals"]["inputs"]
            .as_array()
            .expect("входы")
            .iter()
            .find(|signal| {
                signal["name"]
                    .as_str()
                    .is_some_and(|name| name.ends_with(&format!("::{bare}")))
            })
            .unwrap_or_else(|| panic!("нет входа {bare}"))
            .get("field")
            .expect("тип поля")
            .clone()
    };
    let level = field("level");
    assert_eq!(level["min"], "-32768");
    let on = field("on");
    let address = level["name"].as_str().expect("адрес");
    assert!(address.starts_with('@'));
    assert_eq!(
        json_of(&inputs(
            id,
            &named(json!({address: -32768})),
            &Default::default()
        ))["ok"],
        true
    );
    for (port, invalid) in [
        (level.clone(), json!(-32769)),
        (level.clone(), json!(32768)),
        (level.clone(), json!(1.5)),
        (field("armed"), json!(1)),
        (on, json!(2)),
        (field("gain"), json!(128.0)),
        (field("mode"), json!(2)),
        (field("hold"), json!(-1)),
    ] {
        let name = port["name"].as_str().expect("адрес");
        let refused = json_of(&inputs(
            id,
            &named(json!({name: invalid})),
            &Default::default(),
        ));
        assert_eq!(refused["ok"], false, "{refused}");
    }
    for name in ["@999:on", "@1:nope"] {
        assert_eq!(
            json_of(&inputs(id, &named(json!({name: 1})), &Default::default()))["ok"],
            false
        );
    }
    let output = &opened["signals"]["outputs"][0]["field"]["name"];
    let output = output.as_str().expect("адрес выхода");
    assert_eq!(
        json_of(&inputs(id, &named(json!({output: 1})), &Default::default()))["ok"],
        false
    );
    let after = json_of(&tick(id, 1, false, None));
    assert_eq!(
        after["values"]["level"], "-32768",
        "отказы сохраняют прежнюю постановку"
    );
    close(id);
}

/// Точное поле отделено от округлённого вывода трассы.
#[test]
fn signal_edit_values_keep_float_fixed_and_nanosecond_duration() {
    let (id, opened) = opened();
    let address = |name: &str| {
        opened["signals"]["inputs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|signal| {
                signal["name"]
                    .as_str()
                    .unwrap()
                    .ends_with(&format!("::{name}"))
            })
            .unwrap()["field"]["name"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let ratio = address("ratio");
    let gain = address("gain");
    let hold = address("hold");
    let accepted = json_of(&inputs(
        id,
        &named(json!({
            ratio: 0.00001, gain: {"fixed_repr":"32767"}, hold: {"duration_ns":"1"}
        })),
        &Default::default(),
    ));
    assert_eq!(accepted["ok"], true, "{accepted}");
    let ticked = json_of(&tick(id, 1, true, None));
    for (name, expected) in [
        ("ratio", "0.00001"),
        ("gain", "127.99609375"),
        ("hold", "0.000001"),
    ] {
        let signal = ticked["signals"]["inputs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|signal| signal["field"]["name"] == address(name))
            .unwrap();
        assert_eq!(signal["edit_value"], expected);
    }
    close(id);
}

#[test]
fn history_frames_keep_each_tick_and_distinct_instance_transitions() {
    let source = "model Meter { in level: u8; out observed: u8;\n\
        start Idle { always { observed := level; } ref Run: level > 0; }\n\
        state Run { always { observed := level; } ref Idle; } }\n\
        start Main = Meter | Meter;";
    let opened = json_of(&open(source, "", 0, 0, Default::default(), Some(8)));
    assert_eq!(opened["ok"], true, "{opened}");
    let id = opened["id"].as_u64().unwrap() as u32;
    let input = opened["signals"]["inputs"][0]["field"]["name"]
        .as_str()
        .unwrap();
    let set = json_of(&inputs(id, &named(json!({input: 9})), &Default::default()));
    assert_eq!(set["ok"], true, "{set}");
    let batch = json_of(&tick(id, 3, true, None));
    let frames = batch["frames"]
        .as_array()
        .expect("полный кадр каждого такта");
    assert_eq!(frames.len(), 3);
    assert_eq!(frames[0]["signals"]["inputs"][0]["value"], "9");
    assert_eq!(frames[0]["signals"]["inputs"][1]["value"], "0");
    assert_eq!(frames[0]["signals"]["outputs"][0]["value"], "9");
    let events: Vec<_> = frames
        .iter()
        .flat_map(|frame| frame["transitions"].as_array().unwrap())
        .collect();
    assert!(!events.is_empty());
    assert!(events.iter().all(|event| event["path"][0]["step"] == 1));
    assert!(
        events
            .iter()
            .any(|event| event["from"] == "Idle" && event["to"] == "Run")
    );
    assert_eq!(batch["signals"], frames[2]["signals"]);
    assert_eq!(batch["recorded"].as_array().unwrap().len(), 3);
    close(id);
}

/// Схема вложенного входа и его точный адрес сохраняют границы и экземпляр.
#[test]
fn scenario_composite_fields_and_exact_instance() {
    let source = r#"
struct Packet { data: [u64;2], signed: i64 }
model Meter {
 in packet: Packet;
 out observed: u64;
 start Run { always { observed := packet.data[1]; } ref Run; }
}
start Main = Meter | Meter;
"#;
    let reply = json_of(&open(source, "[]", 0, 0, Default::default(), None));
    assert_eq!(reply["ok"], true, "{reply}");
    let id = reply["id"].as_u64().unwrap() as u32;
    let input_signals = reply["signals"]["inputs"].as_array().unwrap();
    assert_eq!(input_signals.len(), 2);
    let field = &input_signals[0]["field"];
    assert_eq!(field["children"][0]["array_len"], 2);
    assert_eq!(
        field["children"][0]["children"][1]["max"],
        "18446744073709551615"
    );
    let address = field["name"].as_str().unwrap();
    for invalid in [
        "[[],0]",
        "[[0,18446744073709551616],0]",
        "[[0,1],-9223372036854775809]",
    ] {
        let request = std::collections::BTreeMap::from([(address.to_owned(), json_of(invalid))]);
        let refused = json_of(&inputs(id, &request, &Default::default()));
        assert_eq!(refused["ok"], false, "{refused}");
    }
    let scenario = format!(
        r#"[{{"in_ports":{{"{address}":[[0,18446744073709551615],-9223372036854775808]}}}}]"#
    );
    let result = json_of(&tick(id, 1, false, Some(&scenario)));
    assert_eq!(result["ok"], true, "{result}");
    let outputs = result["signals"]["outputs"].as_array().unwrap();
    assert_eq!(outputs[0]["value"], "18446744073709551615");
    assert_eq!(outputs[1]["value"], "0");
    close(id);
}

#[test]
fn named_array_dimensions_and_recursive_guards_survive_the_sim_bridge() {
    let source = include_str!("../tests/data/arrays/contracts.takt");
    let scenario = include_str!("../tests/data/arrays/contracts.json");
    let opened = json_of(&open(source, scenario, 0, 0, Default::default(), None));
    assert_eq!(opened["ok"], true, "{opened}");
    let id = opened["id"].as_u64().unwrap() as u32;
    let result = json_of(&tick(id, 3, true, None));
    assert_eq!(result["ok"], true, "{result}");
    assert!(result["failure"].is_null(), "{result}");
    assert_eq!(result["values"]["feedback_mask"], "3", "{result}");
    assert_eq!(result["values"]["values"], "[5,7]", "{result}");
    assert_eq!(result["recorded"].as_array().unwrap().len(), 3);
    close(id);
}
