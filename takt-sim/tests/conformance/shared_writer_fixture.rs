//! Явный режим для синтетической сверок порядка писателей stage и параллельной записи s2.
use std::cell::RefCell;
use std::path::Path;
use std::rc::Rc;
use takt_lang::semantic::ModelNode;

pub(super) fn options(fixture: &str) -> takt_lang::GenerateOptions {
    let mut options = takt_lang::GenerateOptions::default();
    options.allow_multiple_writers = matches!(
        Path::new(fixture).file_stem().and_then(|s| s.to_str()),
        Some("seqc" | "parc")
    );
    options
}

pub(super) fn model(ast: &takt_lang::parser::ast::Model, fixture: &str) -> Rc<RefCell<ModelNode>> {
    let options = options(fixture);
    let mut files = takt_lang::diagnostics::FileTable::new(fixture);
    let (model, warnings) =
        takt_lang::pipeline::construct_model_with_options(ast, &[], &mut files, &options)
            .expect("семантика");
    assert!(
        warnings
            .iter()
            .all(|d| options.allow_multiple_writers && d.code.as_deref() == Some("SE-133"))
    );
    model
}
