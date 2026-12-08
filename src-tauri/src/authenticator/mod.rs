mod import;
#[cfg(target_os = "macos")]
pub(crate) mod scanner;
#[cfg(test)]
mod tests;
mod vault;

use import::decode_image;
#[cfg(test)]
use import::parse_uri;
use ring::hmac;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::Read,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

#[derive(Deserialize, Serialize, PartialEq)]
enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

#[derive(Deserialize, Serialize)]
struct Account {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    id: String,
    name: String,
    issuer: String,
    secret: Vec<u8>,
    algorithm: Algorithm,
    digits: u32,
    period: u32,
    counter: Option<u64>,
}
impl Account {
    fn new(
        label: String,
        issuer: String,
        secret: Vec<u8>,
        algorithm: Algorithm,
        digits: u32,
        period: u32,
        counter: Option<u64>,
    ) -> Result<Self, String> {
        let (prefix, name) = label.split_once(':').unwrap_or(("", &label));
        let issuer = if issuer.is_empty() {
            prefix.trim()
        } else {
            issuer.trim()
        };
        if secret.is_empty() || period == 0 || (name.trim().is_empty() && issuer.is_empty()) {
            return Err("Incomplete authenticator account.".into());
        }
        Ok(Self {
            label: None,
            id: uuid::Uuid::new_v4().to_string(),
            name: name.trim().into(),
            issuer: issuer.into(),
            secret,
            algorithm,
            digits,
            period,
            counter,
        })
    }
    fn same_token(&self, other: &Self) -> bool {
        self.secret == other.secret
            && self.algorithm == other.algorithm
            && self.digits == other.digits
            && self.period == other.period
            && self.counter.is_some() == other.counter.is_some()
            && self.name == other.name
            && self.issuer == other.issuer
    }
    fn code(&self, now: u64) -> String {
        let algorithm = match self.algorithm {
            Algorithm::Sha1 => hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY,
            Algorithm::Sha256 => hmac::HMAC_SHA256,
            Algorithm::Sha512 => hmac::HMAC_SHA512,
        };
        let moving_factor = self.counter.unwrap_or(now / u64::from(self.period));
        let mac = hmac::sign(
            &hmac::Key::new(algorithm, &self.secret),
            &moving_factor.to_be_bytes(),
        );
        let bytes = mac.as_ref();
        let offset = usize::from(bytes[bytes.len() - 1] & 15);
        let number = u32::from_be_bytes(
            bytes[offset..offset + 4]
                .try_into()
                .expect("HMAC contains four bytes at offset"),
        ) & 0x7fffffff;
        format!(
            "{:0width$}",
            number % 10u32.pow(self.digits),
            width = self.digits as usize
        )
    }
}
#[derive(Default)]
struct Page {
    accounts: Vec<Account>,
    parts: Vec<String>,
}
#[derive(Serialize)]
pub struct ImportReport {
    added: usize,
    duplicates: usize,
    parts: Vec<String>,
}
#[derive(Serialize)]
pub struct Code {
    label: String,
    period: u32,
    id: String,
    name: String,
    issuer: String,
    code: String,
    expires: Option<u64>,
    counter: Option<String>,
}

fn directory(window: &tauri::WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != "dashboard" {
        return Err("Open Authenticator in the overlay.".into());
    }
    window
        .path()
        .app_data_dir()
        .map_err(|_| "Cannot locate authenticator storage.".into())
}
async fn background<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "Authenticator operation interrupted.")?
}
#[tauri::command]
pub async fn authenticator_import(
    window: tauri::WebviewWindow,
    paths: Vec<PathBuf>,
) -> Result<ImportReport, String> {
    let dir = directory(&window)?;
    background(move || {
        let mut page = Page::default();
        for path in paths {
            const LIMIT: u64 = 16 * 1024 * 1024;
            let mut bytes = Vec::new();
            File::open(path)
                .and_then(|f| f.take(LIMIT + 1).read_to_end(&mut bytes))
                .map_err(|_| "Cannot read selected screenshot.")?;
            if bytes.len() as u64 > LIMIT {
                return Err("Screenshot exceeds 16 MB. Crop it to the QR code.".into());
            }
            let decoded = decode_image(&bytes)?;
            page.accounts.extend(decoded.accounts);
            page.parts.extend(decoded.parts);
        }
        save_page(&dir, page)
    })
    .await
}

#[derive(Serialize)]
#[serde(tag = "kind", content = "report", rename_all = "camelCase")]
pub enum CameraImport {
    Cancelled,
    File,
    Imported(ImportReport),
}

#[tauri::command]
pub async fn authenticator_scan_camera(
    window: tauri::WebviewWindow,
) -> Result<CameraImport, String> {
    let dir = directory(&window)?;
    #[cfg(target_os = "macos")]
    {
        let Some(codes) = scanner::capture(&window).await? else {
            return Ok(CameraImport::Cancelled);
        };
        // The scanner returns an empty list when its file link is selected.
        if codes.is_empty() {
            return Ok(CameraImport::File);
        }
        background(move || {
            let page = import::parse_codes(codes.iter().map(String::as_bytes))?;
            save_page(&dir, page).map(CameraImport::Imported)
        })
        .await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = dir;
        Ok(CameraImport::File)
    }
}

fn save_page(dir: &std::path::Path, page: Page) -> Result<ImportReport, String> {
    vault::access(dir, |accounts| {
        let mut added = 0;
        let total = page.accounts.len();
        for account in page.accounts {
            if !accounts.iter().any(|old| old.same_token(&account)) {
                accounts.push(account);
                added += 1;
            }
        }
        Ok((
            ImportReport {
                added,
                duplicates: total - added,
                parts: page.parts,
            },
            added > 0,
        ))
    })
}

#[tauri::command]
pub async fn authenticator_codes(
    window: tauri::WebviewWindow,
    limit: Option<usize>,
) -> Result<Vec<Code>, String> {
    let dir = directory(&window)?;
    background(move || {
        vault::access(&dir, |accounts| {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| "Check the system clock.")?
                .as_secs();
            let codes = accounts
                .iter()
                .take(limit.unwrap_or(usize::MAX))
                .map(|a| {
                    let p = u64::from(a.period);
                    Code {
                        label: a.label.clone().unwrap_or_else(|| {
                            if a.issuer.is_empty() {
                                a.name.clone()
                            } else {
                                a.issuer.clone()
                            }
                        }),
                        period: a.period,
                        id: a.id.clone(),
                        name: a.name.clone(),
                        issuer: a.issuer.clone(),
                        code: a.code(now),
                        counter: a.counter.map(|v| v.to_string()),
                        expires: a.counter.is_none().then(|| now - now % p + p),
                    }
                })
                .collect();
            Ok((codes, false))
        })
    })
    .await
}
#[tauri::command]
pub async fn authenticator_advance(
    window: tauri::WebviewWindow,
    id: String,
    expected: String,
) -> Result<(), String> {
    let dir = directory(&window)?;
    background(move || {
        vault::access(&dir, |accounts| {
            let a = accounts
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or("Account no longer exists.")?;
            let counter = a.counter.ok_or("Only counter-based codes can advance.")?;
            if counter.to_string() != expected {
                return Err("Code changed. Refresh before advancing.".into());
            }
            a.counter = Some(counter.checked_add(1).ok_or("Counter exhausted.")?);
            Ok(((), true))
        })
    })
    .await
}

#[tauri::command]
pub async fn authenticator_remove(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    let dir = directory(&window)?;
    background(move || {
        vault::access(&dir, |accounts| {
            let before = accounts.len();
            accounts.retain(|account| account.id != id);
            Ok(((), accounts.len() != before))
        })
    })
    .await
}

#[tauri::command]
pub async fn authenticator_rename(
    window: tauri::WebviewWindow,
    id: String,
    label: String,
) -> Result<(), String> {
    let dir = directory(&window)?;
    background(move || {
        vault::access(&dir, |accounts| {
            let label = label.trim();
            if label.is_empty() {
                return Err("Enter an account label.".into());
            }
            let account = accounts
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or("Account no longer exists.")?;
            account.label = Some(label.to_owned());
            Ok(((), true))
        })
    })
    .await
}

// Move relative to a stable ID so a concurrent import does not invalidate indices.
fn move_account(
    accounts: &mut [Account],
    id: &str,
    target: &str,
    after: bool,
) -> Result<bool, String> {
    let index = |id: &str| {
        accounts
            .iter()
            .position(|a| a.id == id)
            .ok_or("Account no longer exists.")
    };
    let from = index(id)?;
    let target = index(target)?;
    if from == target {
        return Ok(false);
    }
    let to = target + usize::from(after) - usize::from(from < target);
    if from < to {
        accounts[from..=to].rotate_left(1);
    }
    if from > to {
        accounts[to..=from].rotate_right(1);
    }
    Ok(from != to)
}

#[tauri::command]
pub async fn authenticator_move(
    window: tauri::WebviewWindow,
    id: String,
    target: String,
    after: bool,
) -> Result<(), String> {
    let dir = directory(&window)?;
    background(move || {
        vault::access(&dir, |accounts| {
            let changed = move_account(accounts, &id, &target, after)?;
            Ok(((), changed))
        })
    })
    .await
}
