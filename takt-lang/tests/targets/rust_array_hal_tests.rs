//! Совместимость прежнего HAL массива и исполнение нового индексного интерфейса.
use std::process::Command;
const SOURCE: &str = "in samples:[u8;2]; out values:[u8;2]:={13,29}; var first:bool:=true; start Run { always { if first { values[1]:=samples[0]; first:=false; } else { values:=samples; } } ref Run; }";
fn execute(source: &str, host: &str) {
    let dir = tempfile::tempdir().unwrap();
    takt_lang::compile_to_rust(
        "probe",
        source,
        dir.path().to_str().unwrap(),
        &[],
        &Default::default(),
    )
    .unwrap();
    std::fs::write(dir.path().join("host.rs"), host).unwrap();
    let output = Command::new("rustc")
        .args(["--edition=2024", "host.rs", "-o", "host"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let output = Command::new(dir.path().join("host")).output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}
#[test]
fn previous_scalar_leaf_hal_runs_without_source_changes() {
    execute(SOURCE, include_str!("../data/rust_array_hal_legacy.rs"));
}
#[test]
fn indexed_hal_override_runs_partial_and_snapshot_writes() {
    let legacy = include_str!("../data/rust_array_hal_legacy.rs");
    let begin = legacy.find("impl Hal for Host {").unwrap();
    let end = legacy.find("\nfn main()").unwrap();
    let methods = r#"impl Hal for Host {
        fn read_u8(&mut self,_port:InU8Port)->u8 { panic!("legacy read is unused") }
        fn write_u8(&mut self,_port:OutU8Port,_value:u8) { panic!("legacy write is unused") }
        fn read_u8array2(&mut self,_port:InU8Array2Port,index:usize)->u8 { assert!(index<2); self.samples[index] }
        fn write_u8array2(&mut self,_port:OutU8Array2Port,index:usize,value:u8) { assert!(index<2); self.values.borrow_mut()[index]=value; }
    }"#;
    execute(
        SOURCE,
        &format!("{}{}{}", &legacy[..begin], methods, &legacy[end..]),
    );
}
#[test]
fn dynamic_negative_index_is_checked_before_calling_hal() {
    let source = "in samples:[u8;2]; out value:u8; var index:i8:=-1; start Run { always { value:=samples[index]; } ref Run; }";
    execute(
        source,
        r#"#[path="probe.rs"] mod generated;
    use generated::*; use std::rc::Rc; use std::cell::Cell;
    struct Host(Rc<Cell<usize>>);
    impl Hal for Host {
        fn read_u8(&mut self,_port:InU8Port)->u8 { self.0.set(self.0.get()+1); 0 }
        fn write_u8(&mut self,_port:OutU8Port,_value:u8) { self.0.set(self.0.get()+1); }
    }
    fn main() {let calls=Rc::new(Cell::new(0));let mut model=Probe::new(Host(calls.clone())); model.init();
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(||model.tick())).is_err()); assert_eq!(calls.get(),0);
    }"#,
    );
}
#[test]
fn legacy_projection_name_collision_is_a_diagnostic() {
    let dir = tempfile::tempdir().unwrap();
    let err=takt_lang::compile_to_rust("probe","in samples:[u8;2]; in samples_0:u8; out value:u8; start Run { always { value:=samples[0] + samples_0; } }",dir.path().to_str().unwrap(),&[],&Default::default()).unwrap_err();
    assert_eq!(err.code.as_deref(), Some("RS-005"), "{err:?}");
}
