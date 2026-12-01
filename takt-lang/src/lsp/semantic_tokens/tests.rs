use super::*;

fn roles(source: &str, name: &str) -> Vec<(String, u32)> {
    let mut line = 0;
    let mut col = 0;
    semantic_tokens(source)
        .data
        .iter()
        .filter_map(|t| {
            line += t.delta_line as usize;
            col = if t.delta_line == 0 {
                col + t.delta_start as usize
            } else {
                t.delta_start as usize
            };
            let text: String = source
                .lines()
                .nth(line)
                .unwrap()
                .encode_utf16()
                .skip(col)
                .take(t.length as usize)
                .map(|c| char::from_u32(c as u32).unwrap())
                .collect();
            (text == name).then(|| {
                (
                    SEMANTIC_TOKEN_TYPES[t.token_type as usize]
                        .as_str()
                        .to_owned(),
                    t.token_modifiers_bitset,
                )
            })
        })
        .collect()
}

#[test]
fn contract_ports_parameters_readonly() {
    let src = include_str!("../../../../docs/measurements/takt-769/roles.takt");
    assert!(crate::parse(src, 0).is_ok());
    for (name, kind, bits) in [
        ("step", "parameter", 0),
        ("value", "parameter", 0),
        ("LIMIT", "variable", 2),
        ("sensor", "variable", 12),
        ("valve", "variable", 20),
        ("bus", "variable", 36),
    ] {
        let found = roles(src, name);
        assert!(found.len() >= 2, "{name}: {found:?}");
        assert_eq!(found[0], (kind.into(), bits | 1), "declaration {name}");
        for role in &found[1..] {
            assert_eq!(*role, (kind.into(), bits), "use {name}");
        }
    }
}

#[test]
fn contract_scoped_symbols_and_types() {
    let src = "struct Pair { field: u8 } type Alias = u8; enum Mode { Idle } fn same(x: u8) -> u8 { return x; } model M { var same: u8 := 0; var pair: Pair; start S { always { same := 1; } } } start Main = M;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "same"),
        vec![
            ("function".into(), 1),
            ("variable".into(), 1),
            ("variable".into(), 0)
        ]
    );
    assert_eq!(
        roles(src, "Pair"),
        vec![("type".into(), 1), ("type".into(), 0)]
    );
    assert_eq!(roles(src, "Alias"), vec![("type".into(), 1)]);
    assert_eq!(roles(src, "Mode"), vec![("type".into(), 1)]);
    assert_eq!(roles(src, "Idle"), vec![("enumMember".into(), 1)]);
}

#[test]
fn contract_import_is_position_based_and_incomplete_is_neutral() {
    let src = "import { helper as remote, T } from \"lib.takt\"; var value: T; start S { always { remote(value); } }";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "remote"),
        vec![("variable".into(), 1), ("variable".into(), 0)]
    );
    assert_eq!(
        roles(src, "T"),
        vec![("variable".into(), 1), ("type".into(), 0)]
    );
    let broken = "model M { var bit: u8 := 1; fn foo(";
    assert!(crate::parse(broken, 0).is_err());
    assert_eq!(roles(broken, "bit"), vec![("variable".into(), 0)]);
    assert_eq!(roles(broken, "u8"), vec![("variable".into(), 0)]);
}

#[test]
fn contract_struct_declaration() {
    assert_eq!(
        roles("struct Pair { field: u8 } start S;", "Pair"),
        vec![("type".into(), 1)]
    );
}

#[test]
fn contract_incomplete_builtin_name_is_not_a_type_guess() {
    assert_eq!(
        roles("model M { var bit: u8 := 1; fn foo(", "bit"),
        vec![("variable".into(), 0)]
    );
}

#[test]
fn contract_port_direction_and_const_use() {
    let src = include_str!("../../../../docs/measurements/takt-769/roles.takt");
    assert_eq!(
        roles(src, "sensor"),
        vec![("variable".into(), 13), ("variable".into(), 12)]
    );
    assert_eq!(
        roles(src, "LIMIT"),
        vec![("variable".into(), 3), ("variable".into(), 2)]
    );
}

#[test]
fn contract_same_port_name_different_models() {
    let src = "model A { in data: u8; start S { always { debug(data); } } } model B { out data: u8; start S { always { data <- 1; } } } start Main = A | B;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "data"),
        vec![
            ("variable".into(), 13),
            ("variable".into(), 12),
            ("variable".into(), 21),
            ("variable".into(), 20)
        ]
    );
}

#[test]
fn contract_local_shadow_and_function_calls_keep_their_scopes() {
    let src = "fn apply(x: u8) -> u8 { { var x: u8 := 2; debug(x); } return x; } model A { fn same() -> u8 { return 1; } start S { always { debug(same()); } } } model B { var same: u8 := 0; start S { always { debug(same); } } } start Main = A | B;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "x"),
        vec![
            ("parameter".into(), 1),
            ("variable".into(), 1),
            ("variable".into(), 0),
            ("parameter".into(), 0)
        ]
    );
    assert_eq!(
        roles(src, "same"),
        vec![
            ("function".into(), 1),
            ("function".into(), 0),
            ("variable".into(), 1),
            ("variable".into(), 0)
        ]
    );
}

#[test]
fn contract_model_import_and_type_position() {
    let src = "import \"lib.takt\" as Imported; type Alias = u8; var Alias: u8 := 0; start Main = Imported;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "Imported"),
        vec![("class".into(), 1), ("class".into(), 0)]
    );
    assert_eq!(
        roles(src, "Alias"),
        vec![("type".into(), 1), ("variable".into(), 1)]
    );
}

#[test]
fn contract_asset_matches_published_legend() {
    let asset: serde_json::Value =
        serde_json::from_str(include_str!("../../../../editor/syntax-palettes.json")).unwrap();
    let types: Vec<_> = SEMANTIC_TOKEN_TYPES.iter().map(|t| t.as_str()).collect();
    let modifiers: Vec<_> = SEMANTIC_TOKEN_MODIFIERS
        .iter()
        .map(|m| m.as_str())
        .collect();
    assert_eq!(asset["tokenTypes"], serde_json::json!(types));
    assert_eq!(asset["tokenModifiers"], serde_json::json!(modifiers));
    let caps = serde_json::to_value(server_capabilities()).unwrap();
    assert_eq!(
        caps["semanticTokensProvider"]["legend"]["tokenTypes"],
        asset["tokenTypes"]
    );
    assert_eq!(
        caps["semanticTokensProvider"]["legend"]["tokenModifiers"],
        asset["tokenModifiers"]
    );
}

#[test]
fn contract_builtin_calls_use_registry_not_global_spelling() {
    let src = "var debug: u8 := 0; start S { always { debug(\"ok\"); missing(); } }";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(
        roles(src, "debug"),
        vec![("variable".into(), 1), ("function".into(), 0)]
    );
    assert_eq!(roles(src, "missing"), vec![("variable".into(), 0)]);
}

#[test]
fn contract_state_of_model_builtin_is_a_function() {
    let src = "model M { start Idle; } start Main { ref Done: S(M) = Idle; } state Done;";
    assert!(crate::parse(src, 0).is_ok());
    assert_eq!(roles(src, "S"), vec![("function".into(), 0)]);
}

#[test]
fn contract_standard_blocks_are_contextual_keywords() {
    let src = "model M { always {} enter {} exit {} start S { always {} enter {} exit {} custom {} } } start Main = M;";
    assert!(crate::parse(src, 0).is_ok());
    for name in ["always", "enter", "exit"] {
        assert_eq!(roles(src, name), vec![("keyword".into(), 0); 2], "{name}");
    }
    assert_eq!(roles(src, "custom"), vec![("variable".into(), 0)]);
    let sample = include_str!("../../../../docs/measurements/takt-771/roles.takt");
    assert_eq!(roles(sample, "always"), vec![("keyword".into(), 0)]);
}

#[test]
fn contract_standard_block_spelling_preserves_other_entities() {
    for name in ["always", "enter", "exit"] {
        let src = format!(
            "fn {name}({name}: u8) -> u8 {{ return {name}; }} model M {{ var {name}: u8 := 0; start S {{ always {{ {name} := 1; }} custom {{}} }} }} start Main = M;"
        );
        assert!(crate::parse(&src, 0).is_ok());
        let mut expected = vec![
            ("function".into(), 1),
            ("parameter".into(), 1),
            ("parameter".into(), 0),
            ("variable".into(), 1),
        ];
        if name == "always" {
            expected.push(("keyword".into(), 0));
        }
        expected.push(("variable".into(), 0));
        assert_eq!(roles(&src, name), expected, "{name}");
        assert_eq!(roles(&src, "custom"), vec![("variable".into(), 0)]);
    }
}

#[test]
fn contract_standard_blocks_do_not_guess_without_ast() {
    for src in [
        "model M { always {} fn broken(",
        "model M { enter",
        "model M { exit",
    ] {
        assert!(crate::parse(src, 0).is_err());
        for name in ["always", "enter", "exit"] {
            for role in roles(src, name) {
                assert_eq!(role, ("variable".into(), 0));
            }
        }
    }
}

#[test]
fn contract_standard_block_function_calls_are_not_keywords() {
    for name in ["always", "enter", "exit"] {
        let src = format!(
            "fn {name}() -> u8 {{ return 1; }} fn caller() -> u8 {{ return {name}(); }} start S;"
        );
        assert!(crate::parse(&src, 0).is_ok());
        assert_eq!(
            roles(&src, name),
            vec![("function".into(), 1), ("function".into(), 0)]
        );
    }
}

#[test]
fn contract_standard_block_body_error_uses_neutral_fallback() {
    let src = "start S { always { var enter: u8 := ; exit := 1; } custom {} }";
    assert!(crate::parse(src, 0).is_err());
    for name in ["always", "enter", "exit", "custom"] {
        assert_eq!(roles(src, name), vec![("variable".into(), 0)], "{name}");
    }
}
