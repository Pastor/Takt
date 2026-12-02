//! Проверка GIF перед хранением: весь поток декодируется с ограничением работы.
use crate::error::ApiError;

pub const FILE_BYTES: usize = 10 * 1024 * 1024;
pub const PROJECT_BYTES: i64 = 128 * 1024 * 1024;
pub const USER_BYTES: i64 = 256 * 1024 * 1024;
pub const FILE_COUNT: i64 = 128;

pub fn name(name: &str) -> Result<(), ApiError> {
    let stem = name.strip_suffix(".gif").unwrap_or("");
    if stem.is_empty()
        || name.len() > 128
        || !stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(ApiError::BadRequest(
            "имя GIF: латиница, цифры, '_' и '-', расширение .gif".into(),
        ));
    }
    Ok(())
}

pub fn image(bytes: &[u8]) -> Result<(i32, i32, i32), ApiError> {
    let invalid =
        || ApiError::BadRequest("GIF повреждён или превышает предел декодирования".into());
    if bytes.len() > FILE_BYTES {
        return Err(crate::limits::exceeded(
            "размер GIF",
            FILE_BYTES,
            bytes.len(),
        ));
    }
    if !(bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"))
        || bytes.last() != Some(&b';')
    {
        return Err(invalid());
    }
    let mut options = gif::DecodeOptions::new();
    options.set_memory_limit(gif::MemoryLimit::Bytes(
        std::num::NonZeroU64::new(5 * 1024 * 1024).expect("positive limit"),
    ));
    options.check_frame_consistency(true);
    let mut decoder = options.read_info(bytes).map_err(|_| invalid())?;
    let (width, height) = (i32::from(decoder.width()), i32::from(decoder.height()));
    if width == 0 || height == 0 || i64::from(width) * i64::from(height) > 4_000_000 {
        return Err(invalid());
    }
    let mut count = 0;
    let mut pixels = 0u64;
    while let Some(frame) = decoder.read_next_frame().map_err(|_| invalid())? {
        count += 1;
        pixels += u64::from(frame.width) * u64::from(frame.height);
        if count > 5000 || pixels > 1_500_000_000 {
            return Err(invalid());
        }
    }
    if count == 0 {
        return Err(invalid());
    }
    Ok((width, height, count))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_frames_and_rejects_disguised_or_broken_content() {
        let gif = include_bytes!("../tests/fixtures/media.gif");
        assert_eq!(image(gif).unwrap(), (2, 2, 2));
        assert!(image(b"<svg></svg>").is_err());
        assert!(image(&gif[..gif.len() - 1]).is_err());
        let mut huge = gif.to_vec();
        huge[6..10].copy_from_slice(&[255, 255, 255, 255]);
        assert!(image(&huge).is_err());
        assert!(name("operational__19_long_shift.gif").is_ok());
        for bad in ["../x.gif", "x.svg", ".gif", "x.gif.html", "x/y.gif"] {
            assert!(name(bad).is_err());
        }
    }
}
