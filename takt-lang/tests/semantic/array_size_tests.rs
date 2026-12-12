//! Именованные размеры разрешаются в области модели без усечения и догадок.
use takt_lang::semantic::{tree::construct_model, type_node::TypeNode};

fn build(
    source: &str,
) -> Result<
    std::rc::Rc<std::cell::RefCell<takt_lang::semantic::ModelNode>>,
    takt_lang::diagnostics::Diagnostic,
> {
    let (ast, _) = takt_lang::parse(source, 0).expect("syntax");
    construct_model(&ast, None, &[])
}

#[test]
fn constant_size_supports_forward_chain_alias_nested_model_and_struct_field() {
    let model=build("const COUNT:u16 := BASE + 1; const BASE:u8 := 1; type Samples=[u8;COUNT]; struct Row { cells: [u16;COUNT] } var data:Samples; model Worker { var flags:[bool;COUNT]; start Run { always { flags[0] := true; } } } start Main=Worker;").unwrap();
    assert_eq!(
        model.borrow().variables["data"].ty(),
        &TypeNode::Array(
            2,
            Box::new(TypeNode::Integer {
                bits: 8,
                signed: false
            })
        )
    );
    assert_eq!(
        model.borrow().structs["Row"].fields[0].1,
        TypeNode::Array(
            2,
            Box::new(TypeNode::Integer {
                bits: 16,
                signed: false
            })
        )
    );
}

#[test]
fn invalid_dimensions_are_diagnostics_without_wrapping() {
    for (prefix, count, code) in [
        ("", "MISSING", "SE-083"),
        ("var count:u8:=2;", "count", "SE-083"),
        ("const COUNT:bool:=true;", "COUNT", "SE-083"),
        ("const COUNT:i32:=0 - 1;", "COUNT", "SE-137"),
        ("const COUNT:u32:=65536;", "COUNT", "SE-038"),
        ("", "65536", "SE-038"),
        ("const A:u8:=B; const B:u8:=A;", "A", "SE-085"),
    ] {
        let error = build(&format!(
            "{prefix} var data:[u8;{count}]; start Run {{ always {{ }} }}"
        ))
        .unwrap_err();
        assert_eq!(error.code.as_deref(), Some(code), "{count}: {error:?}");
    }
}

#[test]
fn formatter_keeps_named_dimension() {
    let source = "const COUNT:u8:=2; var data:[u8;COUNT]; start Run { always {} }";
    let output = takt_lang::format::format_source(source).expect("format");
    assert!(output.contains("[u8; COUNT]"), "{output}");
}

#[test]
fn const_dimension_uses_declared_width_and_constant_function() {
    let error =
        build("const COUNT:u8:=255 + 1; var data:[u8;COUNT]; start Run { always {} }").unwrap_err();
    assert_eq!(error.code.as_deref(), Some("SE-137"), "{error:?}");
    build("const COUNT:u8:=size_value(); fn size_value()->u8 { return 2; } fn sum(data:[u8;COUNT])->u8 { return data[0] + data[1]; } var values:[u8;COUNT]:={1,2}; out result:u8; start Run { always { result:=sum(values); } }").unwrap();
}

#[test]
fn dimension_cycle_through_cast_type_is_bounded() {
    let error =
        build("const COUNT := {1,2} as [u8;COUNT]; var data:[u8;COUNT]; start Run;").unwrap_err();
    assert!(
        matches!(error.code.as_deref(), Some("SE-083" | "SE-085")),
        "{error:?}"
    );
    build("const COUNT:u8:=2; var data:[u8;COUNT]; start Run;").unwrap();
}

#[test]
fn repeated_dimensions_recover_after_failed_resolution() {
    for _ in 0..64 {
        let error = build("const COUNT := {1,2} as [u8;COUNT]; var data:[u8;COUNT]; start Run;")
            .unwrap_err();
        assert!(matches!(error.code.as_deref(), Some("SE-083" | "SE-085")));
        let model =
            build("const COUNT:u8:=2; var first:[u8;COUNT]; var second:[u8;COUNT]; start Run;")
                .expect("a previous failure must not poison the next resolution");
        for name in ["first", "second"] {
            assert!(matches!(
                model.borrow().variables[name].ty(),
                TypeNode::Array(2, _)
            ));
        }
    }
}

#[test]
fn imported_constant_and_alias_dimensions_keep_the_library_scope() {
    let files = std::collections::BTreeMap::from([
        ("sizes.takt".to_owned(), "const COUNT:u8:=2; type Samples=[u8;COUNT];".to_owned()),
        ("devices.takt".to_owned(), "import \"sizes.takt\"; model Reader { var local:Samples; var flags:[bool;COUNT]; start Run; }".to_owned()),
    ]);
    let _project = takt_lang::semantic::import::memory::install(files);
    for (imports, count) in [
        ("import \"sizes.takt\";", "COUNT"),
        ("import \"devices.takt\";", "COUNT"),
        ("import { COUNT, Samples } from \"sizes.takt\";", "COUNT"),
        (
            "import { COUNT as SIZE, Samples } from \"sizes.takt\";",
            "SIZE",
        ),
    ] {
        let source = format!(
            "type Local=[u8;{count}]; {imports} var first:Samples; var second:[u8;{count}]; var third:Local; start Run;"
        );
        let (ast, _) = takt_lang::parse(&source, 0).unwrap();
        let root = construct_model(&ast, None, &[".".to_owned()]).expect("imported sizes");
        for name in ["first", "second", "third"] {
            assert!(matches!(
                root.borrow().variables[name].ty(),
                TypeNode::Array(2, _)
            ));
        }
    }
}
