//! Общая раскладка покрывает объявления, но не сокращает запрос всех моделей.
use std::collections::BTreeSet;
use std::path::PathBuf;

use takt_project::{Form, Kind, Manifest, ManifestFile, Project, SourceFile};
use takt_sim::export::{self, Export, Format, Request};

fn project(models: &[(&str, &str)]) -> Project {
    let mut project = Project {
        actions: None,
        action_files: Vec::new(),
        resources: Vec::new(),
        form: Form::Directory,
        root: PathBuf::new(),
        manifest: Manifest {
            format: takt_project::FORMAT,
            name: "Mixed layouts".to_string(),
            main_file: Some("main.takt".to_string()),
            ..Manifest::default()
        },
        files: Vec::new(),
    };
    for (name, text) in models {
        put(&mut project, name, text, Kind::Takt);
    }
    project
}

fn put(project: &mut Project, name: &str, text: &str, kind: Kind) {
    project.files.push(SourceFile {
        name: name.to_string(),
        text: text.to_string(),
        kind: kind.as_str().to_string(),
    });
    project.files.sort_by(|a, b| a.name.cmp(&b.name));
    project.manifest.files = project
        .files
        .iter()
        .map(|file| ManifestFile {
            name: file.name.clone(),
            kind: file.kind.clone(),
        })
        .collect();
}

fn ui(project: &Project, file: &str, shared: bool) -> serde_json::Value {
    let graph = if shared {
        takt_lang::layout::project::graph_of(file, &project.models())
            .expect("граф проекта")
            .instances()
            .expect("экземпляры")
            .graph
    } else {
        takt_lang::layout::graph_of(&project.file(file).expect("модель").text).expect("граф файла")
    };
    let mut sheets = serde_json::Map::new();
    for sheet in graph.sheets {
        let nodes: serde_json::Map<_, _> = sheet
            .nodes
            .iter()
            .enumerate()
            .map(|(index, node)| {
                (
                    node.name.clone(),
                    serde_json::json!({ "x": 100, "y": 100 + 120 * index }),
                )
            })
            .collect();
        sheets.insert(sheet.path, serde_json::json!({ "nodes": nodes }));
    }
    let mut layout = serde_json::json!({ "format": 1, "sheets": sheets });
    if shared {
        layout["project"] = file.into();
    }
    layout
}

fn put_ui(project: &mut Project, file: &str, layout: &serde_json::Value) {
    let name = format!("{file}-ui");
    put(project, &name, &layout.to_string(), Kind::Layout);
}

fn request(model: Option<&str>) -> Request {
    Request {
        view: None,
        formats: BTreeSet::from([Format::Svg]),
        background: takt_scheme::raster::Background::None,
        legend: false,
        model: model.map(str::to_string),
        sheet: None,
        pause_ms: 100,
        scenario: None,
        steps: None,
        tick_ms: None,
        search: Vec::new(),
        allow_multiple_writers: false,
    }
}

fn names(export: &Export) -> Vec<&str> {
    export.files.iter().map(|file| file.name.as_str()).collect()
}

fn connected() -> Project {
    let mut project = project(&[
        (
            "main.takt",
            "import {Motor} from \"lib.takt\"; start Primary=Motor;",
        ),
        ("lib.takt", "model Motor { start Idle; }"),
        ("other.takt", "start Independent;"),
    ]);
    let main = ui(&project, "main.takt", true);
    let other = ui(&project, "other.takt", false);
    put_ui(&mut project, "main.takt", &main);
    put_ui(&mut project, "other.takt", &other);
    project
}

#[test]
fn all_export_includes_shared_and_independent_legacy_models() {
    let project = connected();
    let all = export::export(&project, &request(None)).expect("все модели");
    let main = export::export(&project, &request(Some("main.takt"))).expect("общий корень");
    let other = export::export(&project, &request(Some("other.takt"))).expect("старая модель");
    assert_eq!(names(&main).len(), 2);
    assert_eq!(names(&other), ["other.draft.svg"]);
    let expected: Vec<_> = names(&main).into_iter().chain(names(&other)).collect();
    assert_eq!(names(&all), expected);
    let again = export::export(&project, &request(None)).expect("повтор");
    assert_eq!(all.files, again.files, "порядок и байты воспроизводимы");

    let work = super::dir("mixed_shared");
    let archive = work.join("mixed.zip");
    let bytes = takt_project::pack(&takt_project::Export {
        actions: None,
        action_files: Vec::new(),
        resources: Vec::new(),
        manifest: project.manifest,
        sources: project.files,
        generated: Vec::new(),
        refusal: None,
    })
    .expect("архив");
    std::fs::write(&archive, bytes).expect("запись");
    let output = work.join("out");
    super::ok(&super::export(&[
        super::s(&archive),
        "-o",
        super::s(&output),
    ]));
    let mut expected: Vec<_> = names(&all).into_iter().map(str::to_string).collect();
    expected.sort();
    assert_eq!(super::names(&output), expected);
}

#[test]
fn shared_coverage_keeps_unused_declarations_in_the_same_file() {
    let mut project = connected();
    project.file("main.takt").expect("корень");
    let source =
        "model Spare { start Rest; } import {Motor} from \"lib.takt\"; start Primary=Motor;";
    project
        .files
        .iter_mut()
        .find(|file| file.name == "main.takt")
        .unwrap()
        .text = source.to_string();
    let mut layout = ui(&project, "main.takt", true);
    layout["sheets"]["Spare"] = serde_json::json!({"nodes": {"Rest": {"x": 100, "y": 100}}});
    project.files.retain(|file| file.name != "main.takt-ui");
    put_ui(&mut project, "main.takt", &layout);
    let all = export::export(&project, &request(None)).expect("все объявления");
    assert!(names(&all).contains(&"Spare.draft.svg"));
    let named = export::export(&project, &request(Some("main.takt"))).expect("экземпляры корня");
    assert_eq!(named.files.len(), 2, "явный корень не меняет прежний объём");
    let mut sheet = request(None);
    sheet.sheet = Some("/".to_string());
    let chosen = export::export(&project, &sheet).expect("лист активного общего корня");
    assert_eq!(names(&chosen), ["main.draft.svg"]);
    let mut video = request(None);
    video.formats = BTreeSet::from([Format::Gif]);
    video.steps = Some(1);
    let chosen = export::export(&project, &video).expect("видео активного общего корня");
    assert_eq!(names(&chosen), ["main.run.gif"]);

    let lib = project
        .files
        .iter_mut()
        .find(|file| file.name == "lib.takt")
        .unwrap();
    lib.text.push_str(" model Unused { start Waiting; }");
    let error =
        export::export(&project, &request(None)).expect_err("непокрытая библиотечная модель");
    assert!(error.contains("lib.takt"), "{error}");
    let library_layout = ui(&project, "lib.takt", false);
    put_ui(&mut project, "lib.takt", &library_layout);
    let all = export::export(&project, &request(None)).expect("неиспользуемая модель с раскладкой");
    assert!(names(&all).contains(&"Unused.draft.svg"));
    assert!(
        !names(&all).contains(&"Motor.draft.svg"),
        "покрытое объявление не дублируется"
    );
}

#[test]
fn all_export_refuses_missing_or_invalid_uncovered_parts() {
    let mut project = connected();
    project.files.retain(|file| file.name != "other.takt-ui");
    let error = export::export(&project, &request(None)).expect_err("нет раскладки");
    assert!(error.contains("other.takt"), "{error}");
    let other = ui(&project, "other.takt", false);
    put_ui(&mut project, "other.takt", &other);
    put(&mut project, "broken.takt", "start {", Kind::Takt);
    let error = export::export(&project, &request(None)).expect_err("ошибка исходника");
    assert!(error.contains("broken.takt"), "{error}");
}

#[test]
fn overlapping_shared_roots_preserve_both_views_in_stable_order() {
    let mut project = connected();
    put(
        &mut project,
        "second.takt",
        "import {Motor} from \"lib.takt\"; start Secondary=Motor;",
        Kind::Takt,
    );
    let second = ui(&project, "second.takt", true);
    put_ui(&mut project, "second.takt", &second);
    let all = export::export(&project, &request(None)).expect("оба общих корня");
    assert_eq!(all.files.len(), 5);
    assert_eq!(names(&all).iter().collect::<BTreeSet<_>>().len(), 5);
    assert_eq!(
        all.files,
        export::export(&project, &request(None)).unwrap().files
    );

    let source = project
        .files
        .iter_mut()
        .find(|file| file.name == "second.takt")
        .unwrap();
    source.text = "import {Motor} from \"lib.takt\"; start Primary=Motor;".to_string();
    project.files.retain(|file| file.name != "second.takt-ui");
    let second = ui(&project, "second.takt", true);
    put_ui(&mut project, "second.takt", &second);
    let error = export::export(&project, &request(None)).expect_err("одно имя у разных рисунков");
    assert!(error.contains("@lib.takt"), "{error}");
}
