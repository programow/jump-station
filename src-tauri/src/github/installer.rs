use ring::digest::{digest, SHA256};
use std::{
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Stdio},
    time::Duration,
};

const RELEASE: &str = "2.106.0";

fn artifact(arch: &str) -> Result<(&'static str, &'static str), String> {
    // SHA-256 digests published on the official cli/cli release.
    match arch {
        "aarch64" => Ok((
            "arm64",
            "22b2b723dfbc69b6022b1b08604ff51c0db5aa8b6774b4ced1a47b8413a995d6",
        )),
        "x86_64" => Ok((
            "amd64",
            "f43a04a5ffe0717e2e39d7591cbc50db24c6c38d09d0ea4998be27cd197758e3",
        )),
        _ => Err("Automatic installation supports Apple silicon and Intel Macs.".into()),
    }
}

fn verify(bytes: &[u8], expected: &str) -> Result<(), String> {
    let actual: String = digest(&SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if actual == expected {
        Ok(())
    } else {
        Err("GitHub CLI download failed its checksum. Try again.".into())
    }
}

pub(super) async fn install(dir: &Path) -> Result<(), String> {
    let (arch, checksum) = artifact(std::env::consts::ARCH)?;
    let stem = format!("gh_{RELEASE}_macOS_{arch}");
    let url = format!("https://github.com/cli/cli/releases/download/v{RELEASE}/{stem}.zip");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let bytes = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?;
    verify(&bytes, checksum)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut archive = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    archive.write_all(&bytes).map_err(|e| e.to_string())?;
    let binary = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    let output = binary.reopen().map_err(|e| e.to_string())?;
    let result = Command::new("/usr/bin/unzip")
        .arg("-p")
        .arg(archive.path())
        .arg(format!("{stem}/bin/gh"))
        .stdout(Stdio::from(output))
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err("Could not extract the GitHub CLI download.".into());
    }
    binary
        .as_file()
        .set_permissions(fs::Permissions::from_mode(0o700))
        .map_err(|e| e.to_string())?;
    binary.persist(dir.join("gh")).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corrupt_downloads_are_rejected_before_extraction() {
        let (_, checksum) = artifact("aarch64").unwrap();
        assert!(verify(b"invalid", checksum).is_err());
        assert!(artifact("x86_64").is_ok());
    }
    #[test]
    #[ignore = "downloads the pinned official macOS release into a temporary directory"]
    fn official_download_installs_a_runnable_private_binary() {
        let dir = tempfile::tempdir().unwrap();
        tauri::async_runtime::block_on(install(dir.path())).unwrap();
        let result = Command::new(dir.path().join("gh"))
            .arg("--version")
            .output()
            .unwrap();
        assert!(result.status.success());
        assert!(String::from_utf8_lossy(&result.stdout).contains(RELEASE));
    }
}
