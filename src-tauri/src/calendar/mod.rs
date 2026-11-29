mod accounts;
pub mod agenda;
mod oauth;

use accounts::Index;
use oauth::{Client, Tokens};
use ring::digest::{digest, SHA256};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const ACCOUNTS_CHANGED: &str = "jump-station:calendar-accounts-changed";

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("google-calendar"))
        .map_err(|_| "Could not find Jump Station's calendar directory.".into())
}

async fn with_accounts<T: Send + 'static>(
    app: &AppHandle,
    operation: impl FnOnce(&mut Index) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = dir(app)?;
    tauri::async_runtime::spawn_blocking(move || operation(&mut Index::open(&dir)?))
        .await
        .map_err(|_| "The calendar credential store was interrupted.".to_string())?
}

struct CachedToken {
    credential_hash: [u8; 32],
    expires: Instant,
    token: String,
}

static CACHE: LazyLock<Mutex<HashMap<String, CachedToken>>> = LazyLock::new(Mutex::default);

fn credential_hash(refresh: &str) -> [u8; 32] {
    digest(&SHA256, refresh.as_bytes())
        .as_ref()
        .try_into()
        .unwrap()
}

fn remember(email: &str, refresh: &str, tokens: &Tokens) {
    let value = CachedToken {
        credential_hash: credential_hash(refresh),
        token: tokens.access_token.clone(),
        expires: Instant::now()
            + Duration::from_secs(tokens.expires_in.saturating_sub(60).min(86400)),
    };
    CACHE.lock().unwrap().insert(email.into(), value);
}

#[tauri::command]
pub async fn list_calendar_accounts(app: AppHandle) -> Result<Vec<String>, String> {
    with_accounts(&app, |index| Ok(index.emails())).await
}

#[tauri::command]
pub async fn connect_calendar_account(
    app: AppHandle,
    email: Option<String>,
) -> Result<String, String> {
    // Keep one browser callback alive across navigation and overlay dismissal.
    // Opening Settings again while a browser is waiting must not start a second login.
    static SIGN_IN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _pending = SIGN_IN
        .try_lock()
        .map_err(|_| "A Google sign-in is already open in your browser.")?;
    let client = Client::load()?;
    let http = oauth::http_client()?;
    let reconnect = email;
    let tokens = client.authorize(&http, reconnect.as_deref()).await?;
    let email = oauth::primary_account(&http, &tokens.access_token).await?;
    let connected = with_accounts(&app, move |index| {
        if let Some(expected) = reconnect {
            if expected != email {
                return Err(
                    "Google returned a different account. Reconnect using the original account."
                        .into(),
                );
            }
            if !index.contains(&expected) {
                return Err("This Google account was disconnected during sign-in.".into());
            }
        }
        let refresh = tokens
            .refresh_token
            .as_deref()
            .filter(|v| !v.is_empty())
            .ok_or("Google did not grant offline access. Connect the account again.")?;
        index.connect(&email, refresh)?;
        remember(&email, refresh, &tokens);
        Ok(email)
    })
    .await?;
    let _ = app.emit(ACCOUNTS_CHANGED, ());
    Ok(connected)
}

#[tauri::command]
pub async fn disconnect_calendar_account(app: AppHandle, email: String) -> Result<(), String> {
    with_accounts(&app, move |index| {
        index.disconnect(&email)?;
        CACHE.lock().unwrap().remove(&email);
        Ok(())
    })
    .await?;
    let _ = app.emit(ACCOUNTS_CHANGED, ());
    Ok(())
}

// Keep Google tokens entirely in the native process. The credential hash also
// prevents a cached token from a previous connection being reused after relink.
pub(super) async fn access_token(app: &AppHandle, email: &str) -> Result<String, String> {
    let id = email.to_owned();
    let refresh = with_accounts(app, move |index| index.token(&id)).await?;
    let hash = credential_hash(&refresh);
    if let Some(token) = CACHE
        .lock()
        .unwrap()
        .get(email)
        .filter(|entry| entry.credential_hash == hash && entry.expires > Instant::now())
        .map(|entry| entry.token.clone())
    {
        return Ok(token);
    }
    let client = Client::load()?;
    let tokens = client.refresh(&oauth::http_client()?, &refresh).await?;
    let email = email.to_owned();
    with_accounts(app, move |index| {
        // Disconnect or reconnect may complete while the refresh is in flight.
        if index.token(&email)? != refresh {
            return Err("This Google connection changed. Refresh the calendar again.".into());
        }
        let current = tokens
            .refresh_token
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&refresh);
        if current != refresh {
            index.connect(&email, current)?;
        }
        remember(&email, current, &tokens);
        Ok(tokens.access_token)
    })
    .await
}

fn calendar_url(raw: &str) -> Result<Url, String> {
    let invalid = || "Calendar links must be HTTPS web addresses.".to_owned();
    let url = Url::parse(raw).map_err(|_| invalid())?;
    if url.scheme() != "https"
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || raw.chars().any(char::is_control)
    {
        return Err(invalid());
    }
    Ok(url)
}

#[tauri::command]
pub fn open_calendar_url(url: String) -> Result<(), String> {
    crate::opener::open_external(calendar_url(&url)?.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_opens_only_https_links_without_embedded_credentials() {
        assert!(calendar_url("https://meet.google.com/abc-defg-hij").is_ok());
        for link in [
            "file:///tmp/event",
            "javascript:alert(1)",
            "http://meet.google.com",
            "https://person@example.org/meet",
            "https://example.org/meet\n",
        ] {
            assert!(calendar_url(link).is_err(), "{link:?}");
        }
    }
}
