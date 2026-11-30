//! Адресные предупреждения с навигацией к обоим объявлениям и экземплярам.
use crate::diagnostics::{FileTable, Location};
use crate::semantic::ModelNode;
use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

pub(super) fn collect(
    model: &Rc<RefCell<ModelNode>>,
    source: &str,
    files: &FileTable,
) -> Vec<super::Diagnostic> {
    let mut out = Vec::new();
    for diagnostic in crate::address_map::address_overlap_warnings(model) {
        let mut locations = BTreeSet::new();
        locations.insert(diagnostic.loc);
        locations.extend(diagnostic.notes.iter().map(|n| n.loc));
        let related: Vec<_> = diagnostic
            .notes
            .iter()
            .filter_map(|note| {
                let Location::Source(file, start, end) = note.loc else {
                    return None;
                };
                let path = files.path(u64::from(file))?;
                if path.is_empty() {
                    return None;
                }
                let text = if file == 0 {
                    source.to_owned()
                } else {
                    crate::semantic::import::memory::read(path)
                        .or_else(|| std::fs::read_to_string(path).ok())?
                };
                let absolute = std::path::Path::new(path).canonicalize().ok()?;
                let uri = format!("file://{}", absolute.display()).parse().ok()?;
                Some(super::lsp_types::DiagnosticRelatedInformation {
                    location: super::lsp_types::Location {
                        uri,
                        range: super::offset_to_range(&text, start as usize, end as usize),
                    },
                    message: note.message.clone(),
                })
            })
            .collect();
        for loc in locations {
            if !matches!(loc, Location::Source(0, ..)) {
                continue;
            }
            let mut local = diagnostic.clone();
            local.loc = loc;
            let mut lsp = super::grammar_diagnostic_to_lsp(&local, source);
            if !related.is_empty() {
                lsp.related_information = Some(related.clone());
            }
            out.push(lsp);
        }
    }
    out
}
