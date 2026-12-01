use super::*;

fn roles(source: &str, name: &str) -> Vec<(String, u32)> {
    let mut line = 0;
    let mut col = 0;
    semantic_tokens(source).data.iter().filter_map(|t| {
        line += t.delta_line as usize;
        col = if t.delta_line == 0 { col + t.delta_start as usize } else { t.delta_start as usize };
        let text: String = source.lines().nth(line).unwrap().encode_utf16().skip(col).take(t.length as usize).map(|c| char::from_u32(c as u32).unwrap()).collect();
        (text == name).then(|| (SEMANTIC_TOKEN_TYPES[t.token_type as usize].as_str().to_owned(), t.token_modifiers_bitset))
    }).collect()
}

#[test]
fn contract_ports_parameters_readonly() {
    let src = include_str!("../../../../docs/measurements/takt-769/roles.takt");
    assert!(crate::parse(src, 0).is_ok());
    for (name, kind, bits) in [("step", "parameter", 0), ("value", "parameter", 0), ("LIMIT", "variable", 2), ("sensor", "variable", 12), ("valve", "variable", 20), ("bus", "variable", 36)] {
        let found = roles(src, name);
        assert!(found.len() >= 2, "{name}: {found:?}");
        assert_eq!(found[0], (kind.into(), bits | 1), "declaration {name}");
        for role in &found[1..] { assert_eq!(*role, (kind.into(), bits), "use {name}"); }
    }
}

#[test]
fn contract_scoped_symbols_and_types() {
    let src = "struct Pair { field: u8 } type Alias = u8; enum Mode { Idle } fn same(x: u8) -> u8 { return x; } model M { var same: u8 := 0; var pair: Pair; start S { always { same := 1; } } } start Main = M;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(roles(src, "same"), vec![("function".into(), 1), ("variable".into(), 1), ("variable".into(), 0)]);
    assert_eq!(roles(src, "Pair"), vec![("type".into(), 1), ("type".into(), 0)]);
    assert_eq!(roles(src, "Alias"), vec![("type".into(), 1)]);
    assert_eq!(roles(src, "Mode"), vec![("type".into(), 1)]);
    assert_eq!(roles(src, "Idle"), vec![("enumMember".into(), 1)]);
}

#[test]
fn contract_import_is_position_based_and_incomplete_is_neutral() {
    let src = "import { helper as remote, T } from \"lib.takt\"; var value: T; start S { always { remote(value); } }";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(roles(src, "remote"), vec![("variable".into(), 1), ("variable".into(), 0)]);
    assert_eq!(roles(src, "T"), vec![("variable".into(), 1), ("type".into(), 0)]);
    let broken = "model M { var bit: u8 := 1; fn foo(";
    assert!(crate::parse(broken, 0).is_err());
    assert_eq!(roles(broken, "bit"), vec![("variable".into(), 0)]);
    assert_eq!(roles(broken, "u8"), vec![("variable".into(), 0)]);
}

#[test]
fn contract_struct_declaration() {
    assert_eq!(roles("struct Pair { field: u8 } start S;", "Pair"), vec![("type".into(), 1)]);
}

#[test]
fn contract_incomplete_builtin_name_is_not_a_type_guess() {
    assert_eq!(roles("model M { var bit: u8 := 1; fn foo(", "bit"), vec![("variable".into(), 0)]);
}

#[test]
fn contract_port_direction_and_const_use() {
    let src = include_str!("../../../../docs/measurements/takt-769/roles.takt");
    assert_eq!(roles(src, "sensor"), vec![("variable".into(), 13), ("variable".into(), 12)]);
    assert_eq!(roles(src, "LIMIT"), vec![("variable".into(), 3), ("variable".into(), 2)]);
}
