//! Единый список намеренно многопишущих учебных примеров.
use std::path::Path;

pub(super) fn allow_multiple_writers(path: &Path) -> bool {
    include_str!("../../../scripts/multiple-writer-examples.txt")
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .any(|relative| path.ends_with(relative))
}
