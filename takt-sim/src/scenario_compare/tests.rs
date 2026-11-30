//! Границы частоты публичного API сверки сценариев.
use super::{Request, compare};

fn request(dir: &std::path::Path, hz: u64) -> Request {
    let model = dir.join("probe.takt");
    let scenario = dir.join("scenario.json");
    std::fs::write(
        &model,
        "out result: bit; start Run { always { result := 1; } ref Run; }",
    )
    .unwrap();
    std::fs::write(&scenario, "[{},{}]").unwrap();
    Request {
        model,
        scenario,
        output: dir.join("report"),
        targets: vec!["c".into()],
        includes: Vec::new(),
        tick_hz: Some(hz),
    }
}

#[test]
fn library_rejects_zero_tick_frequency_without_panicking() {
    let dir = tempfile::tempdir().unwrap();
    let request = request(dir.path(), 0);
    let error = compare(&request).unwrap_err();
    assert!(error.contains("Частота должна быть больше нуля"), "{error}");
    let report = std::fs::read_to_string(request.output.join("report.json")).unwrap();
    assert!(report.contains(&error), "{report}");
}

#[test]
fn library_rejects_frequency_above_nanosecond_resolution() {
    for hz in [1_000_000_001, u64::MAX] {
        let dir = tempfile::tempdir().unwrap();
        let request = request(dir.path(), hz);
        let error = compare(&request).unwrap_err();
        assert!(
            error.contains("Частота") || error.contains("частота"),
            "{error}"
        );
        let report = std::fs::read_to_string(request.output.join("report.json")).unwrap();
        assert!(report.contains(&error), "{report}");
    }
}

#[test]
fn library_compares_valid_tick_frequency_with_exact_reference_time() {
    let dir = tempfile::tempdir().unwrap();
    let request = request(dir.path(), 1000);
    assert_eq!(compare(&request), Ok(true));
    let frames: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(request.output.join("reference.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(frames[0]["now_ns"], 0);
    assert_eq!(frames[1]["now_ns"], 1_000_000);
}
