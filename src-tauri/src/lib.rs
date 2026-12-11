pub mod bundle_updater;
pub mod file_ops;
pub mod local_server;
pub mod menu;
pub mod shell_updater;
pub mod state;

use bundle_updater::{
    check_bundle_update, mark_bundle_verified, reset_to_builtin_bundle, rollback_bundle,
    switch_to_staged_bundle,
};

use file_ops::{
    add_recent_file, clear_recent_files, create_blank_document, extract_doc_paths_from_args,
    get_recent_files, load_session, normalize_recent_list, open_file_dialog, read_file_bytes,
    save_file_dialog, save_session, write_file_atomic,
};
use serde::Serialize;
use shell_updater::{check_shell_update, install_shell_update, restart_app};
use state::{
    generate_session_token, load_json_or_default, resolve_initial_bundle, write_json_atomic,
    AppSettings, AppState, BootstrapInfo, RecentFileEntry,
};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{Mutex, Notify, RwLock};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OsOpenFilesPayload {
    paths: Vec<String>,
}

fn resolve_resource_subdir(app: &AppHandle, sub: &str) -> PathBuf {
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("resources").join(sub);
        if candidate.exists() {
            return candidate;
        }
        let direct = res_dir.join(sub);
        if direct.exists() {
            return direct;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(sub)
}

#[tauri::command]
async fn get_bootstrap_info(state: State<'_, AppState>) -> Result<BootstrapInfo, String> {
    let bundle_url = state.bundle_url().await;
    let fonts_base_url = state.fonts_base_url().await;
    let bundle_info = state.bundle_info.read().await.clone();
    let settings = state.settings.read().await.clone();
    let initial_files = {
        let mut guard = state.initial_files.lock().await;
        std::mem::take(&mut *guard)
    };

    Ok(BootstrapInfo {
        shell_version: state.shell_version.clone(),
        bundle_version: bundle_info.version,
        bundle_source: bundle_info.source,
        bundle_url,
        fonts_base_url,
        initial_files,
        settings,
        previous_version: bundle_info.previous_version,
        last_checked_at: bundle_info.last_checked_at,
        needs_health_check: bundle_info.needs_health_check,
    })
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    Ok(state.settings.read().await.clone())
}

#[tauri::command]
async fn save_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    write_json_atomic(&state.settings_path(), &settings)?;
    {
        let mut guard = state.settings.write().await;
        *guard = settings.clone();
    }
    state.settings_notify.notify_one();
    Ok(settings)
}

#[tauri::command]
fn print_webview(webview: tauri::WebviewWindow) -> Result<(), String> {
    webview.print().map_err(|e| format!("Print failed: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let cli_args: Vec<String> = std::env::args().collect();
    let initial_cli_files = extract_doc_paths_from_args(&cli_args, None);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let cwd_path = PathBuf::from(cwd);
            let paths = extract_doc_paths_from_args(&argv, Some(&cwd_path));
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            if !paths.is_empty() {
                let _ = app.emit("os-open-files", OsOpenFilesPayload { paths });
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let handle = app.handle();
            let app_data_dir = handle
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("open-hwp"));
            let app_config_dir = handle
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| app_data_dir.clone());

            std::fs::create_dir_all(&app_data_dir)?;
            std::fs::create_dir_all(&app_config_dir)?;

            let builtin_bundle_dir = resolve_resource_subdir(handle, "builtin-bundle");
            let fonts_dir = resolve_resource_subdir(handle, "fonts");
            let templates_dir = resolve_resource_subdir(handle, "templates");

            let bundles_dir = app_data_dir.join("bundles");
            std::fs::create_dir_all(bundles_dir.join("releases"))?;
            std::fs::create_dir_all(bundles_dir.join("staging"))?;

            let (initial_bundle_dir, initial_bundle_info) =
                resolve_initial_bundle(&bundles_dir, &builtin_bundle_dir);

            let settings: AppSettings = load_json_or_default(&app_config_dir.join("settings.json"));
            let mut recent_files: Vec<RecentFileEntry> =
                load_json_or_default(&app_data_dir.join("recent-files.json"));
            normalize_recent_list(&mut recent_files);

            let session_token = generate_session_token();
            let active_bundle_dir = Arc::new(RwLock::new(initial_bundle_dir));

            let port = tauri::async_runtime::block_on(local_server::start(
                session_token.clone(),
                active_bundle_dir.clone(),
                fonts_dir.clone(),
            ))
            .map_err(std::io::Error::other)?;

            tracing::info!(
                "Local bundle server started on 127.0.0.1:{} (bundle v{}, {})",
                port,
                initial_bundle_info.version,
                initial_bundle_info.source
            );

            let native_menu = menu::build_native_menu(handle, &recent_files)?;
            app.set_menu(native_menu)?;
            app.on_menu_event(|app_handle, event| {
                menu::handle_menu_event(app_handle, event.id().as_ref());
            });

            let app_state = AppState {
                shell_version: env!("CARGO_PKG_VERSION").to_string(),
                session_token,
                server_port: RwLock::new(port),
                app_data_dir,
                app_config_dir,
                builtin_bundle_dir,
                fonts_dir,
                templates_dir,
                active_bundle_dir,
                bundle_info: Arc::new(RwLock::new(initial_bundle_info)),
                settings: Arc::new(RwLock::new(settings)),
                recent_files: Arc::new(RwLock::new(recent_files)),
                initial_files: Arc::new(Mutex::new(initial_cli_files.clone())),
                update_lock: Arc::new(tokio::sync::Mutex::new(())),
                shell_update_lock: Arc::new(tokio::sync::Mutex::new(())),
                settings_notify: Arc::new(Notify::new()),
            };

            app.manage(app_state);
            bundle_updater::spawn_background_checker(handle.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_info,
            get_settings,
            save_settings,
            open_file_dialog,
            save_file_dialog,
            read_file_bytes,
            write_file_atomic,
            create_blank_document,
            get_recent_files,
            add_recent_file,
            clear_recent_files,
            load_session,
            save_session,
            check_bundle_update,
            switch_to_staged_bundle,
            mark_bundle_verified,
            rollback_bundle,
            reset_to_builtin_bundle,
            check_shell_update,
            install_shell_update,
            restart_app,
            print_webview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open HWP");
}
