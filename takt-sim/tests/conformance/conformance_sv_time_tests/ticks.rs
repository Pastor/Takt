//! Потактовая сверка начального отсчёта выдержки с настоящим RTL.
use super::*;
use takt_lang::generator::GenerateOptions;

fn check_initial_source(source: &str) {
    let (ast, _) = takt_lang::parse(source, 0).unwrap();
    let model = construct_model(&ast, None, &[]).unwrap();
    let mut unit = build_unit(model).unwrap();
    let expected: Vec<_> = (0..4)
        .map(|i| {
            unit.set_time_ns(i * 1_000_000);
            assert!(!matches!(unit.tick(), TickResult::Failed(_)));
            sim_value(&unit, "result")
        })
        .collect();
    assert_eq!(expected, [0, 0, 0, 1]);
    for mmio in [false, true] {
        let dir = build_dir(if mmio { "ticks_mmio" } else { "ticks" });
        let mut options = GenerateOptions::default();
        options.tick_hz = Some(1000);
        if mmio {
            takt_lang::compile_to_sv_mmio(
                "scenario",
                source,
                dir.to_str().unwrap(),
                &[],
                &[],
                &takt_lang::address_map::AddressEnv::default(),
                &options,
            )
            .unwrap();
        } else {
            takt_lang::compile_to_sv("scenario", source, dir.to_str().unwrap(), &[], &options)
                .unwrap();
        }
        std::fs::write(
            dir.join("tb.sv"),
            include_str!("../../../../docs/measurements/takt-736-sync-reproducer/tb.sv"),
        )
        .unwrap();
        let build = Command::new("verilator")
            .current_dir(&dir)
            .args([
                "--binary",
                "-j",
                "2",
                "--timing",
                "--assert",
                "-Wno-fatal",
                "--top-module",
                "tb",
                "scenario.sv",
                "tb.sv",
                "-o",
                "driver",
            ])
            .output()
            .expect("Verilator обязателен");
        assert!(
            build.status.success(),
            "{}",
            String::from_utf8_lossy(&build.stderr)
        );
        let run = Command::new(dir.join("obj_dir/driver")).output().unwrap();
        assert!(run.status.success());
        let actual: Vec<i128> = String::from_utf8_lossy(&run.stdout)
            .lines()
            .filter_map(|line| {
                let (_, value) = line.split_once("result=")?;
                Some(value.parse().unwrap())
            })
            .collect();
        assert_eq!(actual, expected, "mmio={mmio}");
    }
}

/// Сравнивает выходы после каждого разрешённого фронта, включая сброс с en=0.
fn check_ticks(ticks: u16, nested: bool, mmio: bool, table: bool, clock: bool) {
    let body = format!(
        "out result: u16; out pulse: u16; var r: u16 := 0; var p: u16 := 0;\n\
         start Waiting {{ every 1ms {{ p := p + 1; pulse := p; }} ref Done: after {ticks}t; }}\n\
         state Done {{ always {{ r := r + 1; result := r; }} {} }}",
        if nested { "" } else { "ref Waiting: after 1t;" }
    );
    let source = if nested {
        format!(
            "clock 1kHz; model Child {{ {body} }} model Host {{ start Idle {{ ref Work; }} state Work = Child {{ next Back; }} state Back {{ ref Idle; }} }} start Main = Host;"
        )
    } else {
        format!("clock 1kHz; {body}")
    };
    let source = if clock {
        source
    } else {
        source.replace("clock 1kHz;", "")
    };
    check_timed_source(
        &source,
        usize::from(ticks).max(8) * 3 + 30,
        mmio,
        table,
        clock,
        false,
    );
}

fn check_timed_source(
    source: &str,
    count: usize,
    mmio: bool,
    table: bool,
    clock: bool,
    skip: bool,
) {
    let (ast, _) = takt_lang::parse(source, 0).unwrap();
    let model = construct_model(&ast, None, &[]).unwrap();
    let mut unit = build_unit(model.clone()).unwrap();
    let mut expected = Vec::new();
    let mut driver = String::new();
    let mut held = [0i128; 2];
    for i in 0..count {
        let time = if skip {
            123 + i * 2 + usize::from(i > 9) * 11
        } else {
            i
        };
        let reset = i == 17;
        let en = !matches!(i, 0 | 5 | 6 | 17 | 22);
        if reset {
            unit = build_unit(model.clone()).unwrap();
            held = [0, 0];
        } else if en {
            unit.set_time_ns(i64::try_from(time).unwrap() * 1_000_000);
            assert!(!matches!(unit.tick(), TickResult::Failed(_)));
            for (slot, port) in held.iter_mut().zip(["result", "pulse"]) {
                if let Some(Value::Number(value)) = unit.variable(port) {
                    *slot = value;
                }
            }
        }
        expected.push(held);
        driver.push_str(&format!("@(negedge clk); time_ms=8'({time}); rst_n={}; en={}; @(posedge clk); #1 $display(\"TICK %0d %0d\", result, pulse);\n", u8::from(!reset), u8::from(en)));
    }
    let dir = build_dir("ticks_matrix");
    std::fs::write(dir.join("ticks.takt"), source).unwrap();
    std::fs::write(
        dir.join("expected.json"),
        serde_json::to_vec_pretty(&expected).unwrap(),
    )
    .unwrap();
    let mut options = GenerateOptions::default();
    options.tick_hz = clock.then_some(1000);
    options.fsm = if table {
        takt_lang::generator::FsmForm::Table
    } else {
        takt_lang::generator::FsmForm::Switch
    };
    if mmio {
        takt_lang::compile_to_sv_mmio(
            "ticks",
            source,
            dir.to_str().unwrap(),
            &[],
            &[],
            &takt_lang::address_map::AddressEnv::default(),
            &options,
        )
        .unwrap();
    } else {
        takt_lang::compile_to_sv("ticks", source, dir.to_str().unwrap(), &[], &options).unwrap();
    }
    let time_connection = if clock { "" } else { ",.time_ms(time_ms)" };
    std::fs::write(
        dir.join("tb.sv"),
        format!(
            r#"module tb;
logic clk=0, rst_n=0, en=0;
logic [15:0] result, pulse;
logic [7:0] time_ms=0;
logic is_done;
ticks dut(.clk(clk),.rst_n(rst_n),.en(en),.result(result),.pulse(pulse),.is_done(is_done){time_connection});
always #5 clk=~clk;
initial begin
@(posedge clk); #1;
{driver}
$finish;
end
endmodule
"#
        ),
    )
    .unwrap();
    for (program, args) in [
        (
            "verilator",
            vec!["--lint-only", "-Wall", "--top-module", "ticks", "ticks.sv"],
        ),
        (
            "verilator",
            vec![
                "--binary",
                "-j",
                "2",
                "--timing",
                "--assert",
                "-Wno-fatal",
                "--top-module",
                "tb",
                "ticks.sv",
                "tb.sv",
                "-o",
                "driver",
            ],
        ),
        (
            "yosys",
            vec![
                "-Q",
                "-T",
                "-p",
                "read_verilog -sv ticks.sv; synth -top ticks",
            ],
        ),
    ] {
        let output = Command::new(program)
            .current_dir(&dir)
            .args(args)
            .output()
            .expect("инструмент обязателен");
        assert!(
            output.status.success(),
            "{program}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    let run = Command::new(dir.join("obj_dir/driver")).output().unwrap();
    assert!(run.status.success());
    let actual: Vec<[i128; 2]> = String::from_utf8_lossy(&run.stdout)
        .lines()
        .filter_map(|line| {
            let mut values = line.strip_prefix("TICK ")?.split_whitespace();
            Some(std::array::from_fn(|_| {
                values.next().unwrap().parse().unwrap()
            }))
        })
        .collect();
    let difference = actual.iter().zip(&expected).position(|(a, b)| a != b);
    assert_eq!(actual.len(), expected.len());
    assert!(
        difference.is_none(),
        "source={source}, mmio={mmio}, table={table}, first={difference:?}: actual={:?}, expected={:?}",
        difference.map(|i| actual[i]),
        difference.map(|i| expected[i])
    );
}

fn check_matrix(boundaries: &[u16]) {
    for &ticks in boundaries {
        for nested in [false, true] {
            for mmio in [false, true] {
                for table in [false, true] {
                    check_ticks(ticks, nested, mmio, table, true);
                }
            }
        }
    }
}

#[test]
fn tick_boundaries_reset_enable_every_and_reentry() {
    check_matrix(&[0, 1, 2, 3]);
}

#[test]
fn wide_tick_boundaries_match_sv() {
    check_matrix(&[255, 256]);
}

#[test]
fn clock_profile_tick_timer_matches_sv() {
    for nested in [false, true] {
        for mmio in [false, true] {
            for table in [false, true] {
                check_ticks(2, nested, mmio, table, false);
            }
        }
    }
}

#[test]
fn initial_after_two_ticks_matches_sv_and_mmio() {
    check_initial_source(include_str!(
        "../../../../docs/measurements/takt-736-sync-reproducer/scenario.takt"
    ));
}

#[test]
fn initial_timer_does_not_depend_on_start_state_name() {
    check_initial_source(
        &include_str!("../../../../docs/measurements/takt-736-sync-reproducer/scenario.takt")
            .replace("Waiting", "End"),
    );
}

#[test]
fn clock_profile_every_enable_entry_matches_sv() {
    for mmio in [false, true] {
        for table in [false, true] {
            check_ticks(0, false, mmio, table, false);
        }
    }
}

fn check_clock_phase(nested: bool, named_end: bool) {
    let start = if named_end { "End" } else { "Waiting" };
    let body = format!(
        "out result: u16; out pulse: u16; var p: u16 := 0;
        start {start} {{ every 5ms {{ p := p + 1; pulse := p; }}
            ref {start}: p < 3; ref Done: after 12ms; }}
        state Done {{ always {{ result := 1; }} ref {start}: after 2ms; }}"
    );
    let source = if nested {
        format!("model Child {{ {body} }} start Main = Child;")
    } else {
        body
    };
    for mmio in [false, true] {
        for table in [false, true] {
            check_timed_source(&source, 54, mmio, table, false, true);
        }
    }
}

#[test]
fn clock_entry_preserves_phase_with_skipped_deadlines() {
    for nested in [false, true] {
        check_clock_phase(nested, false);
    }
}

#[test]
fn clock_entry_start_named_end_has_zero_initial_elapsed() {
    check_clock_phase(false, true);
}
