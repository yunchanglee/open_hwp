use rand::RngCore;
use semver::Version;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::{Mutex, Notify, RwLock};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub auto_update: bool,
    pub check_interval_hours: u32,
    pub notify_mode: String,
    pub channel: String,
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String, // "system" | "light" | "dark"
    #[serde(default = "default_true")]
    pub restore_session: bool,
}

fn default_theme_mode() -> String {
    "system".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            auto_update: true,
            check_interval_hours: 6,
            notify_mode: "banner_and_os".to_string(),
            channel: "stable".to_string(),
            theme_mode: default_theme_mode(),
            restore_session: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    #[serde(default)]
    pub open_files: Vec<String>,
    #[serde(default)]
    pub active_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentFileEntry {
    pub path: String,
    pub name: String,
    pub format: String,
    pub last_opened_at: String,
    #[serde(default = "default_true")]
    pub exists: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CurrentBundleState {
    pub active_version: String,
    pub previous_version: Option<String>,
    #[serde(default)]
    pub pending_version: Option<String>,
    #[serde(default)]
    pub needs_health_check: bool,
    #[serde(default)]
    pub blocked_versions: Vec<String>,
    pub last_checked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleMetaFile {
    pub version: String,
    pub rhwp_version: String,
    #[serde(default)]
    pub source_commit: Option<String>,
    #[serde(default)]
    pub built_at: Option<String>,
    #[serde(default)]
    pub min_shell_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveBundleInfo {
    pub version: String,
    pub source: String, // "builtin" | "downloaded"
    pub previous_version: Option<String>,
    pub last_checked_at: Option<String>,
    pub needs_health_check: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapInfo {
    pub shell_version: String,
    pub bundle_version: String,
    pub bundle_source: String,
    pub bundle_url: String,
    pub fonts_base_url: String,
    pub initial_files: Vec<String>,
    pub settings: AppSettings,
    pub previous_version: Option<String>,
    pub last_checked_at: Option<String>,
    pub needs_health_check: bool,
}

pub struct AppState {
    pub shell_version: String,
    pub session_token: String,
    pub server_port: RwLock<u16>,
    pub app_data_dir: PathBuf,
    pub app_config_dir: PathBuf,
    pub builtin_bundle_dir: PathBuf,
    pub fonts_dir: PathBuf,
    pub templates_dir: PathBuf,
    pub active_bundle_dir: Arc<RwLock<PathBuf>>,
    pub bundle_info: Arc<RwLock<ActiveBundleInfo>>,
    pub settings: Arc<RwLock<AppSettings>>,
    pub recent_files: Arc<RwLock<Vec<RecentFileEntry>>>,
    pub initial_files: Arc<Mutex<Vec<String>>>,
    pub update_lock: Arc<tokio::sync::Mutex<()>>,
    pub shell_update_lock: Arc<tokio::sync::Mutex<()>>,
    pub settings_notify: Arc<Notify>,
}

impl AppState {
    pub fn bundles_dir(&self) -> PathBuf {
        self.app_data_dir.join("bundles")
    }

    pub fn releases_dir(&self) -> PathBuf {
        self.bundles_dir().join("releases")
    }

    pub fn staging_dir(&self) -> PathBuf {
        self.bundles_dir().join("staging")
    }

    pub fn current_json_path(&self) -> PathBuf {
        self.bundles_dir().join("current.json")
    }

    pub fn settings_path(&self) -> PathBuf {
        self.app_config_dir.join("settings.json")
    }

    pub fn recent_files_path(&self) -> PathBuf {
        self.app_data_dir.join("recent-files.json")
    }

    pub fn session_path(&self) -> PathBuf {
        self.app_data_dir.join("session.json")
    }

    pub async fn bundle_url(&self) -> String {
        let port = *self.server_port.read().await;
        format!(
            "http://127.0.0.1:{}/{}/bundle/index.html",
            port, self.session_token
        )
    }

    pub async fn fonts_base_url(&self) -> String {
        let port = *self.server_port.read().await;
        format!("http://127.0.0.1:{}/{}/fonts", port, self.session_token)
    }
}

pub fn generate_session_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid file path (no parent): {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| {
        format!(
            "Failed to create parent directory {}: {}",
            parent.display(),
            e
        )
    })?;

    let mut rand_suffix = [0u8; 8];
    rand::rngs::OsRng.fill_bytes(&mut rand_suffix);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp_name = format!(".{}.{}.open-hwp.tmp", file_name, hex::encode(rand_suffix));
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed writing temp file {}: {}",
            tmp_path.display(),
            e
        ));
    }

    if let Err(e) = fs::rename(&tmp_path, path) {
        #[cfg(target_os = "windows")]
        {
            if path.exists() {
                let _ = fs::remove_file(path);
                if fs::rename(&tmp_path, path).is_ok() {
                    return Ok(());
                }
            }
        }
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed atomic rename {} -> {}: {}",
            tmp_path.display(),
            path.display(),
            e
        ));
    }

    Ok(())
}

pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let data =
        serde_json::to_vec_pretty(value).map_err(|e| format!("JSON serialization error: {}", e))?;
    write_bytes_atomic(path, &data)
}

pub fn load_json_or_default<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(_) => T::default(),
    }
}

pub fn read_bundle_meta(bundle_dir: &Path) -> Option<BundleMetaFile> {
    let meta_path = bundle_dir.join("bundle-meta.json");
    let bytes = fs::read(meta_path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn is_valid_bundle_dir(bundle_dir: &Path) -> bool {
    if !bundle_dir.join("index.html").is_file() {
        return false;
    }
    has_wasm_file(bundle_dir)
}

fn has_wasm_file(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if has_wasm_file(&p) {
                return true;
            }
        } else if p.extension().and_then(|e| e.to_str()) == Some("wasm") {
            return true;
        }
    }
    false
}

fn parse_semver(raw: &str) -> Option<Version> {
    Version::parse(raw.trim().trim_start_matches('v')).ok()
}

fn is_builtin_newer(builtin_ver: &str, candidate_ver: &str) -> bool {
    match (parse_semver(builtin_ver), parse_semver(candidate_ver)) {
        (Some(b), Some(c)) => b > c,
        _ => false,
    }
}

/// Resolve the active bundle directory at startup, promoting any deferred pending_version
/// with health-check flag, or falling back from active -> previous -> builtin.
/// Also clears stale active/previous/blocked entries when the shipped builtin bundle supersedes them.
pub fn resolve_initial_bundle(
    bundles_dir: &Path,
    builtin_bundle_dir: &Path,
) -> (PathBuf, ActiveBundleInfo) {
    let current_path = bundles_dir.join("current.json");
    let mut current: Option<CurrentBundleState> = fs::read(&current_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());

    let releases_dir = bundles_dir.join("releases");
    let builtin_ver = read_bundle_meta(builtin_bundle_dir)
        .map(|m| m.version)
        .unwrap_or_else(|| "0.0.0".to_string());

    if let Some(ref mut cur) = current {
        let mut dirty = false;

        let prev_blocked_len = cur.blocked_versions.len();
        cur.blocked_versions.retain(|blocked| {
            match (parse_semver(&builtin_ver), parse_semver(blocked)) {
                (Some(b), Some(bl)) => bl > b,
                _ => blocked != &builtin_ver,
            }
        });
        if cur.blocked_versions.len() != prev_blocked_len {
            dirty = true;
        }

        if let Some(pending) = cur.pending_version.take() {
            if !cur.blocked_versions.iter().any(|b| b == &pending) {
                let candidate = releases_dir.join(&pending);
                if is_valid_bundle_dir(&candidate) {
                    let prev = if !cur.active_version.is_empty()
                        && cur.active_version != pending
                        && is_valid_bundle_dir(&releases_dir.join(&cur.active_version))
                    {
                        Some(cur.active_version.clone())
                    } else {
                        cur.previous_version.clone()
                    };
                    let ver = read_bundle_meta(&candidate)
                        .map(|m| m.version)
                        .unwrap_or(pending);
                    if !is_builtin_newer(&builtin_ver, &ver) {
                        cur.active_version = ver.clone();
                        cur.previous_version = prev.clone();
                        cur.needs_health_check = true;
                        let _ = write_json_atomic(&current_path, cur);
                        return (
                            candidate,
                            ActiveBundleInfo {
                                version: ver,
                                source: "downloaded".to_string(),
                                previous_version: prev,
                                last_checked_at: cur.last_checked_at.clone(),
                                needs_health_check: true,
                            },
                        );
                    }
                }
            }
            dirty = true;
        }

        if !cur.active_version.is_empty() {
            let candidate = releases_dir.join(&cur.active_version);
            if is_valid_bundle_dir(&candidate) {
                let ver = read_bundle_meta(&candidate)
                    .map(|m| m.version)
                    .unwrap_or_else(|| cur.active_version.clone());
                if !is_builtin_newer(&builtin_ver, &ver) {
                    let valid_prev = cur
                        .previous_version
                        .clone()
                        .filter(|p| is_valid_bundle_dir(&releases_dir.join(p)));
                    if valid_prev != cur.previous_version {
                        cur.previous_version = valid_prev.clone();
                        dirty = true;
                    }
                    if dirty {
                        let _ = write_json_atomic(&current_path, cur);
                    }
                    return (
                        candidate,
                        ActiveBundleInfo {
                            version: ver,
                            source: "downloaded".to_string(),
                            previous_version: valid_prev,
                            last_checked_at: cur.last_checked_at.clone(),
                            needs_health_check: cur.needs_health_check,
                        },
                    );
                }
            }
            cur.active_version = String::new();
            cur.previous_version = None;
            cur.needs_health_check = false;
            dirty = true;
        }

        if let Some(prev) = cur.previous_version.clone() {
            let prev_dir = releases_dir.join(&prev);
            if is_valid_bundle_dir(&prev_dir) {
                let ver = read_bundle_meta(&prev_dir)
                    .map(|m| m.version)
                    .unwrap_or_else(|| prev.clone());
                if !is_builtin_newer(&builtin_ver, &ver) {
                    cur.active_version = ver.clone();
                    cur.previous_version = None;
                    cur.needs_health_check = false;
                    let _ = write_json_atomic(&current_path, cur);
                    return (
                        prev_dir,
                        ActiveBundleInfo {
                            version: ver,
                            source: "downloaded".to_string(),
                            previous_version: None,
                            last_checked_at: cur.last_checked_at.clone(),
                            needs_health_check: false,
                        },
                    );
                }
            }
            cur.previous_version = None;
            dirty = true;
        }

        if dirty {
            let _ = write_json_atomic(&current_path, cur);
        }
    }

    (
        builtin_bundle_dir.to_path_buf(),
        ActiveBundleInfo {
            version: builtin_ver,
            source: "builtin".to_string(),
            previous_version: None,
            last_checked_at: current.as_ref().and_then(|c| c.last_checked_at.clone()),
            needs_health_check: false,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_app_settings_backward_compat_defaults() {
        let legacy_json = r#"{
            "autoUpdate": false,
            "checkIntervalHours": 12,
            "notifyMode": "banner_only",
            "channel": "beta"
        }"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
        assert!(!parsed.auto_update);
        assert_eq!(parsed.check_interval_hours, 12);
        assert_eq!(parsed.notify_mode, "banner_only");
        assert_eq!(parsed.channel, "beta");
        assert_eq!(parsed.theme_mode, "system");
        assert!(parsed.restore_session);
    }

    #[test]
    fn test_resolve_initial_bundle_clears_stale_active_and_unblocks_builtin_version() {
        let tmp = tempdir().unwrap();
        let bundles_dir = tmp.path().join("bundles");
        let builtin_dir = tmp.path().join("builtin");
        fs::create_dir_all(bundles_dir.join("releases")).unwrap();
        fs::create_dir_all(&builtin_dir).unwrap();
        fs::write(builtin_dir.join("index.html"), b"builtin-0.9.3").unwrap();
        fs::write(builtin_dir.join("r.wasm"), b"wasm").unwrap();
        fs::write(
            builtin_dir.join("bundle-meta.json"),
            br#"{"version":"0.9.3","rhwpVersion":"0.9.3"}"#,
        )
        .unwrap();

        let stale = CurrentBundleState {
            active_version: "0.9.2".to_string(),
            previous_version: None,
            pending_version: None,
            needs_health_check: true,
            blocked_versions: vec!["0.9.3".to_string(), "0.9.4".to_string()],
            last_checked_at: None,
        };
        write_json_atomic(&bundles_dir.join("current.json"), &stale).unwrap();

        let (dir, info) = resolve_initial_bundle(&bundles_dir, &builtin_dir);
        assert_eq!(dir, builtin_dir);
        assert_eq!(info.source, "builtin");
        assert_eq!(info.version, "0.9.3");
        assert!(!info.needs_health_check);

        let updated: CurrentBundleState = load_json_or_default(&bundles_dir.join("current.json"));
        assert_eq!(updated.active_version, "");
        assert!(!updated.needs_health_check);
        assert_eq!(updated.blocked_versions, vec!["0.9.4".to_string()]);
    }
}
