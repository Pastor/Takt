//! Три формы проекта: каталог с манифестом, архив и одна модель.

use std::path::{Path, PathBuf};

use takt_project::{Error, Export, FORMAT, Form, Kind, Limits, load, pack, unpack};

fn data(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/data")
        .join(name)
}

/// Каталог с манифестом: состав называет манифест, выбор автора - его поля.
#[test]
fn a_directory_with_a_manifest_is_read_as_the_manifest_says() {
    let project = load(&data("directory")).expect("каталог");
    assert_eq!(project.form, Form::Directory);
    let names: Vec<&str> = project.files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "heater.takt",
            "heater.takt-ui",
            "heater_warm.json",
            "lib.takt",
            "notes.md"
        ],
        "файл рядом, которого манифест не называет, в проект не входит"
    );
    assert_eq!(project.manifest.main_file.as_deref(), Some("heater.takt"));
    assert_eq!(
        project.manifest.main_scenario.as_deref(),
        Some("heater_warm.json")
    );
    assert_eq!(project.manifest.build_target, "rust");
    assert_eq!(project.manifest.build_args, "--fsm=table");
    assert_eq!(
        project.file("heater.takt-ui").map(|f| f.kind.as_str()),
        Some("layout")
    );
    assert_eq!(
        project.layout_of("heater.takt").map(|f| f.name.as_str()),
        Some("heater.takt-ui")
    );
    assert!(
        project.layout_of("lib.takt").is_none(),
        "у библиотеки раскладки нет"
    );
    assert_eq!(project.scenarios_of("heater.takt"), ["heater_warm.json"]);
    // Состав для компилятора - модели проекта: импорт разрешается по нему.
    assert_eq!(
        project.models().keys().collect::<Vec<_>>(),
        ["heater.takt", "lib.takt"]
    );
}

/// Архив - та же форма обмена, что у сервиса: круговой рейс через диск.
#[test]
fn an_archive_is_read_back_as_the_same_project() {
    let project = load(&data("directory")).expect("каталог");
    assert_eq!(project.manifest.format, 5, "фикстура старого формата");
    let bytes = pack(&Export {
        actions: None,
        action_files: Vec::new(),
        resources: Vec::new(),
        manifest: project.manifest.clone(),
        sources: project.files.clone(),
        generated: vec![("heater.h".into(), "// вывод цели".into())],
        refusal: None,
    })
    .expect("архив");
    let dir = tempfile::tempdir().expect("каталог");
    let path = dir.path().join("heater.zip");
    std::fs::write(&path, &bytes).expect("запись");
    let back = load(&path).expect("архив");
    assert_eq!(back.form, Form::Archive);
    assert_eq!(back.manifest.format, FORMAT, "формат архива обновлён");
    let mut expected_manifest = project.manifest.clone();
    expected_manifest.format = FORMAT;
    assert_eq!(back.manifest, expected_manifest);
    assert_eq!(back.files, project.files, "вывод цели в состав не попал");
    assert_eq!(back.root, dir.path());
    // Сервис судит архив своими пределами, командная строка - без них.
    let tight = Limits {
        file_bytes: 1024,
        files: 2,
        project_bytes: 1 << 20,
    };
    assert!(matches!(unpack(&bytes, tight), Err(Error::Limit(_))));
}

/// Одна модель: соседи по соглашению имён, сценарии - по правилу принадлежности.
#[test]
fn a_single_model_takes_its_neighbours_by_names() {
    let project = load(&data("model/elevator_mini.takt")).expect("модель");
    assert_eq!(project.form, Form::Model);
    let names: Vec<&str> = project.files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "elevator_mini.md",
            "elevator_mini.takt",
            "elevator_mini.takt-ui",
            "elevator_mini_floor2.json"
        ]
    );
    assert_eq!(project.manifest.name, "elevator_mini");
    assert_eq!(
        project.manifest.main_file.as_deref(),
        Some("elevator_mini.takt")
    );
    assert_eq!(
        project.manifest.main_scenario.as_deref(),
        Some("elevator_mini_floor2.json"),
        "единственный подходящий сценарий - активный"
    );
    assert!(
        project.manifest.build_target.is_empty(),
        "цель задаёт команда"
    );

    // `elevator` соседнего `elevator_mini_floor2.json` не забирает: основа длиннее
    // у `elevator_mini`.
    let other = load(&data("model/elevator.takt")).expect("модель");
    let names: Vec<&str> = other.files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["elevator.takt", "elevator_rush.json"]);
    assert_eq!(
        other.of_kind(Kind::Layout).count(),
        0,
        "раскладки у этой модели нет"
    );
}

/// Отказы названы: каталог без манифеста, манифест с отсутствующим файлом, чужой
/// путь.
#[test]
fn refusals_name_the_reason() {
    let error = load(&data("model")).expect_err("каталог без манифеста");
    assert!(error.message().contains("takt-project.json"), "{error}");

    let dir = tempfile::tempdir().expect("каталог");
    std::fs::write(
        dir.path().join("takt-project.json"),
        r#"{"format": 5, "name": "x", "files": [{"name": "gone.takt", "kind": "takt"}]}"#,
    )
    .expect("запись");
    let error = load(dir.path()).expect_err("файла нет");
    assert!(error.message().contains("gone.takt"), "{error}");

    std::fs::write(
        dir.path().join("takt-project.json"),
        r#"{"format": 99, "name": "x"}"#,
    )
    .expect("запись");
    let error = load(dir.path()).expect_err("формат новее");
    assert!(error.message().contains("99"), "{error}");

    let error = load(&data("model/notes.txt")).expect_err("чужой род");
    assert!(matches!(error, Error::Invalid(_)), "{error}");
}

/// Выгрузка файлов - архив как есть: имена и байты те же, повтор имени - отказ,
/// та же выгрузка - тот же архив.
#[test]
fn plain_files_pack_into_a_deterministic_archive() {
    let files = vec![
        ("plant.draft.svg".to_string(), b"<svg/>".to_vec()),
        (
            "plant.run.png".to_string(),
            vec![0x89, b'P', b'N', b'G', 0, 1, 2],
        ),
    ];
    let bytes = takt_project::pack_files(&files).expect("архив");
    assert_eq!(
        bytes,
        takt_project::pack_files(&files).expect("архив"),
        "детерминизм"
    );
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).expect("zip читается");
    assert_eq!(zip.len(), 2);
    for (name, body) in &files {
        let mut read = Vec::new();
        std::io::Read::read_to_end(&mut zip.by_name(name).expect("файл"), &mut read)
            .expect("байты");
        assert_eq!(&read, body, "{name}");
    }
    let twice = [files[0].clone(), files[0].clone()];
    assert!(
        takt_project::pack_files(&twice).is_err(),
        "повтор имени - отказ"
    );
}

/// Old format-8 archives and the new physical file travel through the same API.
#[test]
fn format8_upgrade_and_phys_round_trip_preserve_all_source_kinds() {
    use takt_project::{FORMAT, ManifestFile, SourceFile};
    let original = load(&data("directory")).expect("old project");
    let mut export = Export {
        actions: None,
        action_files: Vec::new(),
        resources: Vec::new(),
        manifest: original.manifest.clone(),
        sources: original.files.clone(),
        generated: Vec::new(),
        refusal: None,
    };
    use base64::Engine as _;
    let gif = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../web/tests/data/gif/disposal.gif"
    ));
    for source in [
        SourceFile {
            name: "heater.takt-map".into(),
            kind: "address_map".into(),
            text: "{}".into(),
        },
        SourceFile {
            name: "movie.gif".into(),
            kind: "gif".into(),
            text: base64::engine::general_purpose::STANDARD.encode(gif),
        },
    ] {
        export.manifest.files.push(ManifestFile {
            name: source.name.clone(),
            kind: source.kind.clone(),
        });
        export.sources.push(source);
    }
    export.resources.push(("diagram.svg".into(), br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#.to_vec()));
    export.actions = Some(r#"{"version":1,"examples":[{"name":"Legacy GIF","views":[{"name":"GIF","file":"movie.gif"}]}]}"#.into());
    export.manifest.format = 8;
    // Construct a genuine old-format archive without teaching the production packer
    // to emit an obsolete version.
    let mut old = std::io::Cursor::new(Vec::new());
    {
        use std::io::Write as _;
        let mut zip = zip::ZipWriter::new(&mut old);
        let options: zip::write::FileOptions<'_, ()> = zip::write::FileOptions::default();
        zip.start_file("takt-project.json", options).unwrap();
        zip.write_all(serde_json::to_string(&export.manifest).unwrap().as_bytes())
            .unwrap();
        for file in &export.sources {
            zip.start_file(
                format!(
                    "{}{}",
                    if file.kind == "gif" {
                        "actions/"
                    } else {
                        "src/"
                    },
                    file.name
                ),
                options,
            )
            .unwrap();
            let bytes = takt_project::resource::to_bytes(&file.name, &file.text).unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.start_file("actions/metadata.json", options).unwrap();
        zip.write_all(export.actions.as_ref().unwrap().as_bytes())
            .unwrap();
        for (name, bytes) in &export.resources {
            zip.start_file(format!("resources/{name}"), options)
                .unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    }
    let imported = unpack(old.get_ref(), Limits::NONE).expect("format 8 remains supported");
    assert_eq!(imported.manifest.format, 8);
    assert_eq!(imported.sources, export.sources);
    assert_eq!(imported.resources, export.resources);
    assert_eq!(imported.actions, export.actions);
    let phys = SourceFile {
        name: "heater.takt-phys".into(),
        kind: "phys".into(),
        text: "{\"format\":\"takt-phys\",\"version\":1}".into(),
    };
    export.manifest.files.push(ManifestFile {
        name: phys.name.clone(),
        kind: phys.kind.clone(),
    });
    export.sources.push(phys);
    let bytes = pack(&export).expect("new export");
    let imported = unpack(&bytes, Limits::NONE).expect("new import");
    assert_eq!(imported.manifest.format, FORMAT);
    let mut expected = export.manifest;
    expected.format = FORMAT;
    assert_eq!(imported.manifest, expected);
    assert_eq!(imported.sources, export.sources);
    assert_eq!(imported.resources, export.resources);
    assert_eq!(imported.actions, export.actions);
}
