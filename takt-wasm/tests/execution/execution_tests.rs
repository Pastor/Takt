//! TAKT-740: одна и та же модель проходит статический анализ и реальный такт.
use serde_json::Value as Json;
use takt_lang::layout;
use takt_sim::{TickResult, Unit, Value, build_unit};

const SOURCE: &str = include_str!("../data/execution/execution-order.takt");
fn report(source: &str) -> Json {
    let graph = layout::graph_of(source).unwrap();
    let json = serde_json::to_value(layout::json::graph_json(graph, source)).unwrap();
    assert!(
        json["execution"].is_object(),
        "graph must expose instance execution analysis: {json}"
    );
    assert!(json["execution"]["unavailable"].is_null(), "{json}");
    json["execution"].clone()
}
fn unit(source: &str) -> Unit {
    let (ast, _) = takt_lang::parse(source, 0).unwrap();
    build_unit(takt_lang::semantic::tree::construct_model(&ast, None, &[]).unwrap()).unwrap()
}
fn tick(unit: &mut Unit) {
    assert!(!matches!(unit.tick(), TickResult::Failed(_)));
}
fn n(unit: &Unit, name: &str) -> i128 {
    match unit.variable(name) {
        Some(Value::Number(n)) => n,
        other => panic!("{name}: {other:?}"),
    }
}
fn ids(report: &Json) -> Vec<&str> {
    report["instances"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap())
        .collect()
}

#[test]
fn execution_order_matches_reads_and_state_observation_in_real_tick() {
    let r = report(SOURCE);
    assert_eq!(ids(&r), ["/", "Main[1]:A", "Main[2]:B"]);
    let deps = r["dependencies"].as_array().unwrap();
    assert!(deps.iter().any(|d| d["from"] == "Main[1]:A"
        && d["to"] == "Main[2]:B"
        && d["resource"] == "/::shared"
        && d["kind"] == "read"));
    assert!(
        deps.iter()
            .any(|d| d["from"] == "Main[1]:A" && d["to"] == "Main[2]:B" && d["kind"] == "state")
    );
    assert!(
        !r["instances"][2]["reads"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "/::seen"),
        "простое присваивание не читает левую часть"
    );
    let mut u = unit(SOURCE);
    tick(&mut u);
    assert_eq!((n(&u, "shared"), n(&u, "seen")), (1, 1));
    let active = u.active_instances();
    assert_eq!(active[1].path[0].step, 2);
    assert_eq!(active[1].state, "Noticed");
    let transitions = u.take_transition_instances();
    assert!(
        transitions
            .iter()
            .any(|transition| transition.predicate == "S(A) = Done")
    );
    let negative = SOURCE.replace("S(A) = Done", "S(A) != First");
    let mut u = unit(&negative);
    tick(&mut u);
    assert!(
        u.take_transition_instances()
            .iter()
            .any(|transition| transition.predicate == "S(A) != First")
    );
}

#[test]
fn execution_reverse_order_reads_previous_value_and_state() {
    let source = SOURCE.replace("Main = A | B", "Main = B | A");
    let r = report(&source);
    assert_eq!(ids(&r), ["/", "Main[1]:B", "Main[2]:A"]);
    let mut u = unit(&source);
    tick(&mut u);
    assert_eq!((n(&u, "shared"), n(&u, "seen")), (1, 0));
    assert_eq!(u.active_instances()[0].state, "Waiting");
    tick(&mut u);
    assert_eq!(n(&u, "seen"), 1);
    assert_eq!(u.active_instances()[0].state, "Noticed");
}

#[test]
fn execution_nested_mixed_and_repeated_leaf_addresses_match_trace() {
    let source = include_str!("../data/execution/execution-nested.takt");
    let r = report(source);
    assert_eq!(
        ids(&r),
        [
            "/",
            "Main[1]:Batch",
            "Main[1]:Batch/Inner[1]:A",
            "Main[1]:Batch/Inner[2]:Tail",
            "Main[1]:Batch/Inner[3]:R",
            "Main[1]:Batch/Inner[4]:R",
            "Main[2]:Batch",
            "Main[2]:Batch/Inner[1]:A",
            "Main[2]:Batch/Inner[2]:Tail",
            "Main[2]:Batch/Inner[3]:R",
            "Main[2]:Batch/Inner[4]:R"
        ]
    );
    let mut u = unit(source);
    tick(&mut u);
    let active = u.active_instances();
    assert_eq!(
        active.iter().map(|a| a.state.as_str()).collect::<Vec<_>>(),
        ["Done", "Done", "Done", "Done", "Done", "Done"]
    );
    for actual in active {
        let path = actual
            .path
            .iter()
            .map(|s| format!("{}[{}]:{}", s.owner, s.step, s.model))
            .collect::<Vec<_>>()
            .join("/");
        assert!(ids(&r).contains(&path.as_str()), "{path}");
    }
    let deps = r["dependencies"].as_array().unwrap();
    assert_eq!(deps.len(), 4);
    assert!(
        deps.iter()
            .all(|d| d["from"].as_str().unwrap().split('/').next()
                == d["to"].as_str().unwrap().split('/').next()),
        "экземпляры Batch не разделяют shared"
    );
    assert_eq!(r["instances"][2]["when"][2]["kind"], "chain");
    assert_eq!(r["instances"][2]["when"][2]["first"], 1);
    assert_eq!(
        r["instances"][2]["when"][2]["owner"],
        r["instances"][3]["when"][2]["owner"]
    );
}

#[test]
fn execution_local_functions_assembly_extern_and_unavailable_are_explicit() {
    let source = r#"
var shared: u8 := 0;
extern fn opaque() -> u8;
fn local() -> u8 { return shared; }
model A { start Run { always { assembly "c" { shared := opaque(); } } ref Run; } }
model B { var own: u8 := 0; start Run { always { own := local(); } ref Run; } }
start Main = A | B;
"#;
    let r = report(source);
    assert_eq!(
        r["instances"][1]["unknown"],
        serde_json::json!(["assembly", "extern:opaque"])
    );
    assert!(
        r["dependencies"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["resource"] == "/::shared")
    );
    let graph = layout::graph_of("start Main = Missing;").unwrap();
    let json =
        serde_json::to_value(layout::json::graph_json(graph, "start Main = Missing;")).unwrap();
    assert!(json["execution"]["unavailable"].is_string());
    assert_eq!(json["sheets"][0]["nodes"][0]["name"], "Main");
}

#[test]
fn execution_repeated_state_name_does_not_claim_a_unique_instance() {
    let source = "model A { start First { ref Done; } state Done; } model B { start Wait { ref Seen: S(A) = Done; } state Seen; } start Main = A | A | B;";
    let r = report(source);
    assert_eq!(r["instances"][3]["unknown"], serde_json::json!(["state:A"]));
    assert!(
        !r["dependencies"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["kind"] == "state")
    );
    let mut u = unit(source);
    tick(&mut u);
    assert_eq!(
        u.active_instances()
            .iter()
            .map(|a| a.path[0].step)
            .collect::<Vec<_>>(),
        [1, 2, 3]
    );
    assert_eq!(u.active_instances()[2].state, "Seen");
}

#[test]
fn execution_help_example_is_the_regression_source() {
    assert_eq!(
        SOURCE,
        include_str!("../../../book/src/11-execution/examples/neighbour_order.takt")
    );
}

#[test]
fn execution_model_level_composition_uses_the_runtime_owner() {
    let source =
        "model Leaf { start Run { ref Run; } } model Batch = Leaf | Leaf {} start Main = Batch;";
    let r = report(source);
    assert_eq!(
        ids(&r),
        [
            "/",
            "Main[1]:Batch",
            "Main[1]:Batch/Implement[1]:Leaf",
            "Main[1]:Batch/Implement[2]:Leaf"
        ]
    );
    let graph = serde_json::to_value(layout::json::graph_json(
        layout::graph_of(source).unwrap(),
        source,
    ))
    .unwrap();
    assert_eq!(
        graph["sheets"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == "Batch")
            .unwrap()["implementation_owner"],
        "Implement"
    );
    let mut u = unit(source);
    tick(&mut u);
    let active = u.active_instances();
    assert_eq!(active.len(), 2);
    assert_eq!(active[0].path[1].owner, "Implement");
    assert_eq!(active[1].path[1].step, 2);
}
