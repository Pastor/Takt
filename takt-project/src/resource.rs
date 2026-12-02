//! GIF bytes stay binary on disk and in ZIP; text-shaped APIs use standard base64.
use crate::Error;
use base64::Engine as _;

/// Maximum binary GIF size; text limits remain separate.
pub const GIF_BYTES: usize = 32 * 1024 * 1024;
/// Total resources in a project, independent of its text budget.
pub const RESOURCE_BYTES: usize = 128 * 1024 * 1024;

/// Encode binary disk data for a text-shaped API.
pub fn from_bytes(name: &str, bytes: Vec<u8>) -> Result<String, Error> {
    if name.ends_with(".gif") {
        check_gif(&bytes)?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    } else {
        String::from_utf8(bytes).map_err(|_| Error::Invalid("файл не UTF-8".into()))
    }
}
/// Decode a text-shaped API value into original disk/ZIP bytes.
pub fn to_bytes(name: &str, text: &str) -> Result<Vec<u8>, Error> {
    if !name.ends_with(".gif") {
        return Ok(text.as_bytes().to_vec());
    }
    if text.len() > GIF_BYTES.div_ceil(3) * 4 {
        return Err(Error::Invalid("GIF больше 32 МиБ".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|_| Error::Invalid("GIF: неверный base64".into()))?;
    check_gif(&bytes)?;
    Ok(bytes)
}
/// Check header/dimensions before accepting a resource. Full decoding is bounded by the player.
pub fn check_gif(bytes: &[u8]) -> Result<(), Error> {
    if bytes.len() > GIF_BYTES {
        return Err(Error::Invalid("GIF больше 32 МиБ".into()));
    }
    if bytes.len() < 14
        || !matches!(&bytes[..6], b"GIF87a" | b"GIF89a")
        || bytes.last() != Some(&0x3b)
    {
        return Err(Error::Invalid("повреждённый GIF".into()));
    }
    let width = u16::from_le_bytes([bytes[6], bytes[7]]) as usize;
    let height = u16::from_le_bytes([bytes[8], bytes[9]]) as usize;
    if width == 0 || height == 0 || width * height > 16 * 1024 * 1024 {
        return Err(Error::Invalid("недопустимые размеры GIF".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const GIF: &[u8] = b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff!\xf9\x04\x01\0\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";

    #[test]
    fn gif_transport_is_lossless_and_rejects_bad_headers_encodings_and_dimensions() {
        let original = GIF.to_vec();
        let transport = from_bytes("movie.gif", original.clone()).unwrap();
        assert_eq!(to_bytes("movie.gif", &transport).unwrap(), original);
        assert!(to_bytes("movie.gif", "%%%bad%%%").is_err());
        assert!(from_bytes("movie.gif", b"not a GIF".to_vec()).is_err());
        let mut huge = original.clone();
        huge[6..10].fill(255);
        assert!(check_gif(&huge).is_err());
        let mut truncated = original;
        truncated.pop();
        assert!(check_gif(&truncated).is_err());
        assert_eq!(to_bytes("model.takt", "проба").unwrap(), "проба".as_bytes());
        assert!(from_bytes("model.takt", vec![255]).is_err());
    }

    #[test]
    fn gif_limit_is_binary_bytes_not_transport_characters() {
        let mut bytes = GIF.to_vec();
        bytes.resize(GIF_BYTES, 0);
        *bytes.last_mut().unwrap() = 0x3b;
        let encoded = from_bytes("movie.gif", bytes).unwrap();
        assert!(encoded.len() > GIF_BYTES);
        assert_eq!(to_bytes("movie.gif", &encoded).unwrap().len(), GIF_BYTES);
        assert!(to_bytes("movie.gif", &format!("{encoded}AAAA")).is_err());
    }
}
