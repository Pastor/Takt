//! Вложения в архиве лежат в media/, отдельно от исходников и генерации.
use crate::{error::ApiError, media::validate};
use std::io::{Cursor, Read, Write};

pub struct Stored {
    pub name: String,
    pub data: Vec<u8>,
    pub width: i32,
    pub height: i32,
    pub frames: i32,
}

pub fn unpack(bytes: &[u8]) -> Result<Vec<Stored>, ApiError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| ApiError::BadRequest(e.to_string()))?;
    let mut files = Vec::new();
    let mut total = 0usize;
    let mut seen = std::collections::BTreeSet::new();
    for n in 0..zip.len() {
        let mut entry = zip
            .by_index(n)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?;
        let Some(name) = entry.name().strip_prefix("media/").map(str::to_owned) else {
            continue;
        };
        if entry.is_dir() {
            continue;
        }
        validate::name(&name)?;
        if !seen.insert(name.clone()) || files.len() >= validate::FILE_COUNT as usize {
            return Err(ApiError::BadRequest(
                "повтор имени или слишком много GIF в архиве".into(),
            ));
        }
        let mut data = Vec::new();
        (&mut entry)
            .take(validate::FILE_BYTES as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?;
        total += data.len();
        if total > validate::PROJECT_BYTES as usize {
            return Err(crate::limits::exceeded(
                "объём GIF проекта",
                validate::PROJECT_BYTES,
                total,
            ));
        }
        let (width, height, frames) = validate::image(&data)?;
        files.push(Stored {
            name,
            data,
            width,
            height,
            frames,
        });
    }
    Ok(files)
}

pub fn append(bytes: Vec<u8>, files: &[Stored]) -> Result<Vec<u8>, ApiError> {
    let mut zip =
        zip::ZipWriter::new_append(Cursor::new(bytes)).map_err(|e| ApiError::Internal(e.into()))?;
    let options: zip::write::FileOptions<'_, ()> =
        zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for file in files {
        zip.start_file(format!("media/{}", file.name), options)
            .map_err(|e| ApiError::Internal(e.into()))?;
        zip.write_all(&file.data)
            .map_err(|e| ApiError::Internal(e.into()))?;
    }
    Ok(zip
        .finish()
        .map_err(|e| ApiError::Internal(e.into()))?
        .into_inner())
}

pub async fn check_owner(
    tx: &tokio_postgres::Transaction<'_>,
    owner: &str,
    extra: i64,
) -> Result<(), ApiError> {
    tx.query_one("SELECT id FROM users WHERE id=$1 FOR UPDATE", &[&owner])
        .await?;
    let used: i64 = tx.query_one("SELECT coalesce(sum(octet_length(m.data)),0)::bigint FROM project_media m JOIN projects p ON p.id=m.project_id WHERE p.owner_id=$1", &[&owner]).await?.get(0);
    if used + extra > validate::USER_BYTES {
        return Err(crate::limits::exceeded(
            "объём GIF владельца",
            validate::USER_BYTES,
            used + extra,
        ));
    }
    Ok(())
}

pub async fn insert(
    tx: &tokio_postgres::Transaction<'_>,
    id: &str,
    owner: &str,
    files: &[Stored],
) -> Result<(), ApiError> {
    check_owner(tx, owner, files.iter().map(|f| f.data.len() as i64).sum()).await?;
    for f in files {
        tx.execute("INSERT INTO project_media(project_id,name,data,width,height,frames) VALUES($1,$2,$3,$4,$5,$6)", &[&id,&f.name,&f.data,&f.width,&f.height,&f.frames]).await?;
    }
    Ok(())
}

pub async fn stored(client: &tokio_postgres::Client, id: &str) -> Result<Vec<Stored>, ApiError> {
    Ok(client.query("SELECT name,data,width,height,frames FROM project_media WHERE project_id=$1 ORDER BY name", &[&id]).await?.iter().map(|r| Stored { name:r.get(0),data:r.get(1),width:r.get(2),height:r.get(3),frames:r.get(4) }).collect())
}
