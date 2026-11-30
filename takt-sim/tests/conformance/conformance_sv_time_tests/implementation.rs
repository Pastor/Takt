//! TAKT-735: вход и время реализации сверяются без сдвига драйвера.
use super::*;
use takt_lang::generator::{FsmForm, GenerateOptions};

fn check_implementation(fixture: &str, port: &str, reenter: bool, controls: bool, table: bool) {
    assert!(verilator_available(), "для регрессии TAKT-735 нужен Verilator");
    let mut source = std::fs::read_to_string(fixture).unwrap();
    if reenter {
        source = source.replace("enter { o := 3; }", "enter { o := 3; } ref Idle;");
    }
    let (ast, _) = takt_lang::parse(&source, 0).unwrap();
    let model = construct_model(&ast, None, &[]).unwrap();
    let mut unit = build_unit(model.clone()).unwrap();
    let mut held = [0i128; 2];
    let mut expected = Vec::new();
    let mut driver = String::new();
    for i in 0..32 {
        let reset = controls && i == 17;
        let en = !(controls && matches!(i, 1 | 5 | 6 | 17 | 22));
        if reset {
            unit = build_unit(model.clone()).unwrap();
            held = [0, 1]; // корневой enter выполняется цепью reset
        } else if en {
            unit.set_time_ns(i * 1_000_000);
            assert!(!matches!(unit.tick(), TickResult::Failed(_)));
            for (slot, name) in held.iter_mut().zip([port, "o"]) {
                if let Some(Value::Number(n)) = unit.variable(name) { *slot = n; }
            }
        }
        let state = match unit.current_state() {
            Some("Idle") => 0, Some("Work") => 1, Some("Done") => 2,
            other => panic!("состояние Host: {other:?}"),
        };
        expected.push([held[0], held[1], state]);
        driver.push_str(&format!("@(negedge clk); time_ms = {i}; rst_n = {}; en = {}; @(posedge clk); #1 $display(\"TICK %0d %0d %0d\", {port}, o, STATE_EXPR);\n", u8::from(!reset), u8::from(en)));
    }
    let dir = build_dir("implementation");
    let mut options = GenerateOptions::default();
    options.fsm = if table { FsmForm::Table } else { FsmForm::default() };
    takt_lang::compile_to_sv("impltime", &source, dir.to_str().unwrap(), &[], &options).unwrap();
    let rtl = std::fs::read_to_string(dir.join("impltime.sv")).unwrap();
    let variant = |suffix: &str| rtl.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .find(|token| token.ends_with(suffix)).expect("вариант состояния");
    let state_expr = format!("(dut.state == dut.{} ? 0 : dut.state == dut.{} ? 1 : 2)", variant("_IDLE"), variant("_WORK"));
    let driver = driver.replace("STATE_EXPR", &state_expr);
    let tb = format!(r#"module tb;
logic clk=0, rst_n=0, en=0;
logic [7:0] time_ms=0, {port}, o;
logic is_done;
impltime dut(.clk(clk), .rst_n(rst_n), .en(en), .time_ms(time_ms), .{port}({port}), .o(o), .is_done(is_done));
always #5 clk=~clk;
initial begin
@(posedge clk); #1;
{driver}
$finish;
end
endmodule
"#);
    std::fs::write(dir.join("tb.sv"), tb).unwrap();
    let build = Command::new("verilator").current_dir(&dir).args(["--binary", "-j", "2", "--timing", "-Wno-fatal", "--top-module", "tb", "tb.sv", "impltime.sv", "-o", "simtb"]).output().unwrap();
    assert!(build.status.success(), "{}", String::from_utf8_lossy(&build.stderr));
    let run = Command::new(dir.join("obj_dir/simtb")).output().unwrap();
    assert!(run.status.success());
    let actual: Vec<[i128; 3]> = String::from_utf8_lossy(&run.stdout).lines().filter_map(|l| {
        let mut values = l.strip_prefix("TICK ")?.split_whitespace();
        Some(std::array::from_fn(|_| values.next().unwrap().parse().unwrap()))
    }).collect();
    assert_eq!(actual, expected, "{fixture}: порт реализации, o, состояние Host; reenter={reenter}, controls={controls}, table={table}");
    let synth = Command::new("yosys").current_dir(&dir).args(["-Q", "-T", "-p", "read_verilog -sv impltime.sv; synth -top impltime"]).output().expect("Yosys обязателен");
    assert!(synth.status.success(), "{}", String::from_utf8_lossy(&synth.stderr));
}

#[test]
fn nested_after_matches_sv() {
    check_implementation("tests/data/eval/time_in_implementation.takt", "h", false, false, false);
}
#[test]
fn nested_every_matches_sv() {
    check_implementation("tests/data/eval/every_in_implementation.takt", "t", false, false, false);
}
#[test]
fn nested_time_reentry_reset_enable_matches_sv() {
    for (fixture, port) in [("time_in_implementation", "h"), ("every_in_implementation", "t")] {
        for table in [false, true] {
            check_implementation(&format!("tests/data/eval/{fixture}.takt"), port, true, true, table);
        }
    }
}
