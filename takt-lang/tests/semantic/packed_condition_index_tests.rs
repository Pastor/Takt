//! Именованный индекс упакованного массива сохраняет смысл разряда.
use takt_lang::semantic::{ConditionNode, tree::construct_model};

fn build(source: &str) -> Result<ConditionNode, takt_lang::diagnostics::Diagnostic> {
    let (ast, _) = takt_lang::parse(source, 0).unwrap();
    let model = construct_model(&ast, None, &[])?;
    Ok(model.borrow().conditions["Ready"].value.clone())
}

#[test]
fn named_packed_condition_index_is_lowered_for_ports_and_variables() {
    for declaration in ["in bits:[bool;2];", "var bits:[bool;2]:=0;"] {
        for index in ["FIRST", "(FIRST)", "LAST"] {
            let source = format!(
                "const FIRST:u8:=0; const LAST:u8:=1; {declaration} cond Ready=bits[{index}]; start Run {{ ref Run:Ready; }}"
            );
            assert!(
                matches!(build(&source).unwrap(), ConditionNode::BitAccess(..)),
                "{declaration} / {index}"
            );
        }
    }
}

#[test]
fn named_numeric_condition_index_keeps_array_access() {
    let source =
        "const FIRST:u8:=0; in bits:[u8;2]; cond Ready=bits[FIRST]; start Run { ref Run:Ready; }";
    assert!(matches!(
        build(source).unwrap(),
        ConditionNode::ArraySubscript(..)
    ));
}

#[test]
fn packed_condition_indices_respect_declared_bounds() {
    for index in ["2", "LIMIT", "(LIMIT)"] {
        let source = format!(
            "const LIMIT:u8:=2; in bits:[bool;2]; cond Ready=bits[{index}]; start Run {{ ref Run:Ready; }}"
        );
        assert_eq!(build(&source).unwrap_err().code.as_deref(), Some("SE-125"));
    }
}

#[test]
fn runtime_packed_index_is_not_mistaken_for_a_constant() {
    let source =
        "var index:u8:=0; in bits:[bool;2]; cond Ready=bits[index]; start Run { ref Run:Ready; }";
    assert!(matches!(
        build(source).unwrap(),
        ConditionNode::ArraySubscript(..)
    ));
}
