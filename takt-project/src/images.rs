//! Static resources shared by ZIP, CLI and HTTP. Never compiler source text.
use crate::Error;

pub const FILE_BYTES: usize = 10 * 1024 * 1024;
pub const PROJECT_BYTES: usize = 64 * 1024 * 1024;
pub const FILE_COUNT: usize = 128;

/// A flat filename under resources/, deliberately independent of source names.
pub fn mime(name: &str) -> Result<&'static str, Error> {
    let (stem, ext) = name
        .rsplit_once('.')
        .ok_or_else(|| invalid("нет расширения"))?;
    if name.len() > 128
        || stem.is_empty()
        || !stem
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Err(invalid("неверное имя"));
    }
    match ext {
        "svg" => Ok("image/svg+xml"),
        "png" => Ok("image/png"),
        _ => Err(invalid("поддерживаются SVG и PNG")),
    }
}

pub fn validate(name: &str, data: &[u8]) -> Result<&'static str, Error> {
    let mime = mime(name)?;
    if data.is_empty() || data.len() > FILE_BYTES {
        return Err(invalid("пустой файл или размер больше 10 МиБ"));
    }
    if mime == "image/png" {
        if data.len() < 33 || &data[..8] != b"\x89PNG\r\n\x1a\n" || &data[12..16] != b"IHDR" {
            return Err(invalid("повреждённый PNG"));
        }
        let width = u32::from_be_bytes(data[16..20].try_into().unwrap());
        let height = u32::from_be_bytes(data[20..24].try_into().unwrap());
        dimensions(width as f64, height as f64)?;
    } else {
        svg(data)?;
    }
    Ok(mime)
}

fn dimensions(width: f64, height: f64) -> Result<(), Error> {
    if !width.is_finite()
        || !height.is_finite()
        || width <= 0.
        || height <= 0.
        || width * height > 16_777_216.
    {
        return Err(invalid("недопустимые размеры"));
    }
    Ok(())
}

fn svg(data: &[u8]) -> Result<(), Error> {
    let text = std::str::from_utf8(data).map_err(|_| invalid("SVG не UTF-8"))?;
    let doc = roxmltree::Document::parse(text).map_err(|_| invalid("повреждённый SVG"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg"
        || root.tag_name().namespace() != Some("http://www.w3.org/2000/svg")
    {
        return Err(invalid("нет корня SVG"));
    }
    let view: Vec<f64> = root
        .attribute("viewBox")
        .unwrap_or("")
        .split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .map(str::parse)
        .collect::<Result<_, _>>()
        .map_err(|_| invalid("неверный viewBox"))?;
    if view.len() == 4 {
        dimensions(view[2], view[3])?;
    } else {
        return Err(invalid("нужен viewBox из четырёх чисел"));
    }
    for node in doc.descendants().filter(|n| n.is_element()) {
        if node.tag_name().namespace() != Some("http://www.w3.org/2000/svg")
            || !matches!(
                node.tag_name().name(),
                "svg"
                    | "g"
                    | "defs"
                    | "path"
                    | "rect"
                    | "circle"
                    | "ellipse"
                    | "line"
                    | "polyline"
                    | "polygon"
                    | "text"
                    | "tspan"
                    | "title"
                    | "desc"
                    | "use"
                    | "symbol"
                    | "marker"
                    | "clipPath"
                    | "mask"
                    | "linearGradient"
                    | "radialGradient"
                    | "stop"
                    | "style"
            )
        {
            return Err(invalid("активный или неподдерживаемый элемент SVG"));
        }
        for attr in node.attributes() {
            let name = attr.name().to_ascii_lowercase();
            let value = attr.value().trim();
            if name.starts_with("on")
                || name == "base"
                || (name == "href" && !local_ref(value))
                || !safe_css(value)
            {
                return Err(invalid("внешняя ссылка или активный атрибут SVG"));
            }
        }
        if node.tag_name().name() == "style" && !safe_css(node.text().unwrap_or("")) {
            return Err(invalid("внешний CSS в SVG"));
        }
    }
    Ok(())
}

fn local_ref(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|s| {
        !s.is_empty()
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
    })
}
fn safe_css(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    // CSS escapes/comments could disguise url/import; static diagrams do not need them.
    if lower.contains('\\') || lower.contains("/*") || lower.contains('@') {
        return false;
    }
    let mut rest = lower.as_str();
    while let Some(at) = rest.find("url(") {
        rest = &rest[at + 4..];
        let Some(end) = rest.find(')') else {
            return false;
        };
        if !local_ref(rest[..end].trim().trim_matches(['\'', '"'])) {
            return false;
        }
        rest = &rest[end + 1..];
    }
    true
}
fn invalid(reason: &str) -> Error {
    Error::Invalid(format!("resources/: {reason}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_svg_is_self_contained_and_bounded() {
        let valid = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><path id="a" d="M0 0L1 1"/></defs><use href="#a"/></svg>"##;
        assert_eq!(validate("diagram.svg", valid).unwrap(), "image/svg+xml");
        for bad in ["../a.svg", "x/a.svg", "a.SVG", "a.html"] {
            assert!(validate(bad, valid).is_err());
        }
        for body in [
            "<script/>",
            "<foreignObject/>",
            "<image href='https://example.com/a'/>",
            "<path onclick='x()'/>",
            "<use href='https://example.com/a'/>",
            "<style>path{fill:url(https://example.com/a)}</style>",
            "<path style='fill:u\\72l(https://example.com)'/>",
        ] {
            let svg =
                format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'>{body}</svg>");
            assert!(validate("a.svg", svg.as_bytes()).is_err(), "{body}");
        }
        assert!(validate("a.svg", b"<!DOCTYPE svg [<!ENTITY x 'bad'>]><svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'>&x;</svg>").is_err());
    }
}
