// Google Authenticator migration wire format. Enum fields stay numeric so
// future values are rejected rather than silently generating incorrect codes.
use super::{Account, Algorithm, Page};
use base64::{engine::general_purpose, Engine};
use percent_encoding::percent_decode_str;
use prost::Message;
use std::io::Cursor;
use url::Url;

#[derive(Message)]
struct Migration {
    #[prost(message, repeated, tag = "1")]
    entries: Vec<Parameters>,
    #[prost(int32, tag = "2")]
    version: i32,
    #[prost(int32, tag = "3")]
    size: i32,
    #[prost(int32, tag = "4")]
    index: i32,
}

#[derive(Message)]
struct Parameters {
    #[prost(bytes = "vec", tag = "1")]
    secret: Vec<u8>,
    #[prost(string, tag = "2")]
    name: String,
    #[prost(string, tag = "3")]
    issuer: String,
    #[prost(int32, tag = "4")]
    algorithm: i32,
    #[prost(int32, tag = "5")]
    digits: i32,
    #[prost(int32, tag = "6")]
    kind: i32,
    #[prost(int64, tag = "7")]
    counter: i64,
}

fn google(data: &str) -> Result<Page, String> {
    let data = data.replace(' ', "+");
    let bytes = [
        general_purpose::STANDARD,
        general_purpose::STANDARD_NO_PAD,
        general_purpose::URL_SAFE,
        general_purpose::URL_SAFE_NO_PAD,
    ]
    .iter()
    .find_map(|engine| engine.decode(&data).ok())
    .ok_or("Invalid Google export encoding.")?;
    let page = Migration::decode(bytes.as_slice()).map_err(|_| "Invalid Google export payload.")?;
    if !matches!(page.version, 1 | 2) || page.entries.is_empty() {
        return Err("Empty or unsupported Google export.".into());
    }
    let size = page.size.max(1);
    if page.index < 0 || page.index >= size {
        return Err("Invalid Google export page.".into());
    }
    let mut result = Page::default();
    if size > 1 {
        result.parts.push(format!("{} of {}", page.index + 1, size));
    }
    for entry in page.entries {
        let algorithm = match entry.algorithm {
            0 | 1 => Algorithm::Sha1,
            2 => Algorithm::Sha256,
            3 => Algorithm::Sha512,
            _ => return Err("Unsupported Google export algorithm.".into()),
        };
        let digits = match entry.digits {
            0 | 1 => 6,
            2 => 8,
            _ => return Err("Unsupported code length.".into()),
        };
        let counter = match entry.kind {
            1 => Some(u64::try_from(entry.counter).map_err(|_| "Invalid HOTP counter.")?),
            2 => None,
            _ => return Err("Unsupported account type.".into()),
        };
        result.accounts.push(Account::new(
            entry.name,
            entry.issuer,
            entry.secret,
            algorithm,
            digits,
            30,
            counter,
        )?);
    }
    Ok(result)
}

pub(super) fn parse_uri(raw: &str) -> Result<Page, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid authenticator QR code.")?;
    let param = |key: &str| {
        url.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
    };
    if url.scheme() == "otpauth-migration" && url.host_str() == Some("offline") {
        return google(&param("data").ok_or("Missing Google export data.")?);
    }
    if url.scheme() != "otpauth" {
        return Err("Choose a Google export or authenticator setup QR.".into());
    }
    let name = percent_decode_str(url.path().trim_start_matches('/'))
        .decode_utf8()
        .map_err(|_| "Invalid account name.")?
        .into_owned();
    let secret = param("secret").ok_or("Missing account secret.")?;
    let secret = data_encoding::BASE32_NOPAD
        .decode(secret.trim_end_matches('=').to_ascii_uppercase().as_bytes())
        .map_err(|_| "Invalid Base32 account secret.")?;
    let algorithm = match param("algorithm")
        .as_deref()
        .unwrap_or("SHA1")
        .to_ascii_uppercase()
        .as_str()
    {
        "SHA1" => Algorithm::Sha1,
        "SHA256" => Algorithm::Sha256,
        "SHA512" => Algorithm::Sha512,
        _ => return Err("Unsupported account algorithm.".into()),
    };
    let digits = match param("digits").as_deref().unwrap_or("6") {
        "6" => 6,
        "8" => 8,
        _ => return Err("Unsupported code length.".into()),
    };
    let period = param("period")
        .as_deref()
        .unwrap_or("30")
        .parse::<u32>()
        .map_err(|_| "Invalid code period.")?;
    let counter = match url.host_str() {
        Some("totp") => None,
        Some("hotp") => Some(
            param("counter")
                .ok_or("Missing HOTP counter.")?
                .parse()
                .map_err(|_| "Invalid HOTP counter.")?,
        ),
        _ => return Err("Unsupported account type.".into()),
    };
    Ok(Page {
        accounts: vec![Account::new(
            name,
            param("issuer").unwrap_or_default(),
            secret,
            algorithm,
            digits,
            period,
            counter,
        )?],
        parts: vec![],
    })
}

pub(super) fn decode_image(bytes: &[u8]) -> Result<Page, String> {
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "Invalid image.")?;
    let (w, h) = reader
        .into_dimensions()
        .map_err(|_| "Choose a PNG or JPEG screenshot.")?;
    if u64::from(w) * u64::from(h) > 24_000_000 {
        return Err("Crop the screenshot to the QR code and try again.".into());
    }
    let image = image::load_from_memory(bytes)
        .map_err(|_| "Could not read the screenshot.")?
        .into_luma8();
    let (count, decoded) = scan_grids(&image);
    #[cfg(target_os = "macos")]
    let decoded = decoded.or_else(|| {
        super::scanner::image_codes(bytes).filter(|codes| !codes.is_empty() && codes.len() >= count)
    });
    // Resampling changes where the decoder samples each module in a photographed
    // QR. Retry at two bounded resolutions only when native-size decoding fails.
    let texts = decoded
        .or_else(|| {
            [680, 1200].into_iter().find_map(|width| {
                let height = (f64::from(h) * f64::from(width) / f64::from(w)).round();
                if !(1.0..=2400.0).contains(&height) {
                    return None;
                }
                let scaled = image::imageops::resize(
                    &image,
                    width,
                    height as u32,
                    image::imageops::FilterType::CatmullRom,
                );
                let (found, texts) = scan_grids(&scaled);
                if found < count {
                    None
                } else {
                    texts
                }
            })
        })
        .ok_or("Unreadable QR. Keep the whole code visible and try a sharper image.")?;
    parse_codes(texts.iter().map(Vec::as_slice))
}

pub(super) fn parse_codes<'a>(texts: impl Iterator<Item = &'a [u8]>) -> Result<Page, String> {
    let mut page = Page::default();
    for bytes in texts {
        let text = std::str::from_utf8(bytes).map_err(|_| "Invalid QR text.")?;
        let parsed = parse_uri(text)?;
        page.accounts.extend(parsed.accounts);
        page.parts.extend(parsed.parts);
    }
    Ok(page)
}

fn scan_grids(image: &image::GrayImage) -> (usize, Option<Vec<Vec<u8>>>) {
    let grids: Vec<_> = quircs::Quirc::default()
        .identify(image.width() as usize, image.height() as usize, image)
        .collect();
    let count = grids.len();
    let decoded = grids
        .into_iter()
        .map(|grid| Some(grid.ok()?.decode().ok()?.payload))
        .collect();
    (count, if count == 0 { None } else { decoded })
}
