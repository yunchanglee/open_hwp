use crate::state::AppState;
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

const COMPILE_SHELL_UPDATER_URL: Option<&str> = option_env!("OPEN_HWP_SHELL_UPDATER_URL");
const COMPILE_SHELL_RELEASES_URL: Option<&str> = option_env!("OPEN_HWP_SHELL_RELEASES_URL");
const DEFAULT_SHELL_RELEASES_PAGE: &str = "https://github.com/yunchanglee/open_hwp/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellUpdateInfo {
    pub available: bool,
    pub check_failed: bool,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_page_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellUpdateStatusEvent {
    pub state: String, // "Checking" | "Downloading" | "Installing" | "ReadyToRestart" | "Failed"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn emit_shell_status(app: &AppHandle, event: ShellUpdateStatusEvent) {
    let _ = app.emit("shell-update-status", event);
}

pub fn resolve_shell_releases_url() -> String {
    if let Ok(custom) = std::env::var("OPEN_HWP_SHELL_RELEASES_URL") {
        let trimmed = custom.trim();
        if trimmed.starts_with("https://") {
            return trimmed.to_string();
        }
    }
    if let Some(compiled) = COMPILE_SHELL_RELEASES_URL {
        let trimmed = compiled.trim();
        if trimmed.starts_with("https://") {
            return trimmed.to_string();
        }
    }
    DEFAULT_SHELL_RELEASES_PAGE.to_string()
}

pub fn parse_override_endpoint(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("Invalid updater endpoint: {}", e))?;
    if parsed.scheme() == "https" {
        return Ok(parsed);
    }
    Err("Shell updater endpoint must use HTTPS".to_string())
}

fn resolve_override_endpoint() -> Result<Option<Url>, String> {
    if let Ok(runtime) = std::env::var("OPEN_HWP_SHELL_UPDATER_URL") {
        let trimmed = runtime.trim();
        if !trimmed.is_empty() {
            return parse_override_endpoint(trimmed).map(Some);
        }
    }
    if let Some(compiled) = COMPILE_SHELL_UPDATER_URL {
        let trimmed = compiled.trim();
        if !trimmed.is_empty() {
            return parse_override_endpoint(trimmed).map(Some);
        }
    }
    Ok(None)
}

fn build_shell_updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    let mut builder = app.updater_builder().timeout(Duration::from_secs(20));
    if let Some(url) = resolve_override_endpoint()? {
        builder = builder
            .endpoints(vec![url])
            .map_err(|e| format!("Failed to configure shell updater endpoint: {}", e))?;
    }
    builder
        .build()
        .map_err(|e| format!("Failed to build shell updater: {}", e))
}

#[tauri::command]
pub async fn check_shell_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ShellUpdateInfo, String> {
    let _guard = state.shell_update_lock.lock().await;
    let current_version = state.shell_version.clone();
    emit_shell_status(
        &app,
        ShellUpdateStatusEvent {
            state: "Checking".to_string(),
            version: None,
            progress: None,
            error: None,
        },
    );

    let updater = match build_shell_updater(&app) {
        Ok(u) => u,
        Err(err) => {
            emit_shell_status(
                &app,
                ShellUpdateStatusEvent {
                    state: "Failed".to_string(),
                    version: None,
                    progress: None,
                    error: Some(err.clone()),
                },
            );
            return Err(err);
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let notes = update.body.clone();
            Ok(ShellUpdateInfo {
                available: true,
                check_failed: false,
                current_version,
                version: Some(version.clone()),
                notes,
                release_page_url: Some(resolve_shell_releases_url()),
                message: format!(
                    "Open HWP v{} 업데이트가 준비되었습니다. 지금 설치할 수 있습니다.",
                    version
                ),
            })
        }
        Ok(None) => Ok(ShellUpdateInfo {
            available: false,
            check_failed: false,
            current_version: current_version.clone(),
            version: None,
            notes: None,
            release_page_url: Some(resolve_shell_releases_url()),
            message: format!("현재 최신 앱 본체(v{})를 사용 중입니다.", current_version),
        }),
        Err(err) => {
            let msg = format!("앱 본체 업데이트 확인에 실패했습니다: {}", err);
            tracing::warn!("Shell update check failed: {}", err);
            emit_shell_status(
                &app,
                ShellUpdateStatusEvent {
                    state: "Failed".to_string(),
                    version: None,
                    progress: None,
                    error: Some(msg.clone()),
                },
            );
            Ok(ShellUpdateInfo {
                available: false,
                check_failed: true,
                current_version,
                version: None,
                notes: None,
                release_page_url: None,
                message: msg,
            })
        }
    }
}

#[tauri::command]
pub async fn install_shell_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let _guard = state.shell_update_lock.lock().await;
    let updater = build_shell_updater(&app)?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("앱 본체 업데이트 정보를 가져오지 못했습니다: {}", e))?;

    let Some(update) = update else {
        return Ok("이미 최신 Open HWP 버전을 사용 중입니다.".to_string());
    };

    let target_version = update.version.clone();
    emit_shell_status(
        &app,
        ShellUpdateStatusEvent {
            state: "Downloading".to_string(),
            version: Some(target_version.clone()),
            progress: Some(0),
            error: None,
        },
    );

    let mut downloaded: u64 = 0;
    let app_for_progress = app.clone();
    let ver_for_progress = target_version.clone();
    let app_for_finish = app.clone();
    let ver_for_finish = target_version.clone();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let pct = content_len
                    .filter(|&total| total > 0)
                    .map(|total| ((downloaded.saturating_mul(100)) / total).min(100) as u8);
                emit_shell_status(
                    &app_for_progress,
                    ShellUpdateStatusEvent {
                        state: "Downloading".to_string(),
                        version: Some(ver_for_progress.clone()),
                        progress: pct,
                        error: None,
                    },
                );
            },
            move || {
                emit_shell_status(
                    &app_for_finish,
                    ShellUpdateStatusEvent {
                        state: "Installing".to_string(),
                        version: Some(ver_for_finish.clone()),
                        progress: Some(100),
                        error: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("앱 본체 업데이트 설치에 실패했습니다: {}", e))?;

    emit_shell_status(
        &app,
        ShellUpdateStatusEvent {
            state: "ReadyToRestart".to_string(),
            version: Some(target_version.clone()),
            progress: Some(100),
            error: None,
        },
    );

    Ok(format!(
        "Open HWP v{} 설치가 완료되었습니다. 앱을 재시작하면 새 버전이 적용됩니다.",
        target_version
    ))
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_override_endpoint_security() {
        assert!(parse_override_endpoint(
            "https://github.com/yunchanglee/open_hwp/releases/latest/download/latest.json",
        )
        .is_ok());

        assert!(parse_override_endpoint("http://example.com/latest.json").is_err());
        assert!(parse_override_endpoint("http://127.0.0.1:9090/latest.json").is_err());
        assert!(parse_override_endpoint("not-a-url").is_err());
    }
}
