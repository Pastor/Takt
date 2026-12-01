//! Переход к объявляющему идентификатору, включая импортированные файлы.
use super::*;

/// URI и точный диапазон целевого имени. Пустой URI означает текущий документ.
#[derive(Debug, Clone, PartialEq)]
pub struct Location {
    /// URI целевого файла либо пустая строка для текущего документа.
    pub uri: String,
    /// Диапазон объявляющего идентификатора, в единицах UTF-16.
    pub range: Range,
}

/// Однофайловая навигация по таблице использований с областями видимости.
/// Использования типов, параметров и имён в телах блоков разрешаются по
/// идентичности символа; неподдержанное имя не подменяется окружающим объявлением.
pub fn goto_declaration(source: &str, position: Position) -> Option<Range> {
    let target = super::definition::definition_at("", source, position, &[])?;
    target.uri.is_empty().then_some(target.range)
}

/// Навигация с явными каталогами импорта, когда путь текущего документа неизвестен.
pub fn goto_declaration_with_paths(
    source: &str,
    position: Position,
    search_paths: &[String],
) -> Option<Location> {
    goto_declaration_at("", source, position, search_paths)
}

/// Переход с учётом пути документа. Каталог документа дополняет `search_paths`,
/// как при компиляции. Импортированная цель адресует текст своего файла;
/// курсор на пути импорта открывает этот файл. Встроенное или неразрешённое
/// имя, комментарий и ключевое слово не имеют цели.
pub fn goto_declaration_at(
    path: &str,
    source: &str,
    position: Position,
    search_paths: &[String],
) -> Option<Location> {
    super::definition::definition_at(path, source, position, search_paths)
}
