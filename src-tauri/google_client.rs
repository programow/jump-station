// Build the desktop OAuth identity into the native binary only. Retain just the
// two fields needed for Google's token endpoint, never the downloaded file.
use serde_json::{json, Value};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::{env, fs, io::Write, path::PathBuf};

pub fn prepare() {
    const FILE: &str = "JUMP_STATION_GOOGLE_OAUTH_CLIENT_FILE";
    println!("cargo:rerun-if-env-changed={FILE}");
    let explicit = env::var_os(FILE).map(PathBuf::from);
    let path = explicit.clone().or_else(|| {
        env::var_os("HOME")
            .map(PathBuf::from)
            .map(|home| home.join(".config/jump-station/google-oauth-client.json"))
    });
    if let Some(path) = &path {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let document = match path.as_ref().map(fs::read).transpose() {
        Ok(value) => value,
        Err(err) if explicit.is_none() && err.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => panic!("Cannot read the desktop OAuth client. Check {FILE}."),
    };
    let data = if let Some(bytes) = document {
        let document: Value = serde_json::from_slice(&bytes)
            .expect("The OAuth client file must be a Google desktop application JSON download.");
        let field = |key: &str| {
            document["installed"][key]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| panic!("Google desktop client is missing installed.{key}"))
        };
        json!({ "client_id": field("client_id"), "client_secret": field("client_secret") })
            .to_string()
    } else {
        assert_ne!(env::var("PROFILE").as_deref(), Ok("release"), "Release builds require a Google desktop OAuth client. Set {FILE} as described in docs/google-calendar.md.");
        println!("cargo:warning=Calendar sign-in is unavailable in this development build. See docs/google-calendar.md.");
        String::new()
    };
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"))
        .join("google-desktop-client.json");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    options.mode(0o600);
    options
        .open(output)
        .and_then(|mut file| file.write_all(data.as_bytes()))
        .expect("Could not prepare the native Google desktop client.");
}
