use crate::menu;
use crate::state::{
    load_json_or_default, write_bytes_atomic, write_json_atomic, AppState, RecentFileEntry,
    SessionState,
};
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

const MAX_READ_BYTES: u64 = 256 * 1024 * 1024;
const MAX_RECENT_FILES: usize = 10;

pub fn extract_doc_paths_from_args<S: AsRef<str>>(args: &[S], cwd: Option<&Path>) -> Vec<String> {
    let mut out = Vec::new();
    for arg in args.iter().skip(1) {
        let s = arg.as_ref();
        if s.starts_with('-') {
            continue;
        }
        let p = PathBuf::from(s);
        let resolved = if p.is_absolute() {
            p
        } else if let Some(base) = cwd {
            base.join(p)
        } else if let Ok(cur) = std::env::current_dir() {
            cur.join(p)
        } else {
            p
        };
        let ext = resolved
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());
        if matches!(ext.as_deref(), Some("hwp") | Some("hwpx")) {
            let clean = fs::canonicalize(&resolved).unwrap_or(resolved);
            out.push(clean.to_string_lossy().into_owned());
        }
    }
    out
}

pub fn detect_format(path: &str) -> String {
    match Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("hwp") => "hwp".to_string(),
        _ => "hwpx".to_string(),
    }
}

pub fn read_file_bytes_impl(path: &str) -> Result<Vec<u8>, String> {
    let p = Path::new(path);
    let meta = fs::metadata(p).map_err(|e| format!("파일을 열 수 없습니다 ({}): {}", path, e))?;
    if !meta.is_file() {
        return Err(format!("올바른 파일이 아닙니다: {}", path));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "파일 크기가 제한({} MB)을 초과했습니다.",
            MAX_READ_BYTES / (1024 * 1024)
        ));
    }
    fs::read(p).map_err(|e| format!("파일 읽기 실패 ({}): {}", path, e))
}

pub fn create_blank_document_impl(templates_dir: &Path, format: &str) -> Result<Vec<u8>, String> {
    let normalized = format.trim().to_ascii_lowercase();
    if normalized != "hwpx" && normalized != "hwp" {
        return Err(format!("지원하지 않는 빈 문서 포맷입니다: {}", format));
    }
    let blank_path = templates_dir.join("blank.hwpx");
    fs::read(&blank_path).map_err(|e| {
        format!(
            "빈 문서 템플릿을 읽을 수 없습니다 ({}): {}",
            blank_path.display(),
            e
        )
    })
}

pub fn normalize_recent_list(entries: &mut Vec<RecentFileEntry>) {
    for entry in entries.iter_mut() {
        entry.exists = Path::new(&entry.path).is_file();
    }
    entries.truncate(MAX_RECENT_FILES);
}

pub fn push_recent_entry(entries: &mut Vec<RecentFileEntry>, path: &str) {
    let norm_path = fs::canonicalize(path)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| path.to_string());

    entries.retain(|e| e.path != norm_path && e.path != path);

    let name = Path::new(&norm_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&norm_path)
        .to_string();

    entries.insert(
        0,
        RecentFileEntry {
            path: norm_path.clone(),
            name,
            format: detect_format(&norm_path),
            last_opened_at: Utc::now().to_rfc3339(),
            exists: Path::new(&norm_path).is_file(),
        },
    );
    normalize_recent_list(entries);
}

#[tauri::command]
pub async fn open_file_dialog(app: AppHandle) -> Result<Vec<String>, String> {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("한글 문서 (*.hwp, *.hwpx)", &["hwp", "hwpx"])
            .add_filter("HWP 문서 (*.hwp)", &["hwp"])
            .add_filter("HWPX 문서 (*.hwpx)", &["hwpx"])
            .blocking_pick_files()
    })
    .await
    .map_err(|e| format!("Dialog task failed: {}", e))?;

    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
pub async fn save_file_dialog(
    app: AppHandle,
    default_name: String,
    default_format: String,
) -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_file_name(&default_name);
        if default_format.eq_ignore_ascii_case("hwp") {
            builder = builder
                .add_filter("HWP 문서 (*.hwp)", &["hwp"])
                .add_filter("HWPX 문서 (*.hwpx)", &["hwpx"]);
        } else {
            builder = builder
                .add_filter("HWPX 문서 (*.hwpx)", &["hwpx"])
                .add_filter("HWP 문서 (*.hwp)", &["hwp"]);
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| format!("Save dialog task failed: {}", e))?;

    Ok(picked
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn read_file_bytes(path: String) -> Result<Vec<u8>, String> {
    tokio::task::spawn_blocking(move || read_file_bytes_impl(&path))
        .await
        .map_err(|e| format!("Read task failed: {}", e))?
}

#[tauri::command]
pub async fn write_file_atomic(path: String, bytes: Vec<u8>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || write_bytes_atomic(Path::new(&path), &bytes))
        .await
        .map_err(|e| format!("Write task failed: {}", e))?
}

#[tauri::command]
pub async fn create_blank_document(
    state: State<'_, AppState>,
    format: String,
) -> Result<Vec<u8>, String> {
    let dir = state.templates_dir.clone();
    tokio::task::spawn_blocking(move || create_blank_document_impl(&dir, &format))
        .await
        .map_err(|e| format!("Blank template task failed: {}", e))?
}

#[tauri::command]
pub async fn get_recent_files(state: State<'_, AppState>) -> Result<Vec<RecentFileEntry>, String> {
    let mut guard = state.recent_files.write().await;
    normalize_recent_list(&mut guard);
    Ok(guard.clone())
}

#[tauri::command]
pub async fn add_recent_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<RecentFileEntry>, String> {
    let snapshot = {
        let mut guard = state.recent_files.write().await;
        push_recent_entry(&mut guard, &path);
        write_json_atomic(&state.recent_files_path(), &*guard)?;
        guard.clone()
    };
    let _ = menu::refresh_recent_menu(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn clear_recent_files(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<RecentFileEntry>, String> {
    {
        let mut guard = state.recent_files.write().await;
        guard.clear();
        write_json_atomic(&state.recent_files_path(), &*guard)?;
    }
    let _ = menu::refresh_recent_menu(&app, &[]);
    Ok(Vec::new())
}

pub fn normalize_session_state(session: SessionState) -> SessionState {
    let mut seen = std::collections::HashSet::new();
    let mut open_files = Vec::new();
    for raw in session.open_files {
        let trimmed = raw.trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(&trimmed);
        let is_supported = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "hwp" | "hwpx"))
            .unwrap_or(false);
        if is_supported && path.is_file() && seen.insert(trimmed.clone()) {
            open_files.push(trimmed);
        }
    }

    let active_file = session
        .active_file
        .and_then(|a| {
            let trimmed = a.trim().to_string();
            if open_files.contains(&trimmed) {
                Some(trimmed)
            } else {
                None
            }
        })
        .or_else(|| open_files.first().cloned());

    SessionState {
        open_files,
        active_file,
    }
}

#[tauri::command]
pub async fn load_session(state: State<'_, AppState>) -> Result<SessionState, String> {
    let restore_enabled = state.settings.read().await.restore_session;
    if !restore_enabled {
        return Ok(SessionState::default());
    }
    let session_path = state.session_path();
    let loaded: SessionState = load_json_or_default(&session_path);
    Ok(normalize_session_state(loaded))
}

#[tauri::command]
pub async fn save_session(
    state: State<'_, AppState>,
    session: SessionState,
) -> Result<SessionState, String> {
    let normalized = normalize_session_state(session);
    write_json_atomic(&state.session_path(), &normalized)?;
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_write_file_atomic_creates_and_overwrites_cleanly() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("sample.hwpx");

        write_bytes_atomic(&target, b"first-version").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"first-version");

        write_bytes_atomic(&target, b"second-version-updated").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second-version-updated");

        let leftover_tmp: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".open-hwp.tmp"))
            .collect();
        assert!(leftover_tmp.is_empty());
    }

    #[test]
    fn test_blank_hwpx_template_zip_structure() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let templates_dir = manifest_dir.join("resources/templates");
        let bytes = create_blank_document_impl(&templates_dir, "hwpx").unwrap();

        assert!(bytes.len() > 100);
        // ZIP local file header signature PK\x03\x04
        assert_eq!(&bytes[0..4], b"PK\x03\x04");
        // First entry name must be `mimetype` stored uncompressed with `application/hwp+zip`
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("mimetypeapplication/hwp+zip"));
        assert!(text.contains("Contents/content.hpf"));
        assert!(text.contains("Contents/section0.xml"));
    }

    #[test]
    fn test_recent_files_dedup_and_cap() {
        let dir = tempdir().unwrap();
        let mut list = Vec::new();
        for i in 0..12 {
            let p = dir.path().join(format!("doc_{}.hwpx", i));
            fs::write(&p, b"test").unwrap();
            push_recent_entry(&mut list, p.to_str().unwrap());
        }
        assert_eq!(list.len(), 10);
        assert!(list[0].name == "doc_11.hwpx");

        let first = dir.path().join("doc_5.hwpx");
        push_recent_entry(&mut list, first.to_str().unwrap());
        assert_eq!(list.len(), 10);
        assert_eq!(list[0].name, "doc_5.hwpx");
        assert!(list[0].exists);
    }

    #[test]
    fn test_extract_doc_paths_from_args() {
        let args = vec![
            "open-hwp",
            "--flag",
            "/tmp/test.hwp",
            "/tmp/readme.txt",
            "/tmp/second.HWPX",
        ];
        let extracted = extract_doc_paths_from_args(&args, None);
        assert_eq!(extracted.len(), 2);
        assert!(extracted[0].ends_with("test.hwp"));
        assert!(extracted[1].ends_with("second.HWPX"));
    }

    #[test]
    fn test_normalize_session_state_filters_missing_and_dups() {
        let dir = tempdir().unwrap();
        let doc1 = dir.path().join("first.hwpx");
        let doc2 = dir.path().join("second.hwp");
        let non_doc = dir.path().join("notes.txt");
        fs::write(&doc1, b"hwpx").unwrap();
        fs::write(&doc2, b"hwp").unwrap();
        fs::write(&non_doc, b"txt").unwrap();

        let normalized = normalize_session_state(SessionState {
            open_files: vec![
                doc1.to_string_lossy().into_owned(),
                doc1.to_string_lossy().into_owned(),
                dir.path()
                    .join("missing.hwpx")
                    .to_string_lossy()
                    .into_owned(),
                non_doc.to_string_lossy().into_owned(),
                doc2.to_string_lossy().into_owned(),
            ],
            active_file: Some(doc2.to_string_lossy().into_owned()),
        });

        assert_eq!(
            normalized.open_files,
            vec![
                doc1.to_string_lossy().into_owned(),
                doc2.to_string_lossy().into_owned(),
            ]
        );
        assert_eq!(
            normalized.active_file,
            Some(doc2.to_string_lossy().into_owned())
        );

        let fallback = normalize_session_state(SessionState {
            open_files: vec![doc1.to_string_lossy().into_owned()],
            active_file: Some("/nonexistent.hwpx".to_string()),
        });
        assert_eq!(
            fallback.active_file,
            Some(doc1.to_string_lossy().into_owned())
        );
    }
}
