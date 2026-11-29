//! Enumerate a selected music folder and let the webview stream its audio files.

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::Manager;

/// Extensions HTML5 `<audio>` reliably plays on macOS WKWebView. FLAC works on
/// recent versions but isn't guaranteed across the matrix, so it's omitted
/// here; add it if you have a library that needs it.
const AUDIO_EXTENSIONS: &[&str] = &["mp3", "m4a", "aac", "wav"];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MusicFile {
    /// File name with extension — used as the display title in the panel.
    pub name: String,
    /// Absolute path; the webview converts it via `convertFileSrc` for the
    /// asset protocol.
    pub path: String,
}

fn is_audio_file(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            AUDIO_EXTENSIONS
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        })
}

#[tauri::command]
pub async fn list_music_files(
    app: tauri::AppHandle,
    folder: PathBuf,
) -> Result<Vec<MusicFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files = collect_music_files(&folder)?;
        let scope = app.asset_protocol_scope();
        for file in &files {
            scope.allow_file(&file.path).map_err(|e| e.to_string())?;
        }
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn collect_music_files(folder: &Path) -> Result<Vec<MusicFile>, String> {
    let entries = std::fs::read_dir(folder).map_err(|e| e.to_string())?;
    let mut out: Vec<MusicFile> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_audio_file(&name) {
            continue;
        }
        // Resolve before granting a file to the asset protocol: a link named
        // track.mp3 must not grant access to an unrelated document.
        let Ok(path) = entry.path().canonicalize() else {
            continue;
        };
        if !path.is_file()
            || !path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(is_audio_file)
        {
            continue;
        }
        out.push(MusicFile {
            name,
            path: path.to_string_lossy().to_string(),
        });
    }
    // Case-insensitive alphabetical sort so playback order matches the visual
    // list. (Natural sort — track2 < track10 — is a future polish.)
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn listing_only_grants_playable_files_including_resolved_links() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Track.WAV"), b"audio").unwrap();
        std::fs::write(outside.path().join("data.json"), b"other file").unwrap();
        std::os::unix::fs::symlink(outside.path().join("data.json"), dir.path().join("a.mp3"))
            .unwrap();
        std::os::unix::fs::symlink(dir.path().join("Track.WAV"), dir.path().join("b.mp3")).unwrap();
        let files = collect_music_files(dir.path()).unwrap();
        assert_eq!(
            files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            ["b.mp3", "Track.WAV"]
        );
        for f in files {
            assert_eq!(
                Path::new(&f.path),
                dir.path().join("Track.WAV").canonicalize().unwrap()
            );
        }
    }

    #[test]
    fn detects_supported_audio_extensions_case_insensitively() {
        assert!(is_audio_file("song.mp3"));
        assert!(is_audio_file("song.MP3"));
        assert!(is_audio_file("song.M4a"));
        assert!(is_audio_file("song.aac"));
        assert!(is_audio_file("song.wav"));
    }

    #[test]
    fn rejects_non_audio_and_extensionless_files() {
        assert!(!is_audio_file("notes.txt"));
        assert!(!is_audio_file("README"));
        assert!(!is_audio_file("mp3"));
        assert!(!is_audio_file("song.flac"));
        assert!(!is_audio_file(".DS_Store"));
    }
}
