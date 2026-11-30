//! Потактовая сверка начального отсчёта выдержки с настоящим RTL.
use super::*;
use takt_lang::generator::GenerateOptions;

#[test]
fn initial_after_two_ticks_matches_sv_and_mmio() {
    let source =
        include_str!("../../../../docs/measurements/takt-736-sync-reproducer/scenario.takt");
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
