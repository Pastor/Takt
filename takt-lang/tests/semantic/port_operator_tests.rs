//! TAKT-724: явные операции портов и обратная совместимость.
use takt_lang::diagnostics::{Diagnostic, Level};
fn errors(body: &str) -> Vec<Diagnostic> {
    let source = format!("in sensor: u8; out led: u8; var value: u8 := 0; start S {{ always {{ {body} }} }}");
    takt_lang::collect_compile_diagnostics("ports.takt", &source, &[], false)
        .into_iter().filter(|d| d.level == Level::Error).collect()
}
#[test]
fn port_operators_accept_input_and_output() {
    for body in ["sensor -> value; led <- value;", "sensor->value;led<-value+1;", "led <- sensor > 0 ? sensor : 0;"] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
}
#[test]
fn port_operators_preserve_old_assignment_and_comparison() {
    for body in ["value := sensor; led := value;", "if value<-1 { value := 0; }", "if value<-1+2 { value := 0; }", "if value < -1 { value := 0; }"] {
        assert!(errors(body).is_empty(), "{body}: {:?}", errors(body));
    }
}
#[test]
fn port_operators_reject_non_ports_and_wrong_directions() {
    for body in ["value <- 1;", "value -> value;", "sensor <- value;", "led -> value;", "sensor -> led;"] {
        assert!(!errors(body).is_empty(), "{body}");
    }
}
