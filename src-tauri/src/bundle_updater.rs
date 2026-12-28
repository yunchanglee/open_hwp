use crate::state::{
    is_valid_bundle_dir, load_json_or_default, read_bundle_meta, write_json_atomic, AppState,
    CurrentBundleState,
};
use chrono::Utc;
use flate2::read::GzDecoder;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tar::Archive;
use tauri::{AppHandle, Emitter, Manager, State};
use url::Url;

const DEFAULT_MANIFEST_URL: &str = match option_env!("OPEN_HWP_MANIFEST_URL") {
    Some(v) => v,
    None => "https://github.com/yunchanglee/open_hwp/releases/download/bundle-latest/bundle-manifest.json",
};

const ALLOWED_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "api.github.com",
];

const RELEASES_PAGE_URL: &str = "https://github.com/edwardkim/rhwp/releases";
const MAX_EXTRACTED_BYTES: u64 = 150 * 1024 * 1024;
const MAX_TAR_ENTRIES: usize = 2000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleManifest {
    pub schema_version: u32,
    pub channel: String,
    pub latest: ManifestLatest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestLatest {
    pub version: String,
    pub rhwp_version: String,
    #[serde(default)]
    pub released_at: Option<String>,
    pub min_shell_version: String,
    pub download_url: String,
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub release_notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleUpdateStatusEvent {
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_page_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleSwitchResult {
    pub bundle_url: String,
    pub bundle_version: String,
    pub bundle_source: String,
    pub previous_version: Option<String>,
}

pub fn allow_localhost_manifest() -> bool {
    cfg!(debug_assertions)
        && std::env::var("OPEN_HWP_ALLOW_LOCALHOST_MANIFEST")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false)
}

pub fn effective_manifest_url(channel: &str) -> String {
    if cfg!(debug_assertions) {
        if let Ok(override_url) = std::env::var("OPEN_HWP_MANIFEST_URL") {
            if !override_url.trim().is_empty() {
                return override_url;
            }
        }
    }
    if channel.eq_ignore_ascii_case("beta") {
        DEFAULT_MANIFEST_URL.replace("/bundle-latest/", "/bundle-beta/")
    } else {
        DEFAULT_MANIFEST_URL.to_string()
    }
}

pub fn validate_version_segment(version: &str) -> Result<(), String> {
    if version.is_empty()
        || version.contains('/')
        || version.contains('\\')
        || version.contains('\0')
    {
        return Err(format!("잘못된 번들 버전 형식입니다: {}", version));
    }
    let mut comps = Path::new(version).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err(format!("허용되지 않은 번들 버전 경로입니다: {}", version)),
    }
}

pub fn validate_remote_url(raw: &str, allow_localhost: bool) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|e| format!("잘못된 URL ({}): {}", raw, e))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| format!("호스트가 없는 URL: {}", raw))?
        .to_ascii_lowercase();

    if allow_localhost && (host == "127.0.0.1" || host == "localhost") {
        if parsed.scheme() == "http" || parsed.scheme() == "https" {
            return Ok(parsed);
        }
        return Err(format!("지원하지 않는 로컬 스킴: {}", parsed.scheme()));
    }

    if parsed.scheme() != "https" {
        return Err(format!("HTTPS만 허용됩니다: {}", raw));
    }

    if !ALLOWED_HOSTS.iter().any(|allowed| host == *allowed) {
        return Err(format!("허용되지 않은 원격 호스트입니다: {}", host));
    }

    Ok(parsed)
}

fn build_http_client(allow_localhost: bool) -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("리다이렉트 횟수 초과");
        }
        match validate_remote_url(attempt.url().as_str(), allow_localhost) {
            Ok(_) => attempt.follow(),
            Err(msg) => attempt.error(msg),
        }
    });

    reqwest::Client::builder()
        .redirect(policy)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(60))
        .user_agent(concat!("open-hwp/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {}", e))
}

pub fn verify_sha256_hex(computed_bytes: &[u8], expected_hex: &str) -> bool {
    let digest = Sha256::digest(computed_bytes);
    hex::encode(digest).eq_ignore_ascii_case(expected_hex.trim())
}

pub fn extract_tar_gz_safe(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    if dest_dir.exists() {
        fs::remove_dir_all(dest_dir).map_err(|e| format!("스테이징 디렉토리 정리 실패: {}", e))?;
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("스테이징 디렉토리 생성 실패: {}", e))?;
    let canon_dest =
        fs::canonicalize(dest_dir).map_err(|e| format!("스테이징 디렉토리 정규화 실패: {}", e))?;

    let file = File::open(archive_path).map_err(|e| format!("아카이브 열기 실패: {}", e))?;
    let gz = GzDecoder::new(file);
    let mut archive = Archive::new(gz);

    let entries = archive
        .entries()
        .map_err(|e| format!("tar 엔트리 읽기 실패: {}", e))?;

    let mut total_extracted: u64 = 0;
    let mut entry_count: usize = 0;

    for entry_res in entries {
        entry_count += 1;
        if entry_count > MAX_TAR_ENTRIES {
            return Err("아카이브 엔트리 수가 허용 상한을 초과했습니다.".to_string());
        }

        let entry = entry_res.map_err(|e| format!("tar 엔트리 손상: {}", e))?;
        let entry_type = entry.header().entry_type();

        if entry_type.is_symlink() || entry_type.is_hard_link() {
            return Err(
                "보안 정책 위반: 아카이브 내 심볼릭/하드 링크는 허용되지 않습니다.".to_string(),
            );
        }

        let rel_path = entry
            .path()
            .map_err(|e| format!("tar 경로 읽기 실패: {}", e))?
            .into_owned();

        let mut clean_rel = PathBuf::new();
        for comp in rel_path.components() {
            match comp {
                Component::Normal(seg) => clean_rel.push(seg),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(format!(
                        "Zip Slip 차단: 허용되지 않은 경로 ({})",
                        rel_path.display()
                    ));
                }
            }
        }

        if clean_rel.as_os_str().is_empty() {
            continue;
        }

        let target_path = canon_dest.join(&clean_rel);
        if !target_path.starts_with(&canon_dest) {
            return Err(format!(
                "Zip Slip 차단: 대상 경로 탈출 ({})",
                rel_path.display()
            ));
        }

        if entry_type.is_dir() {
            fs::create_dir_all(&target_path)
                .map_err(|e| format!("디렉토리 생성 실패 ({}): {}", target_path.display(), e))?;
        } else if entry_type.is_file() {
            if let Some(parent) = target_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("부모 디렉토리 생성 실패: {}", e))?;
            }
            let canon_parent = target_path
                .parent()
                .and_then(|p| fs::canonicalize(p).ok())
                .ok_or_else(|| "부모 경로 정규화 실패".to_string())?;
            if !canon_parent.starts_with(&canon_dest) {
                return Err("Zip Slip 차단: 심볼릭 디렉토리 탈출".to_string());
            }

            let mut out = File::create(&target_path)
                .map_err(|e| format!("파일 생성 실패 ({}): {}", target_path.display(), e))?;
            let remaining = MAX_EXTRACTED_BYTES.saturating_sub(total_extracted);
            let mut limited = entry.take(remaining.saturating_add(1));
            let written = std::io::copy(&mut limited, &mut out)
                .map_err(|e| format!("파일 압축 해제 실패: {}", e))?;
            total_extracted = total_extracted.saturating_add(written);
            if total_extracted > MAX_EXTRACTED_BYTES {
                return Err("압축 해제 총 크기가 허용 상한(150MB)을 초과했습니다.".to_string());
            }
        }
    }

    if !is_valid_bundle_dir(&canon_dest) {
        return Err("필수 번들 파일(index.html 및 *.wasm)이 누락되었습니다.".to_string());
    }
    if read_bundle_meta(&canon_dest).is_none() {
        return Err("bundle-meta.json이 누락되었거나 손상되었습니다.".to_string());
    }

    Ok(())
}

pub fn cleanup_old_releases(
    releases_dir: &Path,
    keep_active: Option<&str>,
    keep_previous: Option<&str>,
    keep_pending: Option<&str>,
) {
    if let Ok(entries) = fs::read_dir(releases_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            let should_keep = keep_active == Some(name_str.as_ref())
                || keep_previous == Some(name_str.as_ref())
                || keep_pending == Some(name_str.as_ref());
            if !should_keep {
                let _ = fs::remove_dir_all(p);
            }
        }
    }

    if let Some(bundles_dir) = releases_dir.parent() {
        let staging_dir = bundles_dir.join("staging");
        if let Ok(entries) = fs::read_dir(staging_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    let _ = fs::remove_dir_all(p);
                } else {
                    let _ = fs::remove_file(p);
                }
            }
        }
    }
}

pub fn check_version_compatibility(
    latest_ver_str: &str,
    active_ver_str: &str,
    min_shell_str: &str,
    shell_ver_str: &str,
    blocked_versions: &[String],
) -> Result<&'static str, String> {
    if blocked_versions.iter().any(|b| b == latest_ver_str) {
        return Ok("blocked");
    }

    let latest = Version::parse(latest_ver_str.trim_start_matches('v'))
        .map_err(|e| format!("매니페스트 버전 파싱 실패 ({}): {}", latest_ver_str, e))?;
    let active = Version::parse(active_ver_str.trim_start_matches('v'))
        .unwrap_or_else(|_| Version::new(0, 0, 0));
    if latest <= active {
        return Ok("up-to-date");
    }

    let min_shell = Version::parse(min_shell_str.trim_start_matches('v'))
        .map_err(|e| format!("minShellVersion 파싱 실패 ({}): {}", min_shell_str, e))?;
    let shell = Version::parse(shell_ver_str.trim_start_matches('v'))
        .unwrap_or_else(|_| Version::new(0, 1, 0));
    if min_shell > shell {
        return Ok("shell-upgrade-required");
    }

    Ok("update-available")
}

pub async fn run_update_check_with_emitter<F>(
    state: &AppState,
    manual: bool,
    manifest_url_override: Option<&str>,
    allow_localhost_override: Option<bool>,
    mut emit: F,
) -> Result<UpdateCheckResult, String>
where
    F: FnMut(BundleUpdateStatusEvent),
{
    let Ok(_guard) = state.update_lock.try_lock() else {
        return Ok(UpdateCheckResult {
            status: "busy".to_string(),
            version: None,
            message: Some("이미 업데이트 확인이 진행 중입니다.".to_string()),
        });
    };

    let channel = state.settings.read().await.channel.clone();
    let manifest_url = manifest_url_override
        .map(|s| s.to_string())
        .unwrap_or_else(|| effective_manifest_url(&channel));

    if manifest_url.contains("<GITHUB_OWNER>") {
        return Ok(UpdateCheckResult {
            status: if manual {
                "up-to-date".to_string()
            } else {
                "offline-skipped".to_string()
            },
            version: None,
            message: Some(
                "업데이트 매니페스트 URL이 아직 원격 저장소에 연결되지 않았습니다.".to_string(),
            ),
        });
    }

    let allow_localhost = allow_localhost_override.unwrap_or_else(allow_localhost_manifest);
    if let Err(err) = validate_remote_url(&manifest_url, allow_localhost) {
        if manual {
            emit(BundleUpdateStatusEvent {
                state: "Failed".to_string(),
                version: None,
                progress: None,
                release_notes: None,
                error: Some(err.clone()),
                release_page_url: None,
            });
        }
        return Err(err);
    }

    emit(BundleUpdateStatusEvent {
        state: "Checking".to_string(),
        version: None,
        progress: None,
        release_notes: None,
        error: None,
        release_page_url: None,
    });

    let res = run_update_check_inner(
        state,
        &manifest_url,
        &channel,
        allow_localhost,
        manual,
        &mut emit,
    )
    .await;

    match res {
        Ok(ok_res) => Ok(ok_res),
        Err(err_msg) => {
            emit(BundleUpdateStatusEvent {
                state: if manual { "Failed" } else { "Idle" }.to_string(),
                version: None,
                progress: None,
                release_notes: None,
                error: if manual { Some(err_msg.clone()) } else { None },
                release_page_url: None,
            });
            Ok(UpdateCheckResult {
                status: if manual {
                    "failed".to_string()
                } else {
                    "offline-skipped".to_string()
                },
                version: None,
                message: Some(err_msg),
            })
        }
    }
}

async fn run_update_check_inner<F>(
    state: &AppState,
    manifest_url: &str,
    channel: &str,
    allow_localhost: bool,
    manual: bool,
    emit: &mut F,
) -> Result<UpdateCheckResult, String>
where
    F: FnMut(BundleUpdateStatusEvent),
{
    let client = build_http_client(allow_localhost)?;
    let resp = client
        .get(manifest_url)
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|e| format!("업데이트 서버에 연결할 수 없습니다: {}", e))?
        .error_for_status()
        .map_err(|e| format!("매니페스트 서버 오류: {}", e))?;

    let manifest = resp
        .json::<BundleManifest>()
        .await
        .map_err(|e| format!("매니페스트 JSON 파싱 실패: {}", e))?;

    // Respect channel filter: stable channel skips non-stable manifests
    if channel.eq_ignore_ascii_case("stable") && !manifest.channel.eq_ignore_ascii_case("stable") {
        emit(BundleUpdateStatusEvent {
            state: "Idle".to_string(),
            version: None,
            progress: None,
            release_notes: None,
            error: None,
            release_page_url: None,
        });
        return Ok(UpdateCheckResult {
            status: "up-to-date".to_string(),
            version: None,
            message: Some("선택된 Stable 채널의 신규 업데이트가 없습니다.".to_string()),
        });
    }

    let (active_version, active_source) = {
        let info = state.bundle_info.read().await;
        (info.version.clone(), info.source.clone())
    };
    let mut current_state: CurrentBundleState = load_json_or_default(&state.current_json_path());
    if active_source == "builtin" {
        current_state.active_version = String::new();
    } else {
        current_state.active_version = active_version.clone();
    }
    current_state.last_checked_at = Some(Utc::now().to_rfc3339());
    let _ = write_json_atomic(&state.current_json_path(), &current_state);
    {
        let mut info = state.bundle_info.write().await;
        info.last_checked_at = current_state.last_checked_at.clone();
    }

    validate_version_segment(&manifest.latest.version)?;

    // If this version is already staged in pending_version, reuse it without re-downloading
    if current_state.pending_version.as_deref() == Some(manifest.latest.version.as_str())
        && is_valid_bundle_dir(&state.releases_dir().join(&manifest.latest.version))
    {
        emit(BundleUpdateStatusEvent {
            state: "ReadyToApply".to_string(),
            version: Some(manifest.latest.version.clone()),
            progress: Some(100),
            release_notes: manifest.latest.release_notes.clone(),
            error: None,
            release_page_url: None,
        });
        return Ok(UpdateCheckResult {
            status: "ready-to-apply".to_string(),
            version: Some(manifest.latest.version),
            message: Some("이미 준비된 새 엔진 번들이 적용 대기 중입니다.".to_string()),
        });
    }

    let effective_blocked: &[String] = if manual {
        &[]
    } else {
        &current_state.blocked_versions
    };

    let compat = check_version_compatibility(
        &manifest.latest.version,
        &active_version,
        &manifest.latest.min_shell_version,
        &state.shell_version,
        effective_blocked,
    )?;

    if compat == "blocked" {
        emit(BundleUpdateStatusEvent {
            state: "Idle".to_string(),
            version: Some(active_version),
            progress: None,
            release_notes: None,
            error: None,
            release_page_url: None,
        });
        return Ok(UpdateCheckResult {
            status: "blocked".to_string(),
            version: Some(manifest.latest.version.clone()),
            message: Some(format!(
                "이전 로딩 실패로 자동 업데이트가 보류된 버전(v{})입니다. 수동으로 다시 시도할 수 있습니다.",
                manifest.latest.version
            )),
        });
    }

    if compat == "up-to-date" {
        emit(BundleUpdateStatusEvent {
            state: "Idle".to_string(),
            version: Some(active_version),
            progress: None,
            release_notes: None,
            error: None,
            release_page_url: None,
        });
        return Ok(UpdateCheckResult {
            status: "up-to-date".to_string(),
            version: Some(manifest.latest.version),
            message: Some("이미 최신 rhwp 엔진 버전을 사용 중입니다.".to_string()),
        });
    }

    if compat == "shell-upgrade-required" {
        emit(BundleUpdateStatusEvent {
            state: "ShellUpgradeRequired".to_string(),
            version: Some(manifest.latest.version.clone()),
            progress: None,
            release_notes: manifest.latest.release_notes.clone(),
            error: None,
            release_page_url: Some(RELEASES_PAGE_URL.to_string()),
        });
        return Ok(UpdateCheckResult {
            status: "shell-upgrade-required".to_string(),
            version: Some(manifest.latest.version),
            message: Some("새 엔진 적용을 위해 앱 본체 업데이트가 필요합니다.".to_string()),
        });
    }

    let new_ver = manifest.latest.version.clone();
    validate_remote_url(&manifest.latest.download_url, allow_localhost)?;

    let staging_dir = state.staging_dir();
    fs::create_dir_all(&staging_dir).map_err(|e| format!("스테이징 디렉토리 생성 실패: {}", e))?;
    let archive_path = staging_dir.join(format!("{}.tar.gz", new_ver));
    let extract_dir = staging_dir.join(&new_ver);

    emit(BundleUpdateStatusEvent {
        state: "Downloading".to_string(),
        version: Some(new_ver.clone()),
        progress: Some(0),
        release_notes: None,
        error: None,
        release_page_url: None,
    });

    let mut resp = client
        .get(&manifest.latest.download_url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("번들 다운로드 실패: {}", e))?;

    let total_bytes = resp
        .content_length()
        .or(manifest.latest.size_bytes)
        .unwrap_or(0);
    let mut downloaded_bytes: u64 = 0;
    let mut last_pct: u8 = 0;
    let mut hasher = Sha256::new();
    let mut out_file =
        File::create(&archive_path).map_err(|e| format!("임시 아카이브 생성 실패: {}", e))?;

    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if let Err(e) = out_file.write_all(&chunk) {
                    drop(out_file);
                    let _ = fs::remove_file(&archive_path);
                    return Err(format!("아카이브 쓰기 실패: {}", e));
                }
                hasher.update(&chunk);
                downloaded_bytes += chunk.len() as u64;
                if let Some(raw_pct) =
                    (downloaded_bytes.saturating_mul(100)).checked_div(total_bytes)
                {
                    let pct = raw_pct.min(100) as u8;
                    if pct >= last_pct.saturating_add(5) || pct == 100 {
                        last_pct = pct;
                        emit(BundleUpdateStatusEvent {
                            state: "Downloading".to_string(),
                            version: Some(new_ver.clone()),
                            progress: Some(pct),
                            release_notes: None,
                            error: None,
                            release_page_url: None,
                        });
                    }
                }
            }
            Ok(None) => break,
            Err(e) => {
                drop(out_file);
                let _ = fs::remove_file(&archive_path);
                return Err(format!("다운로드 스트림 오류: {}", e));
            }
        }
    }
    let _ = out_file.sync_all();
    drop(out_file);

    emit(BundleUpdateStatusEvent {
        state: "Verifying".to_string(),
        version: Some(new_ver.clone()),
        progress: None,
        release_notes: None,
        error: None,
        release_page_url: None,
    });

    let computed_sha = hex::encode(hasher.finalize());
    if !computed_sha.eq_ignore_ascii_case(manifest.latest.sha256.trim()) {
        let _ = fs::remove_file(&archive_path);
        return Err("SHA-256 무결성 검증에 실패하여 업데이트가 차단되었습니다.".to_string());
    }

    emit(BundleUpdateStatusEvent {
        state: "Staging".to_string(),
        version: Some(new_ver.clone()),
        progress: None,
        release_notes: None,
        error: None,
        release_page_url: None,
    });

    if let Err(e) = extract_tar_gz_safe(&archive_path, &extract_dir) {
        let _ = fs::remove_file(&archive_path);
        let _ = fs::remove_dir_all(&extract_dir);
        return Err(e);
    }
    let _ = fs::remove_file(&archive_path);

    let releases_dir = state.releases_dir();
    fs::create_dir_all(&releases_dir).map_err(|e| format!("릴리즈 디렉토리 생성 실패: {}", e))?;
    let final_release_dir = releases_dir.join(&new_ver);
    if final_release_dir.exists() {
        let _ = fs::remove_dir_all(&final_release_dir);
    }
    if let Err(e) = fs::rename(&extract_dir, &final_release_dir) {
        let _ = fs::remove_dir_all(&extract_dir);
        return Err(format!("릴리즈 디렉토리 이동 실패: {}", e));
    }

    // Keep active_version and previous_version intact until actually switched or promoted on next launch
    if manual {
        current_state.blocked_versions.retain(|v| v != &new_ver);
    }
    current_state.pending_version = Some(new_ver.clone());
    current_state.last_checked_at = Some(Utc::now().to_rfc3339());
    write_json_atomic(&state.current_json_path(), &current_state)?;

    let active_keep = if current_state.active_version.is_empty() {
        None
    } else {
        Some(current_state.active_version.as_str())
    };
    cleanup_old_releases(
        &releases_dir,
        active_keep,
        current_state.previous_version.as_deref(),
        Some(&new_ver),
    );

    emit(BundleUpdateStatusEvent {
        state: "ReadyToApply".to_string(),
        version: Some(new_ver.clone()),
        progress: Some(100),
        release_notes: manifest.latest.release_notes.clone(),
        error: None,
        release_page_url: None,
    });

    Ok(UpdateCheckResult {
        status: "ready-to-apply".to_string(),
        version: Some(new_ver),
        message: Some("새 엔진 번들 준비가 완료되었습니다.".to_string()),
    })
}

pub async fn run_update_check(
    app: &AppHandle,
    state: &AppState,
    manual: bool,
) -> Result<UpdateCheckResult, String> {
    let app_clone = app.clone();
    run_update_check_with_emitter(state, manual, None, None, move |payload| {
        let _ = app_clone.emit("bundle-update-status", payload);
    })
    .await
}

pub fn spawn_background_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let mut startup_done = false;

        loop {
            let (auto_update, interval_hours) = {
                let state = app.state::<AppState>();
                let s = state.settings.read().await;
                (s.auto_update, s.check_interval_hours)
            };

            if auto_update && (!startup_done || interval_hours > 0) {
                let state = app.state::<AppState>();
                if let Err(e) = run_update_check(&app, &state, false).await {
                    tracing::warn!("Background update check skipped/failed: {}", e);
                }
            }
            startup_done = true;

            let notify = app.state::<AppState>().settings_notify.clone();
            if interval_hours == 0 {
                notify.notified().await;
            } else {
                let dur = Duration::from_secs(u64::from(interval_hours) * 3600);
                tokio::select! {
                    _ = tokio::time::sleep(dur) => {}
                    _ = notify.notified() => {}
                }
            }
        }
    });
}

#[tauri::command]
pub async fn check_bundle_update(
    app: AppHandle,
    state: State<'_, AppState>,
    manual: bool,
) -> Result<UpdateCheckResult, String> {
    run_update_check(&app, &state, manual).await
}

#[tauri::command]
pub async fn switch_to_staged_bundle(
    state: State<'_, AppState>,
    version: String,
) -> Result<BundleSwitchResult, String> {
    validate_version_segment(&version)?;
    let target_dir = state.releases_dir().join(&version);
    if !is_valid_bundle_dir(&target_dir) {
        return Err(format!("전환할 번들(v{})이 유효하지 않습니다.", version));
    }

    let previous_version = {
        let cur_info = state.bundle_info.read().await.clone();
        if cur_info.version != version && cur_info.source == "downloaded" {
            Some(cur_info.version)
        } else {
            cur_info.previous_version
        }
    };

    {
        let mut dir_guard = state.active_bundle_dir.write().await;
        *dir_guard = target_dir.clone();
    }

    let meta_ver = read_bundle_meta(&target_dir)
        .map(|m| m.version)
        .unwrap_or(version.clone());

    let mut current: CurrentBundleState = load_json_or_default(&state.current_json_path());
    current.active_version = meta_ver.clone();
    current.previous_version = previous_version.clone();
    current.pending_version = None;
    current.blocked_versions.retain(|v| v != &meta_ver);
    current.needs_health_check = true;
    write_json_atomic(&state.current_json_path(), &current)?;

    cleanup_old_releases(
        &state.releases_dir(),
        Some(&meta_ver),
        previous_version.as_deref(),
        None,
    );

    {
        let mut info = state.bundle_info.write().await;
        info.version = meta_ver.clone();
        info.source = "downloaded".to_string();
        info.previous_version = previous_version.clone();
        info.needs_health_check = true;
    }

    Ok(BundleSwitchResult {
        bundle_url: state.bundle_url().await,
        bundle_version: meta_ver,
        bundle_source: "downloaded".to_string(),
        previous_version,
    })
}

#[tauri::command]
pub async fn mark_bundle_verified(state: State<'_, AppState>) -> Result<(), String> {
    let mut current: CurrentBundleState = load_json_or_default(&state.current_json_path());
    if current.needs_health_check {
        current.needs_health_check = false;
        write_json_atomic(&state.current_json_path(), &current)?;
    }
    let mut info = state.bundle_info.write().await;
    info.needs_health_check = false;
    Ok(())
}

pub async fn rollback_bundle_impl(
    state: &AppState,
    failed_version: Option<String>,
) -> Result<BundleSwitchResult, String> {
    let mut current: CurrentBundleState = load_json_or_default(&state.current_json_path());
    let cur_info = state.bundle_info.read().await.clone();

    if let Some(ref failed) = failed_version {
        if !failed.is_empty() && !current.blocked_versions.iter().any(|v| v == failed) {
            current.blocked_versions.push(failed.clone());
        }
    }

    let candidate_prev = current
        .previous_version
        .clone()
        .or(cur_info.previous_version.clone())
        .filter(|v| failed_version.as_deref() != Some(v.as_str()));

    let (target_dir, target_ver, target_source) = if let Some(ref prev) = candidate_prev {
        let prev_dir = state.releases_dir().join(prev);
        if is_valid_bundle_dir(&prev_dir) {
            let ver = read_bundle_meta(&prev_dir)
                .map(|m| m.version)
                .unwrap_or_else(|| prev.clone());
            (prev_dir, ver, "downloaded".to_string())
        } else {
            let builtin_ver = read_bundle_meta(&state.builtin_bundle_dir)
                .map(|m| m.version)
                .unwrap_or_else(|| "0.9.2".to_string());
            (
                state.builtin_bundle_dir.clone(),
                builtin_ver,
                "builtin".to_string(),
            )
        }
    } else {
        let builtin_ver = read_bundle_meta(&state.builtin_bundle_dir)
            .map(|m| m.version)
            .unwrap_or_else(|| "0.9.2".to_string());
        (
            state.builtin_bundle_dir.clone(),
            builtin_ver,
            "builtin".to_string(),
        )
    };

    {
        let mut dir_guard = state.active_bundle_dir.write().await;
        *dir_guard = target_dir;
    }

    current.active_version = if target_source == "builtin" {
        String::new()
    } else {
        target_ver.clone()
    };
    current.previous_version = None;
    current.pending_version = None;
    current.needs_health_check = false;
    write_json_atomic(&state.current_json_path(), &current)?;

    {
        let mut info = state.bundle_info.write().await;
        info.version = target_ver.clone();
        info.source = target_source.clone();
        info.previous_version = None;
        info.needs_health_check = false;
    }

    Ok(BundleSwitchResult {
        bundle_url: state.bundle_url().await,
        bundle_version: target_ver,
        bundle_source: target_source,
        previous_version: None,
    })
}

#[tauri::command]
pub async fn rollback_bundle(
    state: State<'_, AppState>,
    failed_version: Option<String>,
) -> Result<BundleSwitchResult, String> {
    rollback_bundle_impl(&state, failed_version).await
}

#[tauri::command]
pub async fn reset_to_builtin_bundle(
    state: State<'_, AppState>,
) -> Result<BundleSwitchResult, String> {
    let builtin_ver = read_bundle_meta(&state.builtin_bundle_dir)
        .map(|m| m.version)
        .unwrap_or_else(|| "0.9.2".to_string());

    {
        let mut dir_guard = state.active_bundle_dir.write().await;
        *dir_guard = state.builtin_bundle_dir.clone();
    }

    let mut current: CurrentBundleState = load_json_or_default(&state.current_json_path());
    current.active_version = String::new();
    current.previous_version = None;
    current.pending_version = None;
    current.needs_health_check = false;
    write_json_atomic(&state.current_json_path(), &current)?;

    {
        let mut info = state.bundle_info.write().await;
        info.version = builtin_ver.clone();
        info.source = "builtin".to_string();
        info.previous_version = None;
        info.needs_health_check = false;
    }

    Ok(BundleSwitchResult {
        bundle_url: state.bundle_url().await,
        bundle_version: builtin_ver,
        bundle_source: "builtin".to_string(),
        previous_version: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{generate_session_token, resolve_initial_bundle, ActiveBundleInfo};
    use axum::{
        body::Body,
        http::{header, StatusCode},
        response::Response,
        routing::get,
        Router,
    };
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::sync::Arc;
    use tempfile::tempdir;
    use tokio::net::TcpListener;
    use tokio::sync::{Mutex, Notify, RwLock};

    fn create_test_tar_gz_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let gz = GzEncoder::new(&mut buf, Compression::default());
            let mut builder = tar::Builder::new(gz);
            for (name, data) in entries {
                let mut header = tar::Header::new_gnu();
                header.set_size(data.len() as u64);
                header.set_mode(0o644);
                header.set_cksum();
                builder.append_data(&mut header, *name, *data).unwrap();
            }
            builder.into_inner().unwrap().finish().unwrap();
        }
        buf
    }

    fn make_test_state(base: &Path) -> AppState {
        let data_dir = base.join("data");
        let cfg_dir = base.join("cfg");
        let builtin_dir = base.join("builtin");
        fs::create_dir_all(&builtin_dir).unwrap();
        fs::write(builtin_dir.join("index.html"), b"builtin").unwrap();
        fs::write(builtin_dir.join("r.wasm"), b"wasm").unwrap();
        fs::write(
            builtin_dir.join("bundle-meta.json"),
            br#"{"version":"0.9.2","rhwpVersion":"0.9.2"}"#,
        )
        .unwrap();

        AppState {
            shell_version: "0.1.0".to_string(),
            session_token: generate_session_token(),
            server_port: RwLock::new(45678),
            app_data_dir: data_dir,
            app_config_dir: cfg_dir,
            builtin_bundle_dir: builtin_dir.clone(),
            fonts_dir: base.join("fonts"),
            templates_dir: base.join("templates"),
            active_bundle_dir: Arc::new(RwLock::new(builtin_dir)),
            bundle_info: Arc::new(RwLock::new(ActiveBundleInfo {
                version: "0.9.2".to_string(),
                source: "builtin".to_string(),
                previous_version: None,
                last_checked_at: None,
                needs_health_check: false,
            })),
            settings: Arc::new(RwLock::new(Default::default())),
            recent_files: Arc::new(RwLock::new(Vec::new())),
            initial_files: Arc::new(Mutex::new(Vec::new())),
            update_lock: Arc::new(tokio::sync::Mutex::new(())),
            shell_update_lock: Arc::new(tokio::sync::Mutex::new(())),
            settings_notify: Arc::new(Notify::new()),
        }
    }

    #[test]
    fn test_validate_remote_url_and_version_segment() {
        assert!(validate_remote_url(
            "https://github.com/org/repo/releases/download/v1/bundle.tar.gz",
            false
        )
        .is_ok());
        assert!(
            validate_remote_url("https://objects.githubusercontent.com/some/path", false).is_ok()
        );
        assert!(validate_remote_url("http://github.com/org/repo", false).is_err());
        assert!(validate_remote_url("https://evil.example.com/bundle.tar.gz", false).is_err());
        assert!(validate_remote_url("http://127.0.0.1:8080/manifest.json", false).is_err());
        assert!(validate_remote_url("http://127.0.0.1:8080/manifest.json", true).is_ok());

        assert!(validate_version_segment("0.10.0").is_ok());
        assert!(validate_version_segment("../0.10.0").is_err());
        assert!(validate_version_segment("0.10.0/evil").is_err());
    }

    #[test]
    fn test_sha256_verification() {
        let data = b"hello open-hwp";
        let expected = hex::encode(Sha256::digest(data));
        assert!(verify_sha256_hex(data, &expected.to_uppercase()));
        assert!(!verify_sha256_hex(b"tampered", &expected));
    }

    #[test]
    fn test_zip_slip_and_symlink_blocked() {
        let tmp = tempdir().unwrap();

        let bad_tar = tmp.path().join("bad.tar.gz");
        {
            let f = File::create(&bad_tar).unwrap();
            let gz = GzEncoder::new(f, Compression::default());
            let mut builder = tar::Builder::new(gz);
            let data = b"pwned";
            let mut header = tar::Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o644);
            let name_bytes = b"../evil.txt";
            header.as_gnu_mut().unwrap().name[..name_bytes.len()].copy_from_slice(name_bytes);
            header.set_cksum();
            builder.append(&header, &data[..]).unwrap();
            builder.into_inner().unwrap().finish().unwrap();
        }
        let dest = tmp.path().join("out_bad");
        assert!(extract_tar_gz_safe(&bad_tar, &dest).is_err());
        assert!(!tmp.path().join("evil.txt").exists());

        let sym_tar = tmp.path().join("sym.tar.gz");
        {
            let f = File::create(&sym_tar).unwrap();
            let gz = GzEncoder::new(f, Compression::default());
            let mut builder = tar::Builder::new(gz);
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            header.set_mode(0o777);
            builder
                .append_link(&mut header, "link_to_etc", "/etc/passwd")
                .unwrap();
            builder.into_inner().unwrap().finish().unwrap();
        }
        assert!(extract_tar_gz_safe(&sym_tar, &tmp.path().join("out_sym")).is_err());

        let good_tar = tmp.path().join("good.tar.gz");
        fs::write(
            &good_tar,
            create_test_tar_gz_bytes(&[
                ("index.html", b"<html></html>"),
                ("rhwp_bg.wasm", b"\x00asm\x01\x00\x00\x00"),
                (
                    "bundle-meta.json",
                    br#"{"version":"0.10.0","rhwpVersion":"0.10.0"}"#,
                ),
            ]),
        )
        .unwrap();
        let good_dest = tmp.path().join("out_good");
        extract_tar_gz_safe(&good_tar, &good_dest).unwrap();
        assert!(good_dest.join("index.html").is_file());
    }

    #[test]
    fn test_version_compat_and_cleanup() {
        assert_eq!(
            check_version_compatibility("0.10.0", "0.9.2", "0.1.0", "0.1.0", &[]).unwrap(),
            "update-available"
        );
        assert_eq!(
            check_version_compatibility("0.9.2", "0.9.2", "0.1.0", "0.1.0", &[]).unwrap(),
            "up-to-date"
        );
        assert_eq!(
            check_version_compatibility("1.0.0", "0.9.2", "2.0.0", "0.1.0", &[]).unwrap(),
            "shell-upgrade-required"
        );
        assert_eq!(
            check_version_compatibility(
                "0.10.0",
                "0.9.2",
                "0.1.0",
                "0.1.0",
                &["0.10.0".to_string()]
            )
            .unwrap(),
            "blocked"
        );

        let tmp = tempdir().unwrap();
        let rel = tmp.path().join("releases");
        let stg = tmp.path().join("staging");
        fs::create_dir_all(rel.join("0.8.0")).unwrap();
        fs::create_dir_all(rel.join("0.9.2")).unwrap();
        fs::create_dir_all(rel.join("0.10.0")).unwrap();
        fs::create_dir_all(&stg).unwrap();
        fs::write(stg.join("leftover.tar.gz"), b"junk").unwrap();

        cleanup_old_releases(&rel, Some("0.10.0"), Some("0.9.2"), None);
        assert!(!rel.join("0.8.0").exists());
        assert!(rel.join("0.9.2").exists());
        assert!(rel.join("0.10.0").exists());
        assert!(!stg.join("leftover.tar.gz").exists());
    }

    #[tokio::test]
    async fn test_http_update_check_pipeline_success_tampered_and_shell_upgrade() {
        let archive_bytes = Arc::new(create_test_tar_gz_bytes(&[
            ("index.html", b"<html>v0.10.0</html>"),
            ("rhwp_bg.wasm", b"\x00asm\x01\x00\x00\x00"),
            (
                "bundle-meta.json",
                br#"{"version":"0.10.0","rhwpVersion":"0.10.0"}"#,
            ),
        ]));
        let good_sha = hex::encode(Sha256::digest(&*archive_bytes));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let base_url = format!("http://127.0.0.1:{}", port);

        let archive_clone = archive_bytes.clone();
        let good_sha_clone = good_sha.clone();
        let base_clone = base_url.clone();

        let router = Router::new()
            .route(
                "/bundle.tar.gz",
                get(move || {
                    let bytes = archive_clone.clone();
                    async move {
                        Response::builder()
                            .status(StatusCode::OK)
                            .header(header::CONTENT_LENGTH, bytes.len())
                            .body(Body::from((*bytes).clone()))
                            .unwrap()
                    }
                }),
            )
            .route(
                "/manifest-good.json",
                get(move || {
                    let body = serde_json::json!({
                        "schemaVersion": 1,
                        "channel": "stable",
                        "latest": {
                            "version": "0.10.0",
                            "rhwpVersion": "0.10.0",
                            "minShellVersion": "0.1.0",
                            "downloadUrl": format!("{}/bundle.tar.gz", base_clone),
                            "sha256": good_sha_clone,
                            "sizeBytes": archive_bytes.len(),
                            "releaseNotes": "v0.10.0 test"
                        }
                    });
                    async move { axum::Json(body) }
                }),
            )
            .route(
                "/manifest-bad-sha.json",
                get({
                    let base = base_url.clone();
                    move || {
                        let body = serde_json::json!({
                            "schemaVersion": 1,
                            "channel": "stable",
                            "latest": {
                                "version": "0.11.0",
                                "rhwpVersion": "0.11.0",
                                "minShellVersion": "0.1.0",
                                "downloadUrl": format!("{}/bundle.tar.gz", base),
                                "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
                            }
                        });
                        async move { axum::Json(body) }
                    }
                }),
            )
            .route(
                "/manifest-shell-req.json",
                get({
                    let base = base_url.clone();
                    move || {
                        let body = serde_json::json!({
                            "schemaVersion": 1,
                            "channel": "stable",
                            "latest": {
                                "version": "2.0.0",
                                "rhwpVersion": "2.0.0",
                                "minShellVersion": "9.9.9",
                                "downloadUrl": format!("{}/bundle.tar.gz", base),
                                "sha256": good_sha
                            }
                        });
                        async move { axum::Json(body) }
                    }
                }),
            )
            .route(
                "/manifest-beta.json",
                get({
                    let base = base_url.clone();
                    move || {
                        let body = serde_json::json!({
                            "schemaVersion": 1,
                            "channel": "beta",
                            "latest": {
                                "version": "0.12.0",
                                "rhwpVersion": "0.12.0",
                                "minShellVersion": "0.1.0",
                                "downloadUrl": format!("{}/bundle.tar.gz", base),
                                "sha256": "0000"
                            }
                        });
                        async move { axum::Json(body) }
                    }
                }),
            );

        tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        let tmp = tempdir().unwrap();
        let state = make_test_state(tmp.path());

        // 1. Beta manifest skipped on stable channel
        let mut events = Vec::new();
        let res_beta = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest-beta.json", base_url)),
            Some(true),
            |ev| events.push(ev.state),
        )
        .await
        .unwrap();
        assert_eq!(res_beta.status, "up-to-date");

        // 2. Shell upgrade required
        events.clear();
        let res_shell = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest-shell-req.json", base_url)),
            Some(true),
            |ev| events.push(ev.state),
        )
        .await
        .unwrap();
        assert_eq!(res_shell.status, "shell-upgrade-required");
        assert!(events.contains(&"ShellUpgradeRequired".to_string()));

        // 3. Bad SHA-256 rejected and Failed emitted
        events.clear();
        let res_bad = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest-bad-sha.json", base_url)),
            Some(true),
            |ev| events.push(ev.state),
        )
        .await
        .unwrap();
        assert_eq!(res_bad.status, "failed");
        assert_eq!(events.last().unwrap(), "Failed");

        // 4. Valid bundle downloads, verifies, stages as pending_version, and emits ReadyToApply
        events.clear();
        let res_good = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest-good.json", base_url)),
            Some(true),
            |ev| events.push(ev.state),
        )
        .await
        .unwrap();
        assert_eq!(res_good.status, "ready-to-apply");
        assert_eq!(
            events,
            vec![
                "Checking",
                "Downloading",
                "Downloading",
                "Verifying",
                "Staging",
                "ReadyToApply"
            ]
        );

        let cur: CurrentBundleState = load_json_or_default(&state.current_json_path());
        assert_eq!(cur.pending_version.as_deref(), Some("0.10.0"));
        assert!(state.releases_dir().join("0.10.0/index.html").is_file());

        // 5. Re-checking while pending_version is already staged reuses staged bundle
        events.clear();
        let res_repeat = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest-good.json", base_url)),
            Some(true),
            |ev| events.push(ev.state),
        )
        .await
        .unwrap();
        assert_eq!(res_repeat.status, "ready-to-apply");
        assert_eq!(events, vec!["Checking", "ReadyToApply"]);

        // 6. On simulated next startup, resolve_initial_bundle promotes pending_version with needs_health_check=true
        let (boot_dir, boot_info) =
            resolve_initial_bundle(&state.bundles_dir(), &state.builtin_bundle_dir);
        assert_eq!(boot_info.version, "0.10.0");
        assert!(boot_info.needs_health_check);
        assert!(boot_dir.ends_with("0.10.0"));
    }

    #[tokio::test]
    async fn test_rollback_records_blocked_version_and_restores_previous() {
        let tmp = tempdir().unwrap();
        let state = make_test_state(tmp.path());
        let rel_prev = state.releases_dir().join("0.9.5");
        let rel_bad = state.releases_dir().join("0.10.0");
        fs::create_dir_all(&rel_prev).unwrap();
        fs::create_dir_all(&rel_bad).unwrap();

        fs::write(rel_prev.join("index.html"), b"prev").unwrap();
        fs::write(rel_prev.join("r.wasm"), b"wasm").unwrap();
        fs::write(
            rel_prev.join("bundle-meta.json"),
            br#"{"version":"0.9.5","rhwpVersion":"0.9.5"}"#,
        )
        .unwrap();

        {
            let mut dir = state.active_bundle_dir.write().await;
            *dir = rel_bad;
            let mut info = state.bundle_info.write().await;
            info.version = "0.10.0".to_string();
            info.source = "downloaded".to_string();
            info.previous_version = Some("0.9.5".to_string());
        }

        let cur = CurrentBundleState {
            active_version: "0.10.0".to_string(),
            previous_version: Some("0.9.5".to_string()),
            pending_version: None,
            needs_health_check: true,
            blocked_versions: Vec::new(),
            last_checked_at: None,
        };
        write_json_atomic(&state.current_json_path(), &cur).unwrap();

        let fb = rollback_bundle_impl(&state, Some("0.10.0".to_string()))
            .await
            .unwrap();
        assert_eq!(fb.bundle_version, "0.9.5");
        assert_eq!(fb.bundle_source, "downloaded");

        let updated_cur: CurrentBundleState = load_json_or_default(&state.current_json_path());
        assert_eq!(updated_cur.active_version, "0.9.5");
        assert!(!updated_cur.needs_health_check);
        assert!(updated_cur.blocked_versions.contains(&"0.10.0".to_string()));
    }

    #[tokio::test]
    async fn test_blocked_version_skips_auto_check_but_allows_manual_retry() {
        let archive_bytes = Arc::new(create_test_tar_gz_bytes(&[
            ("index.html", b"<html>v0.10.0</html>"),
            ("rhwp_bg.wasm", b"\x00asm\x01\x00\x00\x00"),
            (
                "bundle-meta.json",
                br#"{"version":"0.10.0","rhwpVersion":"0.10.0"}"#,
            ),
        ]));
        let good_sha = hex::encode(Sha256::digest(&*archive_bytes));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let base_url = format!("http://127.0.0.1:{}", port);

        let archive_clone = archive_bytes.clone();
        let good_sha_clone = good_sha.clone();
        let base_clone = base_url.clone();

        let router = Router::new()
            .route(
                "/bundle.tar.gz",
                get(move || {
                    let bytes = archive_clone.clone();
                    async move {
                        Response::builder()
                            .status(StatusCode::OK)
                            .header(header::CONTENT_LENGTH, bytes.len())
                            .body(Body::from((*bytes).clone()))
                            .unwrap()
                    }
                }),
            )
            .route(
                "/manifest.json",
                get(move || {
                    let body = serde_json::json!({
                        "schemaVersion": 1,
                        "channel": "stable",
                        "latest": {
                            "version": "0.10.0",
                            "rhwpVersion": "0.10.0",
                            "minShellVersion": "0.1.0",
                            "downloadUrl": format!("{}/bundle.tar.gz", base_clone),
                            "sha256": good_sha_clone,
                            "sizeBytes": archive_bytes.len()
                        }
                    });
                    async move { axum::Json(body) }
                }),
            );

        tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        let tmp = tempdir().unwrap();
        let state = make_test_state(tmp.path());
        let cur = CurrentBundleState {
            active_version: "0.9.1".to_string(),
            previous_version: None,
            pending_version: None,
            needs_health_check: false,
            blocked_versions: vec!["0.10.0".to_string()],
            last_checked_at: None,
        };
        write_json_atomic(&state.current_json_path(), &cur).unwrap();

        let auto_res = run_update_check_with_emitter(
            &state,
            false,
            Some(&format!("{}/manifest.json", base_url)),
            Some(true),
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(auto_res.status, "blocked");
        let after_auto: CurrentBundleState = load_json_or_default(&state.current_json_path());
        assert_eq!(after_auto.active_version, "");
        assert!(after_auto.blocked_versions.contains(&"0.10.0".to_string()));

        let manual_res = run_update_check_with_emitter(
            &state,
            true,
            Some(&format!("{}/manifest.json", base_url)),
            Some(true),
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(manual_res.status, "ready-to-apply");
        let after_manual: CurrentBundleState = load_json_or_default(&state.current_json_path());
        assert_eq!(after_manual.pending_version.as_deref(), Some("0.10.0"));
        assert!(!after_manual.blocked_versions.contains(&"0.10.0".to_string()));
    }
}
