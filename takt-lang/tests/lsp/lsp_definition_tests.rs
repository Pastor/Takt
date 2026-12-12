//! `textDocument/definition`.
//!
//! Проверяется не "функция вернула Some", а **согласие двух методов**: `definition` и
//! `declaration` обязаны отвечать одинаково на один и тот же курсор. В Takt объявление
//! и определение - одно и то же, и разъехаться они могут только по недосмотру: разными
//! обработчиками в сервере либо разными библиотечными входами.

#[cfg(feature = "lsp")]
mod definition_matches_declaration {
    use lsp_types::Position;
    use takt_lang::lsp::{goto_declaration_at, server_capabilities};

    /// Модель с использованиями всех видов, на которых работает переход: переменная в
    /// условии ребра, имя состояния, имя модели.
    const SRC: &str = r#"model Helper {
    var speed: u8 := 0;
    start Idle {
        ref Done: speed > 10;
    }
    state Done;
}

start Root = Helper;
"#;

    /// Позиция курсора на первом вхождении подстроки.
    fn cursor_on(source: &str, needle: &str) -> Position {
        let offset = source
            .find(needle)
            .unwrap_or_else(|| panic!("в исходнике нет `{needle}`"));
        let head = &source[..offset];
        let line = head.matches('\n').count() as u32;
        let col = head.rsplit('\n').next().map_or(0, |l| l.chars().count()) as u32;
        Position::new(line, col)
    }

    /// Обе возможности объявлены клиенту.
    ///
    /// Без `definition_provider` F12 в VS Code не работает вовсе - это и была исходная
    /// боль фичи.
    #[test]
    fn both_providers_are_advertised() {
        let caps = server_capabilities();
        assert!(
            caps.declaration_provider.is_some(),
            "declaration_provider потерян"
        );
        assert!(
            caps.definition_provider.is_some(),
            "definition_provider не объявлен — F12 в VS Code не заработает"
        );
    }

    /// У обоих методов **один** обработчик в сервере.
    ///
    /// Тест текстовый, потому что бинарник тестами не покрыть, а разъезд возможен
    /// ровно одним способом - второй веткой `match`. Тест валится, если кто-то заведёт
    /// `GotoDefinition::METHOD` отдельно от `GotoDeclaration`.
    #[test]
    fn server_handles_both_methods_in_one_branch() {
        let src = std::fs::read_to_string("src/bin/takt_lsp.rs")
            .expect("не прочитать src/bin/takt_lsp.rs");
        let joint = src
            .lines()
            .filter(|l| l.contains("GotoDeclaration::METHOD"))
            .collect::<Vec<_>>();
        assert_eq!(
            joint.len(),
            1,
            "ожидалась ровно одна ветка с GotoDeclaration::METHOD, найдено: {joint:?}"
        );
        assert!(
            joint[0].contains("GotoDefinition::METHOD"),
            "GotoDefinition обязан обслуживаться ТОЙ ЖЕ веткой, что GotoDeclaration; \
             найдено: {}",
            joint[0].trim()
        );
        assert_eq!(
            src.matches("GotoDefinition::METHOD").count(),
            1,
            "второй обработчик GotoDefinition — это и есть разъезд, который \
             сторож обязан ловить"
        );
    }

    /// Переход по каждому виду ссылки разрешается - то есть общий вход,
    /// который обслуживает оба метода, действительно работает.
    #[test]
    fn shared_entry_resolves_every_reference_kind() {
        for needle in ["speed > 10", "Done: speed", "Helper;"] {
            let position = cursor_on(SRC, needle);
            let found = goto_declaration_at("model.takt", SRC, position, &[]);
            assert!(
                found.is_some(),
                "переход с позиции `{needle}` не разрешился"
            );
        }
    }

    /// Курсор за пределами текста перехода не даёт (и не роняет сервер).
    ///
    /// Позиция "на ключевом слове" для этого не годится: `model` лежит внутри диапазона
    /// узла самой модели, и переход туда штатно разрешается - таково поведение с, эта
    /// задача его не меняет.
    #[test]
    fn cursor_beyond_text_yields_nothing() {
        let position = Position::new(999, 0);
        assert!(goto_declaration_at("model.takt", SRC, position, &[]).is_none());
    }
}

#[cfg(feature = "lsp")]
mod navigation_regressions {
    use takt_lang::lsp::{goto_declaration_at, offset_to_position, offset_to_range};

    fn assert_target(source: &str, needle: &str, declaration: &str, name: &str) {
        let (ast, _) = takt_lang::parse(source, 0).expect("valid syntax");
        takt_lang::semantic::tree::construct_model(&ast, None, &[]).expect("valid semantics");
        let use_offset = source.find(needle).unwrap();
        let target_offset = source.find(declaration).unwrap() + declaration.find(name).unwrap();
        let found = goto_declaration_at(
            "model.takt",
            source,
            offset_to_position(source, use_offset),
            &[],
        )
        .unwrap_or_else(|| panic!("missing target for {needle}"));
        assert!(found.uri.is_empty());
        assert_eq!(
            found.range,
            offset_to_range(source, target_offset, target_offset + name.len()),
            "wrong target for {needle}"
        );
    }

    #[test]
    fn exact_type_and_block_targets() {
        let source = "struct Point { value: u8 }\nvar point: Point;\nin sensor: u8 at 0x10;\nout result: u8 at 0x11;\nfn read(arg: u8) -> u8 { return arg; }\nstart Idle { always { result := sensor; point.value := read(sensor); } }";
        assert_target(source, "Point;", "struct Point", "Point");
        assert_target(source, "sensor;", "in sensor", "sensor");
        assert_target(source, "result :=", "out result", "result");
        assert_target(source, "point.value", "var point", "point");
        assert_target(source, "arg;", "read(arg", "arg");
        assert_target(source, "value :=", "value: u8", "value");
    }

    #[test]
    fn local_shadowing_and_sibling_scopes() {
        let source = "var count: u8 := 0;\nmodel Other { var count: u8 := 1; start S; }\nstart Idle { always { var count: u8 := 2; count := 3; } }";
        assert_target(source, "count := 3", "var count: u8 := 2", "count");
    }

    #[test]
    fn imported_type_constant_and_path() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib.takt");
        let library = "struct Point { value: u8 }\nconst LIMIT: u8 := 5;\nstart Ready;";
        std::fs::write(&lib, library).unwrap();
        let path = root.path().join("main.takt");
        let source = "import \"lib.takt\";\nvar point: Point;\nvar count: u8 := 0;\nstart Idle { always { count := LIMIT; } }";
        for (needle, name) in [("Point;", "Point"), ("LIMIT;", "LIMIT")] {
            let found = goto_declaration_at(
                path.to_str().unwrap(),
                source,
                offset_to_position(source, source.find(needle).unwrap()),
                &[],
            )
            .expect(needle);
            assert_eq!(
                found.uri,
                format!("file://{}", lib.canonicalize().unwrap().display())
            );
            let start = library.find(name).unwrap();
            assert_eq!(
                found.range,
                offset_to_range(library, start, start + name.len())
            );
        }
        let found = goto_declaration_at(
            path.to_str().unwrap(),
            source,
            offset_to_position(source, source.find("lib.takt").unwrap()),
            &[],
        )
        .expect("import path");
        assert_eq!(
            found.uri,
            format!("file://{}", lib.canonicalize().unwrap().display())
        );
    }
}

#[cfg(feature = "lsp")]
mod navigation_import_controls {
    use std::collections::BTreeMap;
    use takt_lang::lsp::{
        definitions_with_overlays, goto_declaration_at, offset_to_position, offset_to_range,
    };

    #[test]
    fn whole_library_without_start_keeps_declaration_navigation() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib.takt");
        let library = "type Byte = u8;\nvar count: Byte := 0;\nfn advance(value: u8) -> u8 { return value + 1; }\ncond Allowed = true;\nmodel Cabin { start Idle; }";
        std::fs::write(&lib, library).unwrap();
        let path = root.path().join("main.takt");
        let source = "import \"lib.takt\" as Hardware;\nvar seen: Byte := 0;\nstart Lift = Cabin { always { seen := advance(count); } ref Lift: Allowed; }";
        for (needle, declaration) in [
            ("Byte :=", "Byte"),
            ("Cabin {", "Cabin"),
            ("advance(count)", "advance"),
            ("count);", "count"),
            ("Allowed;", "Allowed"),
        ] {
            let target = goto_declaration_at(
                path.to_str().unwrap(),
                source,
                offset_to_position(source, source.find(needle).unwrap()),
                &[],
            )
            .unwrap_or_else(|| panic!("нет перехода на {needle}"));
            assert!(target.uri.ends_with("/lib.takt"), "{needle}: {target:?}");
            let start = library.find(declaration).unwrap();
            assert_eq!(
                target.range,
                offset_to_range(library, start, start + declaration.len()),
                "{needle}"
            );
        }
    }

    #[test]
    fn transitive_library_navigates_to_models_and_executable_file_bindings() {
        let root = tempfile::tempdir().unwrap();
        let base = "model Cabin { start Idle; }";
        std::fs::write(root.path().join("base.takt"), base).unwrap();
        std::fs::write(root.path().join("boot.takt"), "start Running;").unwrap();
        std::fs::write(
            root.path().join("middle.takt"),
            "import \"base.takt\"; import \"boot.takt\" as Boot;",
        )
        .unwrap();
        let path = root.path().join("main.takt");
        let source = "import \"middle.takt\"; start Lift = Cabin | Boot;";
        for (name, file) in [("Cabin", "/base.takt"), ("Boot", "/boot.takt")] {
            let target = goto_declaration_at(
                path.to_str().unwrap(),
                source,
                offset_to_position(source, source.find(name).unwrap()),
                &[],
            )
            .unwrap_or_else(|| panic!("нет перехода на {name}"));
            assert!(target.uri.ends_with(file), "{name}: {target:?}");
        }
    }

    #[test]
    fn named_model_condition_alias_and_original_have_exact_targets() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib.takt");
        let library = "model Worker { start Ready; }\ncond Allowed = true;\nconst LIMIT: u8 := 5;\nstart Root = Worker;";
        std::fs::write(&lib, library).unwrap();
        let path = root.path().join("main.takt");
        let source = "import { Worker as Engine, Allowed, LIMIT as CAP } from \"lib.takt\";\nvar count: u8 := 0;\nstart Idle = Engine { always { count := CAP; } ref Idle: Allowed; }";
        for (needle, name) in [
            ("Worker as", "Worker"),
            ("Engine {", "Worker"),
            ("CAP;", "LIMIT"),
            ("Allowed;", "Allowed"),
        ] {
            let target = goto_declaration_at(
                path.to_str().unwrap(),
                source,
                offset_to_position(source, source.find(needle).unwrap()),
                &[],
            )
            .expect(needle);
            assert!(target.uri.ends_with("/lib.takt"));
            let start = library.find(name).unwrap();
            assert_eq!(
                target.range,
                offset_to_range(library, start, start + name.len()),
                "{needle}"
            );
        }
    }

    #[test]
    fn namespace_nested_import_and_unsaved_import_overlay() {
        let root = tempfile::tempdir().unwrap();
        let lib = root.path().join("lib.takt");
        let library = "type Same = u8;\nvar Same: u8 := 2;\nstart Ready;";
        std::fs::write(&lib, library).unwrap();
        let path = root.path().join("main.takt");
        let source = "model Inner { import \"lib.takt\"; var x: Same := 0; start S { always { x := Same; } } }\nstart Root = Inner;";
        let overlay = "// unsaved library\n\ntype Same = u8;\nvar Same: u8 := 2;\nstart Ready;";
        let overlays = BTreeMap::from([(lib.to_string_lossy().into_owned(), overlay.to_string())]);
        let results = definitions_with_overlays(path.to_str().unwrap(), source, &[], &overlays);
        for (needle, declaration) in [("Same :=", "type Same"), ("Same;", "var Same")] {
            let offset = source.find(needle).unwrap();
            let pos = offset_to_position(source, offset);
            let (_, target) = results
                .iter()
                .find(|(range, _)| range.start == pos)
                .expect(needle);
            let start = overlay.find(declaration).unwrap() + declaration.find("Same").unwrap();
            assert_eq!(
                target.range,
                offset_to_range(overlay, start, start + 4),
                "{needle}"
            );
        }
        let outside =
            "model Inner { import \"lib.takt\"; start S; }\nstart Root { always { Same := 1; } }";
        assert!(
            goto_declaration_at(
                path.to_str().unwrap(),
                outside,
                offset_to_position(outside, outside.find("Same :=").unwrap()),
                &[]
            )
            .is_none()
        );
    }

    #[test]
    fn unknown_names_and_trivia_do_not_target_enclosing_declarations() {
        let source = "var count: u8 := 0;\nstart Idle { always { unknown := 1; /* count */ } }";
        for needle in ["unknown", "always", "/* count", " := 0"] {
            assert!(
                goto_declaration_at(
                    "main.takt",
                    source,
                    offset_to_position(source, source.find(needle).unwrap()),
                    &[]
                )
                .is_none(),
                "{needle}"
            );
        }
    }
}

#[cfg(feature = "lsp")]
#[test]
fn navigation_follows_transitive_relative_imports_without_name_guessing() {
    use takt_lang::lsp::{goto_declaration_at, offset_to_position, offset_to_range};
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join("nested")).unwrap();
    let library = "const LIMIT: u8 := 5;\nstart Ready;";
    let leaf = root.path().join("nested/constants.takt");
    std::fs::write(&leaf, library).unwrap();
    std::fs::write(
        root.path().join("bridge.takt"),
        "import \"nested/constants.takt\";\nstart Root = Constants;",
    )
    .unwrap();
    let source =
        "import \"bridge.takt\";\nvar count: u8 := 0;\nstart Root { always { count := LIMIT; } }";
    let path = root.path().join("main.takt");
    let target = goto_declaration_at(
        path.to_str().unwrap(),
        source,
        offset_to_position(source, source.find("LIMIT;").unwrap()),
        &[],
    )
    .expect("transitive declaration");
    assert!(target.uri.ends_with("/nested/constants.takt"));
    assert_eq!(target.range, offset_to_range(library, 6, 11));
}

#[cfg(feature = "lsp")]
#[test]
fn navigation_selective_function_and_inferred_struct_variable() {
    use takt_lang::lsp::{goto_declaration_at, offset_to_position, offset_to_range};
    let root = tempfile::tempdir().unwrap();
    let library = "fn twice(a: u8) -> u8 { return a * 2; }\nstart Ready;";
    std::fs::write(root.path().join("lib.takt"), library).unwrap();
    let source = "import { twice } from \"lib.takt\";\nvar count: u8 := 0;\nstart Idle { always { count := twice(2); } }";
    let path = root.path().join("main.takt");
    let target = goto_declaration_at(
        path.to_str().unwrap(),
        source,
        offset_to_position(source, source.find("twice(2)").unwrap()),
        &[],
    )
    .expect("selective function");
    assert!(target.uri.ends_with("/lib.takt"));
    assert_eq!(target.range, offset_to_range(library, 3, 8));
    let source =
        "struct Point { x: u8 }\nvar p: Point;\nstart S { always { var q := p; q.x := 1; } }";
    let target = goto_declaration_at(
        "main.takt",
        source,
        offset_to_position(source, source.find("x :=").unwrap()),
        &[],
    )
    .expect("inferred field");
    let start = source.find("x:").unwrap();
    assert_eq!(target.range, offset_to_range(source, start, start + 1));
}
