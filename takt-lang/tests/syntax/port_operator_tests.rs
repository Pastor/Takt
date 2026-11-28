//! TAKT-724: parsing, ranges, formatting and existing value grammar.
use takt_lang::{format::format_source, parse};
#[test]
fn port_operators_format_without_changing_the_authors_operator() {
    let source =
        "in sensor:u8;out led:u8;var value:u8:=0;start S{always{sensor->value;led<-value+1;}}";
    let formatted = format_source(source).unwrap();
    assert!(formatted.contains("sensor -> value;"), "{formatted}");
    assert!(formatted.contains("led <- value + 1;"), "{formatted}");
    assert_eq!(format_source(&formatted).unwrap(), formatted);
}
#[test]
fn port_operators_value_comparisons_keep_the_same_ast() {
    fn ast(source: &str) -> String {
        let (model, _) = parse(source, 0).unwrap();
        let text = format!("{model:?}");
        let mut result = String::new();
        let mut rest = text.as_str();
        while let Some(a) = rest.find("Source(") {
            result.push_str(&rest[..a]);
            let b = rest[a..].find(')').unwrap() + a;
            rest = &rest[b + 1..];
        }
        result.push_str(rest);
        result
    }
    for expr in [
        "x<-1",
        "x<--1",
        "x<- -1",
        "x<-f()+2",
        "x<-f()*g()",
        "x<-~y",
        "x<-!y",
        "x<-a.2",
        "x<-y as u8",
        "x<-y|z",
        "x<-y?1:0",
        "x<- /* c */ y",
    ] {
        let source = format!("var value: u8 := 0; start S {{ always {{ value := {expr}; }} }}");
        let spaced = source.replace("<-", "< - ");
        assert!(parse(&spaced, 0).is_ok(), "{expr}");
        let formatted = format_source(&source).unwrap();
        assert_eq!(ast(&source), ast(&formatted), "{expr}: {formatted}");
    }
}
#[test]
fn port_operators_keep_function_and_ltl_arrows() {
    for source in [
        "fn f(x: u8) -> u8 { return x; } start S;",
        "start S { : [LTL] G true -> F false; }",
    ] {
        assert!(parse(source, 0).is_ok(), "{source}: {:?}", parse(source, 0));
    }
}
#[test]
fn port_operators_do_not_accept_separated_write_arrow() {
    for source in [
        "start S { always { led < -value; } }",
        "start S { always { led < /* c */ -value; } }",
    ] {
        let ds = parse(source, 0).unwrap_err();
        assert!(
            ds.iter().any(|d| d.code.as_deref() == Some("SY-007")),
            "{ds:?}"
        );
    }
}

#[test]
fn port_operators_formatter_preserves_comments_around_arrows() {
    let source = "in sensor:u8;out led:u8;var value:u8:=0;start S{always{led/*before-write*/<-/*after-write*/value;sensor/*before-read*/->/*after-read*/value;led//line-before\n<-value;}}";
    let formatted = format_source(source).unwrap();
    for comment in [
        "before-write",
        "after-write",
        "before-read",
        "after-read",
        "line-before",
    ] {
        assert!(formatted.contains(comment), "{comment}: {formatted}");
    }
    assert_eq!(format_source(&formatted).unwrap(), formatted);
    assert!(parse(&formatted, 0).is_ok());
}

#[test]
fn port_operators_are_commands_outside_for_headers() {
    for body in [
        "for sensor -> value; value < 1; value := value + 1 {}",
        "for value := 0; value < 1; sensor -> value {}",
        "for led <- value; value < 1; value := value + 1 {}",
        "for led<-1; value < 1; value := value + 1 {}",
    ] {
        let source =
            format!("in sensor:u8; out led:u8; var value:u8:=0; start S {{ always {{ {body} }} }}");
        assert!(parse(&source, 0).is_err(), "{body}");
    }
}
