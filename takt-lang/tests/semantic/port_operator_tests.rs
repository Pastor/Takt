//! TAKT-724: явные операции портов и обратная совместимость.
use takt_lang::diagnostics::{Diagnostic, Level};
fn errors(body: &str) -> Vec<Diagnostic> {
    let source = format!(
        "in sensor: u8; out led: u8; var value: u8 := 0; start S {{ always {{ {body} }} }}"
    );
    takt_lang::collect_compile_diagnostics("ports.takt", &source, &[], false)
        .into_iter()
        .filter(|d| d.level == Level::Error)
        .collect()
}
#[test]
fn port_operators_accept_input_and_output() {
    for body in [
        "sensor -> value; led <- value;",
        "sensor->value;led<-value+1;",
        "led <- sensor > 0 ? sensor : 0;",
    ] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
}
#[test]
fn port_operators_preserve_old_assignment_and_comparison() {
    for body in [
        "value := sensor; led := value;",
        "if value<-1 { value := 0; }",
        "if value<-1+2 { value := 0; }",
        "if value < -1 { value := 0; }",
    ] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
}
#[test]
fn port_operators_reject_non_ports_and_wrong_directions() {
    for body in [
        "value <- 1;",
        "value -> value;",
        "sensor <- value;",
        "led -> value;",
        "sensor -> led;",
    ] {
        assert!(!errors(body).is_empty(), "{body}");
    }
}

#[test]
fn port_operators_support_inout_and_composite_places() {
    for source in [
        "inout bus: u8; var v: u8 := 0; start S { always { bus -> v; bus <- v + 1; } }",
        "struct Packet { x: u8 } in sensor: Packet; out led: Packet; var v: Packet := {0}; start S { always { sensor -> v; led <- v; sensor.x -> v.x; led.x <- v.x; } }",
        "in sensor: [u8;2]; out led: [u8;2]; var v: [u8;2] := {0,0}; var i: u8 := 0; start S { always { sensor[i] -> v[i]; led[i] <- v[i]; } }",
        "in sensor: u8; out led: u8; var v: u8 := 0; start S { always { sensor.1 -> v.2; led.3 <- v.2; } }",
    ] {
        let ds = takt_lang::collect_compile_diagnostics("places.takt", source, &[], false);
        assert!(
            !ds.iter().any(|d| d.level == Level::Error),
            "{source}: {ds:?}"
        );
    }
}
#[test]
fn port_operators_keep_rhs_precedence_and_unary_minus() {
    for body in [
        "led <- -value;",
        "led <- value < sensor;",
        "led <- sensor ? value : 0;",
        "led <- value || sensor;",
        "led <- value as u8;",
        "led <-(value+sensor);",
        "led<-sensor*value+1;",
        "led<--value;",
        "led <- ~value;",
        "led <- !value;",
        "led /* before */ <- /* after */ value;",
        "led // before\n <- value;",
        "led <- (value<-1);",
    ] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
}
#[test]
fn port_operators_reject_chain_nested_and_non_variable_destinations() {
    for body in [
        "led<-sensor<-value;",
        "sensor -> value -> value;",
        "value := (sensor -> value);",
        "led <- (sensor -> value);",
        "(led <- value);",
        "sensor -> 1;",
        "sensor -> (value+1);",
        "#0x100 as u8 <- value;",
        "sensor -> #0x100 as u8;",
        "value<led<-sensor;",
        "led < /* split */ -value;",
        "led < -value;",
        "sensor -> led;",
        "{ var led: u8 := 0; led <- value; }",
    ] {
        assert!(!errors(body).is_empty(), "{body}");
    }
}
#[test]
fn port_operator_diagnostics_point_at_the_bad_operand() {
    for (body, code, operand) in [
        ("value <- 1;", "SE-134", "value"),
        ("sensor -> led;", "SE-135", "led"),
    ] {
        let ds = errors(body);
        let d = ds
            .iter()
            .find(|d| d.code.as_deref() == Some(code))
            .expect("specific diagnostic");
        let takt_lang::diagnostics::Location::Source(_, a, b) = d.loc else {
            panic!("{d:?}")
        };
        let source = format!(
            "in sensor: u8; out led: u8; var value: u8 := 0; start S {{ always {{ {body} }} }}"
        );
        assert_eq!(&source[a as usize..b as usize], operand);
    }
}
#[test]
fn port_operators_keep_single_writer_policy() {
    let source = "out led: u8; model A { start S { always { led <- 1; } } } model B { start S { always { led := 2; } } } start Main = A | B;";
    let ds = takt_lang::collect_compile_diagnostics("writers.takt", source, &[], false);
    assert!(
        ds.iter()
            .any(|d| d.code.as_deref() == Some("SE-133") && d.level == Level::Error),
        "{ds:?}"
    );
    let mut options = takt_lang::GenerateOptions::default();
    options.allow_multiple_writers = true;
    let ds = takt_lang::pipeline::collect_compile_diagnostics_with_options(
        "writers.takt",
        source,
        &[],
        &options,
    );
    assert!(
        ds.iter()
            .any(|d| d.code.as_deref() == Some("SE-133") && d.level == Level::Warning),
        "{ds:?}"
    );
}
#[test]
fn port_operators_generate_the_same_code_for_every_target() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let old = "in sensor: u8; out led: u8; var value: u8 := 0; start S { always { value := sensor; led := value + 1; } }";
    let new = old
        .replace("value := sensor", "sensor -> value")
        .replace("led := value + 1", "led <- value + 1");
    let options = Default::default();
    for target in [Target::C, Target::St, Target::Rust, Target::Sv] {
        let old =
            compile_texts(target, &CompileInput::new("ports.takt", old, &[], &options)).unwrap();
        let new = compile_texts(
            target,
            &CompileInput::new("ports.takt", &new, &[], &options),
        )
        .unwrap();
        assert_eq!(old.files.len(), new.files.len());
        for (old, new) in old.files.iter().zip(&new.files) {
            assert_eq!(old.name, new.name);
            assert_eq!(old.text, new.text, "{target:?}");
        }
    }
}

#[test]
fn port_operators_accept_all_literal_forms_without_spaces() {
    for body in [
        "led<-0;",
        "led<-1;",
        "led<-0x10;",
        "led<- 1;",
        "led<-/*gap*/1;",
    ] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
    for (ty, value) in [
        ("u64", "18446744073709551615"),
        ("i64", "-9223372036854775808"),
        ("float", "1.5"),
        ("float", "1e-3"),
        ("duration", "1ms"),
    ] {
        let source = format!("out led:{ty};start S{{always{{led<-{value};}}}}");
        let ds = takt_lang::collect_compile_diagnostics("literal.takt", &source, &[], false);
        assert!(
            !ds.iter().any(|d| d.level == Level::Error),
            "{source}: {ds:?}"
        );
    }
}
#[test]
fn port_operators_keep_specialization_of_unwritten_parameters() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let source = "model Timer { parameter dwell: duration := 3ms; in sensor: u8; var value: u8 := 0; start Wait { always { sensor -> value; } ref Done: after dwell; } state Done {} } start Main = Timer(dwell := 3ms);";
    let mut options = takt_lang::GenerateOptions::default();
    options.specialize = true;
    for target in [Target::C, Target::St, Target::Rust, Target::Sv] {
        compile_texts(
            target,
            &CompileInput::new("timer.takt", source, &[], &options),
        )
        .unwrap();
    }
    let changed = source.replace("var value: u8 := 0;", "parameter value: u8 := 0;");
    compile_texts(
        Target::C,
        &CompileInput::new("timer.takt", &changed, &[], &options),
    )
    .unwrap();
}
#[test]
fn port_operators_preserve_signed_minimum_comparisons() {
    for expression in ["x<-9223372036854775808", "x<-1.5", "x<-1e-3"] {
        let ty = if expression.contains('.') || expression.contains('e') {
            "float"
        } else {
            "i64"
        };
        let source = format!(
            "var x: {ty} := 0; var value: bit := false; start S {{ always {{ value := {expression}; }} }}"
        );
        let ds = takt_lang::collect_compile_diagnostics("comparison.takt", &source, &[], false);
        assert!(
            !ds.iter().any(|d| d.level == Level::Error),
            "{expression}: {ds:?}"
        );
    }
}

#[test]
fn port_operators_keep_invalid_negative_duration_diagnostic() {
    let source = "var x:u64:=0;var y:bit:=0;start S{always{y:=x<-1ms;}}";
    for source in [source.to_string(), source.replace("<-", "< -")] {
        let ds = takt_lang::collect_compile_diagnostics("duration.takt", &source, &[], false);
        assert!(
            ds.iter().any(|d| d.code.as_deref() == Some("LE-011")),
            "{ds:?}"
        );
    }
}

#[test]
fn port_operators_preserve_transition_and_named_condition_comparisons() {
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    let options = Default::default();
    for rhs in ["1", "9223372036854775808", "1+2", "1 - 2"] {
        let source = format!(
            "var x:i64:=0; cond Negative = x<-{rhs}; invariant Safe = x<-{rhs}; start S {{ : [Guard] x<-{rhs}; ref Done: x<-{rhs}; }} state Done;"
        );
        let old = source.replace("<-", "< -");
        for target in [Target::C, Target::St, Target::Rust, Target::Sv] {
            let old = compile_texts(
                target,
                &CompileInput::new("conditions.takt", &old, &[], &options),
            )
            .unwrap();
            let new = compile_texts(
                target,
                &CompileInput::new("conditions.takt", &source, &[], &options),
            )
            .unwrap();
            assert_eq!(old.files, new.files, "{rhs} {target:?}");
        }
    }
}

#[test]
fn port_operators_keep_legacy_for_header_comparisons() {
    for header in [
        "for ; value < 1; value<-sensor { value := value + 1; }",
        "for ; value < 1; value<-1 { value := value + 1; }",
        "for ; value < 1; value<- 1 { value := value + 1; }",
        "for value := value<-1; value < 1; value := value + 1 { led <- value; }",
        "for var i: u8 := 0; i < 1; i := i + 1 { if sensor { sensor -> value; led <- value; } }",
    ] {
        assert!(errors(header).is_empty(), "{header}: {:?}", errors(header));
    }
    use takt_lang::compile::{CompileInput, Target, compile_texts};
    for target in [Target::C, Target::St, Target::Rust, Target::Sv] {
        let source = "var x: i64 := 0; var y: i64 := 1; start S { always { for ; x < 1; x<-y { x := x + 1; } } }";
        let spaced = source.replace("<-", "< -");
        let options = takt_lang::generator::GenerateOptions::default();
        let old = compile_texts(
            target,
            &CompileInput::new("for.takt", &spaced, &[], &options),
        );
        let new = compile_texts(
            target,
            &CompileInput::new("for.takt", source, &[], &options),
        );
        match (old, new) {
            (Ok(old), Ok(new)) => assert_eq!(new.files, old.files, "{target:?}"),
            (Err(old), Err(new)) => {
                // A comparison step is an existing, explicit synthesis boundary.
                assert!(matches!(target, Target::Sv));
                assert_eq!(old.code.as_deref(), Some("SV-002"));
                assert_eq!(new.code, old.code);
                assert_eq!(new.message, old.message);
            }
            (old, new) => panic!("{target:?}: {old:?} != {new:?}"),
        }
    }
}
