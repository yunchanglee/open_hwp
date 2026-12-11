use crate::state::RecentFileEntry;
use serde::Serialize;
use tauri::menu::{
    Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuActionPayload {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

pub struct RecentMenuState<R: Runtime> {
    pub submenu: Submenu<R>,
}

pub fn build_native_menu<R: Runtime>(
    app: &AppHandle<R>,
    recent_files: &[RecentFileEntry],
) -> tauri::Result<Menu<R>> {
    let recent_submenu = build_recent_submenu(app, recent_files)?;
    app.manage(RecentMenuState {
        submenu: recent_submenu.clone(),
    });

    let file_menu = SubmenuBuilder::new(app, "파일(F)")
        .item(
            &MenuItemBuilder::with_id("file:new", "새 문서")
                .accelerator("CmdOrCtrl+N")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("file:open", "열기...")
                .accelerator("CmdOrCtrl+O")
                .build(app)?,
        )
        .item(&recent_submenu)
        .separator()
        .item(
            &MenuItemBuilder::with_id("file:save", "저장")
                .accelerator("CmdOrCtrl+S")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("file:save-as", "다른 이름으로 저장...")
                .accelerator("CmdOrCtrl+Shift+S")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("file:print", "인쇄 / PDF 저장...")
                .accelerator("CmdOrCtrl+P")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("file:close-tab", "탭 닫기")
                .accelerator("CmdOrCtrl+W")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("file:quit", "종료")
                .accelerator("CmdOrCtrl+Q")
                .build(app)?,
        )
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "편집(E)")
        .item(&MenuItemBuilder::with_id("edit:undo", "실행 취소 (Ctrl+Z)").build(app)?)
        .item(&MenuItemBuilder::with_id("edit:redo", "다시 실행 (Ctrl+Shift+Z)").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("edit:cut", "잘라내기 (Ctrl+X)").build(app)?)
        .item(&MenuItemBuilder::with_id("edit:copy", "복사 (Ctrl+C)").build(app)?)
        .item(&MenuItemBuilder::with_id("edit:paste", "붙이기 (Ctrl+V)").build(app)?)
        .item(&MenuItemBuilder::with_id("edit:select-all", "모두 선택 (Ctrl+A)").build(app)?)
        .build()?;

    let mut tab_jump_sub = SubmenuBuilder::new(app, "탭 바로가기");
    for idx in 1..=9 {
        tab_jump_sub = tab_jump_sub.item(
            &MenuItemBuilder::with_id(format!("view:tab-{}", idx), format!("{}번 탭", idx))
                .accelerator(format!("CmdOrCtrl+{}", idx))
                .build(app)?,
        );
    }
    let tab_jump_submenu = tab_jump_sub.build()?;

    let view_menu = SubmenuBuilder::new(app, "보기(V)")
        .item(
            &MenuItemBuilder::with_id("view:next-tab", "다음 탭")
                .accelerator("Ctrl+Tab")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("view:prev-tab", "이전 탭")
                .accelerator("Ctrl+Shift+Tab")
                .build(app)?,
        )
        .item(&tab_jump_submenu)
        .separator()
        .item(
            &MenuItemBuilder::with_id("view:zoom-in", "확대")
                .accelerator("CmdOrCtrl+=")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("view:zoom-out", "축소")
                .accelerator("CmdOrCtrl+-")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("view:zoom-reset", "기본 크기")
                .accelerator("CmdOrCtrl+0")
                .build(app)?,
        )
        .build()?;

    let engine_menu = SubmenuBuilder::new(app, "엔진(R)")
        .item(
            &MenuItemBuilder::with_id("engine:check-update", "rhwp 엔진 업데이트 확인")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("engine:settings", "설정...")
                .accelerator("CmdOrCtrl+,")
                .build(app)?,
        )
        .build()?;

    let help_menu = SubmenuBuilder::new(app, "도움말(H)")
        .item(&MenuItemBuilder::with_id("help:licenses", "오픈소스 라이선스").build(app)?)
        .item(&MenuItemBuilder::with_id("help:about", "Open HWP 정보").build(app)?)
        .build()?;

    MenuBuilder::new(app)
        .items(&[&file_menu, &edit_menu, &view_menu, &engine_menu, &help_menu])
        .build()
}

fn build_recent_submenu<R: Runtime>(
    app: &AppHandle<R>,
    recent_files: &[RecentFileEntry],
) -> tauri::Result<Submenu<R>> {
    let mut sub = SubmenuBuilder::new(app, "최근 연 파일");
    if recent_files.is_empty() {
        sub = sub.item(
            &MenuItemBuilder::with_id("file:recent-empty", "(최근 연 파일 없음)")
                .enabled(false)
                .build(app)?,
        );
    } else {
        for (idx, entry) in recent_files.iter().take(10).enumerate() {
            let label = format!("{} — {}", entry.name, entry.path);
            let id = format!("file:recent-open:{}", idx);
            sub = sub.item(
                &MenuItemBuilder::with_id(id, label)
                    .enabled(entry.exists)
                    .build(app)?,
            );
        }
        sub = sub
            .separator()
            .item(&MenuItemBuilder::with_id("file:clear-recent", "목록 비우기").build(app)?);
    }
    sub.build()
}

pub fn refresh_recent_menu<R: Runtime>(
    app: &AppHandle<R>,
    recent_files: &[RecentFileEntry],
) -> tauri::Result<()> {
    let Some(state) = app.try_state::<RecentMenuState<R>>() else {
        return Ok(());
    };
    while let Ok(Some(item)) = state.submenu.remove_at(0) {
        let _ = item;
    }
    if recent_files.is_empty() {
        let empty = MenuItemBuilder::with_id("file:recent-empty", "(최근 연 파일 없음)")
            .enabled(false)
            .build(app)?;
        state.submenu.append(&empty)?;
    } else {
        for (idx, entry) in recent_files.iter().take(10).enumerate() {
            let label = format!("{} — {}", entry.name, entry.path);
            let id = format!("file:recent-open:{}", idx);
            let item = MenuItemBuilder::with_id(id, label)
                .enabled(entry.exists)
                .build(app)?;
            state.submenu.append(&item)?;
        }
        let sep = PredefinedMenuItem::separator(app)?;
        let clear = MenuItemBuilder::with_id("file:clear-recent", "목록 비우기").build(app)?;
        state.submenu.append(&sep)?;
        state.submenu.append(&clear)?;
    }
    Ok(())
}

pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, menu_id: &str) {
    if let Some(idx_str) = menu_id.strip_prefix("file:recent-open:") {
        if let Ok(idx) = idx_str.parse::<usize>() {
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let state = app_handle.state::<crate::state::AppState>();
                let path = {
                    let guard = state.recent_files.read().await;
                    guard.get(idx).map(|e| e.path.clone())
                };
                if let Some(p) = path {
                    let _ = app_handle.emit(
                        "native-menu-action",
                        MenuActionPayload {
                            action: "file:open-recent".to_string(),
                            path: Some(p),
                        },
                    );
                }
            });
        }
        return;
    }

    let _ = app.emit(
        "native-menu-action",
        MenuActionPayload {
            action: menu_id.to_string(),
            path: None,
        },
    );
}
