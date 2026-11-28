//! TAKT-724: arrows inherit the assignment execution model.
use takt_sim::Value;
fn trace(source: &str) -> Vec<(Value, Value)> {
    let (ast, _) = takt_lang::parse(source, 0).unwrap();
    let model = takt_lang::semantic::tree::construct_model(&ast, None, &[]).unwrap();
    let mut unit = takt_sim::build_unit(model).unwrap();
    (1..=4)
        .map(|tick| {
            unit.set_port("sensor", Value::Number(tick));
            unit.tick();
            (
                unit.variable("led").unwrap(),
                unit.variable("calls").unwrap(),
            )
        })
        .collect()
}
#[test]
fn port_operators_keep_traces_and_evaluate_calls_once() {
    let old = "in sensor: u8; out led: u8; var value: u8 := 0; var calls: u8 := 0; fn sample() -> u8 { calls := calls + 1; return sensor; } start S { always { value := sensor; led := sample() + value; } }";
    let new = old
        .replace("value := sensor", "sensor -> value")
        .replace("led := sample() + value", "led <- sample() + value");
    let expected: Vec<_> = (1..=4)
        .map(|tick| (Value::Number(tick * 2), Value::Number(tick)))
        .collect();
    assert_eq!(trace(old), expected);
    assert_eq!(trace(&new), expected);
}
#[test]
fn port_operators_inout_reads_the_latest_write() {
    let source = "inout bus: u8 := 1; out led: u8; var value: u8 := 0; var calls: u8 := 0; in sensor: u8; start S { always { bus -> value; bus <- value + 1; bus -> value; led <- value; calls := calls + 1; } }";
    let expected: Vec<_> = (1..=4)
        .map(|tick| (Value::Number(tick + 1), Value::Number(tick)))
        .collect();
    assert_eq!(trace(source), expected);
}

#[test]
fn port_operators_evaluate_read_destination_index_once() {
    let old = "in sensor: u8; out led: u8; var values: [u8; 2] := {0,0}; var calls: u8 := 0; fn index() -> u8 { calls := calls + 1; return 0; } start S { always { values[index()] := sensor; led := values[0]; } }";
    let new = old
        .replace("values[index()] := sensor", "sensor -> values[index()]")
        .replace("led := values[0]", "led <- values[0]");
    let expected: Vec<_> = (1..=4)
        .map(|tick| (Value::Number(tick), Value::Number(tick)))
        .collect();
    assert_eq!(trace(old), expected);
    assert_eq!(trace(&new), expected);
}

#[test]
fn port_operators_in_for_body_keep_comparison_step_execution() {
    let source = "in sensor:u8; out led:u8; var value:u8:=0; var calls:u8:=0; start S { always { for var x:u8:=0; x<1; x<-1 { calls:=calls+1; x:=x+1; sensor->value; led<-value; } } }";
    let expected: Vec<_> = (1..=4)
        .map(|tick| (Value::Number(tick), Value::Number(tick)))
        .collect();
    assert_eq!(trace(source), expected);
    assert_eq!(trace(&source.replace("<-1", "< -1")), expected);
}
