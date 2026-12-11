import './styles/tokens.css';
import './styles/main.css';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { openUrl } from '@tauri-apps/plugin-opener';

import { InfoModal } from './components/InfoModal';
import { SettingsModal } from './components/SettingsModal';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { UnsavedModal } from './components/UnsavedModal';
import { UpdateBanner } from './components/UpdateBanner';
import { WelcomeView } from './components/WelcomeView';
import { buildCleanSessionSnapshot, normalizeAppSettings } from './state/sessionHelper';
import { TabManager } from './state/tabManager';
import { ThemeManager } from './state/themeManager';
import { UpdateController } from './state/updateController';
import type {
  AppSettings,
  BootstrapInfo,
  BundleSwitchResult,
  BundleUpdateStatusEvent,
  MenuActionPayload,
  OsOpenFilesPayload,
  RecentFileEntry,
  SessionState,
  ShellUpdateInfo,
  ShellUpdateStatusEvent,
  UpdateCheckResult,
} from './types/ipc';

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app root container missing');

  root.innerHTML = `
    <div class="app-shell">
      <div id="tab-bar-mount"></div>
      <div id="update-banner-mount" class="update-banner-slot"></div>
      <main class="viewport">
        <div id="welcome-mount"></div>
        <div id="editor-host" class="editor-host hidden"></div>
      </main>
      <div id="status-bar-mount"></div>
    </div>
  `;

  const tabBarMount = document.getElementById('tab-bar-mount')!;
  const updateBannerMount = document.getElementById('update-banner-mount')!;
  const welcomeMount = document.getElementById('welcome-mount')!;
  const editorHost = document.getElementById('editor-host')!;
  const statusBarMount = document.getElementById('status-bar-mount')!;

  const info: BootstrapInfo = await invoke<BootstrapInfo>('get_bootstrap_info');
  let currentSettings: AppSettings = normalizeAppSettings(info.settings);
  const themeManager = new ThemeManager(currentSettings.themeMode);
  let recentFiles: RecentFileEntry[] = await invoke<RecentFileEntry[]>('get_recent_files');
  let statusNotice: string | null = null;
  let statusNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let sessionSyncEnabled = false;

  const setTransientStatus = (msg: string) => {
    statusNotice = msg;
    if (statusNoticeTimer) clearTimeout(statusNoticeTimer);
    statusNoticeTimer = setTimeout(() => {
      statusNotice = null;
      renderAll();
    }, 4000);
    renderAll();
  };

  const unsavedModal = new UnsavedModal();
  const infoModal = new InfoModal();

  let updateController!: UpdateController;

  const tabManager = new TabManager({
    hostEl: editorHost,
    bundleUrl: info.bundleUrl,
    bundleVersion: info.bundleVersion,
    fontsBaseUrl: info.fontsBaseUrl,
    ipc: {
      readFileBytes: async (path) => {
        const arr = await invoke<number[]>('read_file_bytes', { path });
        return new Uint8Array(arr);
      },
      writeFileAtomic: async (path, bytes) => {
        await invoke('write_file_atomic', { path, bytes: Array.from(bytes) });
      },
      createBlankDocument: async (format) => {
        const arr = await invoke<number[]>('create_blank_document', { format });
        return new Uint8Array(arr);
      },
      saveFileDialog: async (defaultName, defaultFormat) =>
        invoke<string | null>('save_file_dialog', { defaultName, defaultFormat }),
      addRecentFile: async (path) => {
        recentFiles = await invoke<RecentFileEntry[]>('add_recent_file', { path });
        renderAll();
      },
    },
    onChange: () => {
      renderAll();
      scheduleSessionPersist();
    },
    onDirtyStateChanged: (hasDirty) => updateController?.onDirtyStateChanged(hasDirty),
    onStatusMessage: (msg) => setTransientStatus(msg),
  });

  const confirmDirtyBeforeShellInstall = async (): Promise<boolean> => {
    const dirtyTabs = tabManager.getDirtyTabs();
    if (dirtyTabs.length === 0) return true;
    const action = await unsavedModal.prompt(dirtyTabs, true);
    if (action === 'cancel') return false;
    if (action === 'save') {
      return tabManager.saveAllDirtyTabs();
    }
    return true;
  };

  let shellUpdateInFlight = false;
  const runInstallShellUpdate = async (): Promise<string> => {
    if (shellUpdateInFlight) {
      return '앱 본체 업데이트가 이미 진행 중입니다.';
    }
    const okToInstall = await confirmDirtyBeforeShellInstall();
    if (!okToInstall) {
      return '미저장 문서 보호를 위해 앱 업데이트 설치가 취소되었습니다.';
    }
    shellUpdateInFlight = true;
    try {
      const msg = await invoke<string>('install_shell_update');
      setTransientStatus(msg);
      return msg;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateBanner.render({ kind: 'failed', message: msg });
      return msg;
    } finally {
      shellUpdateInFlight = false;
    }
  };

  const updateBanner = new UpdateBanner(updateBannerMount, {
    onApplyNow: () => void updateController.applyNow(),
    onDismissLater: () => updateController.dismissLater(),
    onSaveAllAndApply: () => void updateController.saveAllAndApply(),
    onShowReleaseNotes: (version, notes) => infoModal.openReleaseNotes(version, notes),
    onInstallShellUpdate: async () => {
      if (shellUpdateInFlight) return;
      try {
        const res = await invoke<ShellUpdateInfo>('check_shell_update');
        if (res.available) {
          await runInstallShellUpdate();
        } else if (res.checkFailed) {
          updateBanner.render({ kind: 'failed', message: res.message });
        } else {
          setTransientStatus(res.message);
          if (res.releasePageUrl) {
            void openUrl(res.releasePageUrl).catch(() => {});
          }
        }
      } catch (err) {
        updateBanner.render({
          kind: 'failed',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    onRestartApp: async () => {
      const dirtyTabs = tabManager.getDirtyTabs();
      if (dirtyTabs.length > 0) {
        const action = await unsavedModal.prompt(dirtyTabs, true);
        if (action === 'cancel') return;
        if (action === 'save') {
          const savedAll = await tabManager.saveAllDirtyTabs();
          if (!savedAll) return;
        }
      }
      await persistSessionNow();
      await invoke('restart_app');
    },
    onOpenDownloadPage: (url) => {
      void openUrl(url).catch(() => {});
    },
    onCloseBanner: () => updateController.dismissBanner(),
  });

  async function notifyOsIfEnabled(title: string, body: string): Promise<void> {
    if (currentSettings.notifyMode !== 'banner_and_os') return;
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      if (granted) {
        sendNotification({ title, body });
      }
    } catch {
      // OS notification failure should never interrupt editor workflow
    }
  }

  let settingsModal!: SettingsModal;

  function applySwitchedBundleInfo(res: BundleSwitchResult): void {
    info.bundleUrl = res.bundleUrl;
    info.bundleVersion = res.bundleVersion;
    info.bundleSource = res.bundleSource;
    info.previousVersion = res.previousVersion;
    tabManager.setBundleUrl(res.bundleUrl, res.bundleVersion);
    settingsModal?.updateBootstrapInfo(info);
    renderAll();
  }

  updateController = new UpdateController({
    hasDirtyTabs: () => tabManager.hasDirtyTabs(),
    saveAllDirtyTabs: () => tabManager.saveAllDirtyTabs(),
    switchToStagedBundle: (version) =>
      invoke<BundleSwitchResult>('switch_to_staged_bundle', { version }),
    markBundleVerified: () => invoke<void>('mark_bundle_verified'),
    rollbackBundle: (failedVersion) =>
      invoke<BundleSwitchResult>('rollback_bundle', { failedVersion: failedVersion ?? null }),
    resetToBuiltinBundle: () => invoke<BundleSwitchResult>('reset_to_builtin_bundle'),
    reloadTabsWithBundle: (bundleUrl, timeoutMs, newVersion) =>
      tabManager.reloadWithBundle(bundleUrl, timeoutMs, newVersion),
    onBannerChange: (view) => {
      updateBanner.render(view);
      renderAll();
    },
    onBundleSwitched: (res) => applySwitchedBundleInfo(res),
    onNotifyOs: notifyOsIfEnabled,
  });

  const handleOpenDialog = async () => {
    const paths = await invoke<string[]>('open_file_dialog');
    if (paths.length > 0) {
      await tabManager.openFiles(paths);
    }
  };

  const handleClearRecent = async () => {
    recentFiles = await invoke<RecentFileEntry[]>('clear_recent_files');
    renderAll();
  };

  const tabBar = new TabBar(tabBarMount, {
    onSelect: (tabId) => {
      void tabManager.activateTab(tabId);
    },
    onClose: (tabId) => {
      void tabManager.closeTab(tabId, (tabs) => unsavedModal.prompt(tabs, false));
    },
    onNewTab: () => {
      void tabManager.createBlankTab('hwpx');
    },
  });

  const welcomeView = new WelcomeView(welcomeMount, {
    onOpenFile: () => void handleOpenDialog(),
    onNewDocument: () => void tabManager.createBlankTab('hwpx'),
    onOpenRecent: (path) => void tabManager.openFiles([path]),
    onClearRecent: () => void handleClearRecent(),
    onDropPaths: (paths) => void tabManager.openFiles(paths),
  });

  settingsModal = new SettingsModal({
    onSaveSettings: async (next) => {
      const normalized = normalizeAppSettings(next);
      currentSettings = await invoke<AppSettings>('save_settings', { settings: normalized });
      info.settings = currentSettings;
      themeManager.setMode(currentSettings.themeMode);
      if (currentSettings.restoreSession === false) {
        void invoke('save_session', { session: { openFiles: [], activeFile: null } }).catch(() => {});
      } else {
        void persistSessionNow();
      }
    },
    onCheckUpdate: async () => {
      try {
        const res = await invoke<UpdateCheckResult>('check_bundle_update', { manual: true });
        const refreshed = await invoke<BootstrapInfo>('get_bootstrap_info');
        info.lastCheckedAt = refreshed.lastCheckedAt;
        settingsModal.updateBootstrapInfo(info);
        return res.message || '업데이트 확인을 완료했습니다.';
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    onCheckShellUpdate: async () => invoke<ShellUpdateInfo>('check_shell_update'),
    onInstallShellUpdate: () => runInstallShellUpdate(),
    onRollback: async () => {
      try {
        const failedVer = info.bundleSource === 'downloaded' ? info.bundleVersion : undefined;
        const res = await updateController.manualRollback(failedVer);
        return `이전 정상 버전(v${res.bundleVersion})으로 복구했습니다.`;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    onResetBuiltin: async () => {
      try {
        const res = await updateController.resetToBuiltin();
        return `내장 번들(v${res.bundleVersion})로 초기화했습니다.`;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    onClearRecent: handleClearRecent,
  });

  const statusBar = new StatusBar(statusBarMount, {
    onClickEngine: () => settingsModal.open(info, currentSettings, 'status'),
  });

  const currentWindow = getCurrentWindow();

  let sessionPersistTimer: ReturnType<typeof setTimeout> | null = null;
  async function persistSessionNow(): Promise<void> {
    if (!sessionSyncEnabled) return;
    if (currentSettings.restoreSession === false) return;
    const payload = buildCleanSessionSnapshot(
      tabManager.getTabs(),
      tabManager.getActiveTab()?.id ?? null
    );
    try {
      await invoke<SessionState>('save_session', { session: payload });
    } catch {
      // Session save error must not block editing
    }
  }

  function scheduleSessionPersist(): void {
    if (!sessionSyncEnabled || currentSettings.restoreSession === false) return;
    if (sessionPersistTimer) clearTimeout(sessionPersistTimer);
    sessionPersistTimer = setTimeout(() => {
      sessionPersistTimer = null;
      void persistSessionNow();
    }, 250);
  }

  const unlistenFns: Array<() => void> = [];

  if (typeof currentWindow.theme === 'function') {
    void currentWindow
      .theme()
      .then((t) => themeManager.setOsThemeHint(t))
      .catch(() => {});
  }
  if (typeof currentWindow.onThemeChanged === 'function') {
    void currentWindow
      .onThemeChanged(({ payload }) => {
        themeManager.setOsThemeHint(payload);
      })
      .then((unlisten) => unlistenFns.push(unlisten))
      .catch(() => {});
  }

  function renderAll(): void {
    const tabs = tabManager.getTabs();
    const activeTab = tabManager.getActiveTab();
    const hasTabs = tabs.length > 0;

    editorHost.classList.toggle('hidden', !hasTabs);
    tabBar.render(tabs, activeTab?.id ?? null);
    welcomeView.render(info.bundleVersion, recentFiles, !hasTabs);
    statusBar.render({
      activeTab,
      totalTabs: tabs.length,
      memory: tabManager.getMemorySummary(),
      bundleVersion: info.bundleVersion,
      updatePending: updateController.isPendingApply(),
      statusNotice,
    });

    const nextTitle = activeTab
      ? `${activeTab.fileName}${activeTab.isDirty ? ' *' : ''} — Open HWP`
      : 'Open HWP';
    document.title = nextTitle;
    void currentWindow.setTitle(nextTitle).catch(() => {});
  }

  let isQuitting = false;
  async function requestAppClose(): Promise<boolean> {
    if (isQuitting) return true;
    const dirtyTabs = tabManager.getDirtyTabs();
    if (dirtyTabs.length > 0) {
      const action = await unsavedModal.prompt(dirtyTabs, true);
      if (action === 'cancel') return false;
      if (action === 'save') {
        const savedAll = await tabManager.saveAllDirtyTabs();
        if (!savedAll) return false;
      }
    }
    isQuitting = true;
    if (sessionPersistTimer) {
      clearTimeout(sessionPersistTimer);
      sessionPersistTimer = null;
    }
    await persistSessionNow();
    for (const unlisten of unlistenFns) {
      unlisten();
    }
    themeManager.dispose();
    updateController.dispose();
    await currentWindow.destroy();
    return true;
  }

  await currentWindow.onCloseRequested(async (ev) => {
    if (isQuitting) return;
    ev.preventDefault();
    await requestAppClose();
  });

  await currentWindow.onDragDropEvent((ev) => {
    if (ev.payload.type === 'enter' || ev.payload.type === 'over') {
      if (tabManager.getTabs().length === 0) {
        welcomeView.setDragOver(true);
      }
    } else if (ev.payload.type === 'leave') {
      welcomeView.setDragOver(false);
    } else if (ev.payload.type === 'drop') {
      welcomeView.setDragOver(false);
      const docPaths = ev.payload.paths.filter((p) => /\.(hwp|hwpx)$/i.test(p));
      if (docPaths.length > 0) {
        void tabManager.openFiles(docPaths);
      }
    }
  });

  unlistenFns.push(
    await listen<OsOpenFilesPayload>('os-open-files', (ev) => {
      if (ev.payload?.paths?.length) {
        void tabManager.openFiles(ev.payload.paths);
      }
    })
  );

  unlistenFns.push(
    await listen<BundleUpdateStatusEvent>('bundle-update-status', (ev) => {
      updateController.handleBackendEvent(ev.payload);
    })
  );

  unlistenFns.push(
    await listen<ShellUpdateStatusEvent>('shell-update-status', (ev) => {
      const p = ev.payload;
      if (!p) return;
      const bundlePhase = updateController.getPhase();
      if (bundlePhase === 'CountdownApply' || bundlePhase === 'Reloading') {
        return;
      }
      if (p.state === 'Downloading') {
        updateBanner.render({
          kind: 'shell-updating',
          version: p.version || '',
          progress: p.progress,
          statusText: '업데이트를 다운로드하는 중...',
        });
      } else if (p.state === 'Installing') {
        updateBanner.render({
          kind: 'shell-updating',
          version: p.version || '',
          statusText: '업데이트를 설치하는 중...',
        });
      } else if (p.state === 'ReadyToRestart') {
        updateBanner.render({
          kind: 'shell-ready',
          version: p.version || '',
        });
      } else if (p.state === 'Failed' && p.error) {
        updateBanner.render({
          kind: 'failed',
          message: p.error,
        });
      }
    })
  );

  async function handleMenuAction(action: string, path?: string): Promise<void> {
    const active = tabManager.getActiveTab();
    if (action.startsWith('view:tab-')) {
      const idx = Number(action.slice('view:tab-'.length));
      if (idx >= 1 && idx <= 9) {
        await tabManager.activateTabByIndex(idx);
      }
      return;
    }
    if (action.startsWith('edit:')) {
      await tabManager.executeActiveEditCommand(action);
      return;
    }
    switch (action) {
      case 'file:new':
        await tabManager.createBlankTab('hwpx');
        break;
      case 'file:open':
        await handleOpenDialog();
        break;
      case 'file:open-recent':
        if (path) await tabManager.openFiles([path]);
        break;
      case 'file:clear-recent':
        await handleClearRecent();
        break;
      case 'file:save':
        if (active) await tabManager.saveTab(active.id, false);
        break;
      case 'file:save-as':
        if (active) await tabManager.saveTab(active.id, true);
        break;
      case 'file:print':
        await tabManager.printActiveTab();
        break;
      case 'file:close-tab':
        if (active) await tabManager.closeTab(active.id, (t) => unsavedModal.prompt(t, false));
        break;
      case 'file:quit':
        await requestAppClose();
        break;
      case 'view:next-tab':
        await tabManager.cycleTab(1);
        break;
      case 'view:prev-tab':
        await tabManager.cycleTab(-1);
        break;
      case 'view:zoom-in':
        await tabManager.adjustZoom(0.1);
        break;
      case 'view:zoom-out':
        await tabManager.adjustZoom(-0.1);
        break;
      case 'view:zoom-reset':
        await tabManager.adjustZoom(1, true);
        break;
      case 'engine:check-update': {
        try {
          const res = await invoke<UpdateCheckResult>('check_bundle_update', { manual: true });
          if (res.status === 'up-to-date' && res.message) {
            setTransientStatus(res.message);
          }
        } catch (err) {
          setTransientStatus(err instanceof Error ? err.message : String(err));
        }
        break;
      }
      case 'engine:settings':
        settingsModal.open(info, currentSettings, 'update');
        break;
      case 'help:licenses':
        infoModal.openLicenses();
        break;
      case 'help:about':
        infoModal.openAbout(info);
        break;
      default:
        break;
    }
  }

  unlistenFns.push(
    await listen<MenuActionPayload>('native-menu-action', (ev) => {
      void handleMenuAction(ev.payload.action, ev.payload.path);
    })
  );

  function dispatchShortcutKey(rawKey: string, shiftKey: boolean): boolean {
    const key = rawKey.toLowerCase();
    if (key === 'n') {
      void handleMenuAction('file:new');
    } else if (key === 'o') {
      void handleMenuAction('file:open');
    } else if (key === 's' && shiftKey) {
      void handleMenuAction('file:save-as');
    } else if (key === 's') {
      void handleMenuAction('file:save');
    } else if (key === 'p') {
      void handleMenuAction('file:print');
    } else if (key === 'w') {
      void handleMenuAction('file:close-tab');
    } else if (key === 'q') {
      void handleMenuAction('file:quit');
    } else if (key === ',') {
      void handleMenuAction('engine:settings');
    } else if (key === 'tab') {
      void tabManager.cycleTab(shiftKey ? -1 : 1);
    } else if (key === '=' || key === '+') {
      void handleMenuAction('view:zoom-in');
    } else if (key === '-') {
      void handleMenuAction('view:zoom-out');
    } else if (key === '0') {
      void handleMenuAction('view:zoom-reset');
    } else if (/^[1-9]$/.test(key)) {
      void tabManager.activateTabByIndex(Number(key));
    } else {
      return false;
    }
    return true;
  }

  window.addEventListener('keydown', (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;
    if (dispatchShortcutKey(ev.key, ev.shiftKey)) {
      ev.preventDefault();
    }
  });

  const bundleOrigin = new URL(info.bundleUrl).origin;
  const printHost = document.createElement('div');
  printHost.id = 'oh-print-host';
  printHost.className = 'print-host';
  document.body.appendChild(printHost);

  async function renderAndPrintDocument(title: string, stylesHtml: string, pagesHtml: string): Promise<void> {
    const parser = new DOMParser();
    const parsedStyles = parser.parseFromString(`<html><head>${stylesHtml}</head></html>`, 'text/html');
    const parsedPages = parser.parseFromString(`<html><body>${pagesHtml}</body></html>`, 'text/html');

    printHost.innerHTML = '';
    parsedStyles.querySelectorAll('style').forEach((styleEl) => {
      printHost.appendChild(document.importNode(styleEl, true));
    });
    parsedPages.querySelectorAll('.page').forEach((pageEl) => {
      printHost.appendChild(document.importNode(pageEl, true));
    });

    const prevTitle = document.title;
    if (title) document.title = title;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    try {
      await invoke('print_webview');
    } catch {
      window.print();
    } finally {
      document.title = prevTitle;
    }
  }

  window.addEventListener('message', (ev) => {
    if (!ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'open-hwp:shortcut') {
      dispatchShortcutKey(String(ev.data.key || ''), Boolean(ev.data.shiftKey));
    } else if (ev.data.type === 'open-hwp:print-html' && ev.origin === bundleOrigin) {
      void renderAndPrintDocument(
        String(ev.data.title || ''),
        String(ev.data.stylesHtml || ''),
        String(ev.data.pagesHtml || '')
      );
    }
  });

  renderAll();

  if (info.needsHealthCheck) {
    await updateController.verifyStartupBundle(info.bundleVersion, info.bundleUrl);
  }

  if (currentSettings.restoreSession !== false) {
    try {
      const session = await invoke<SessionState>('load_session');
      if (session?.openFiles?.length) {
        await tabManager.openFiles(session.openFiles);
        if (session.activeFile && info.initialFiles.length === 0) {
          await tabManager.activateTabByPath(session.activeFile);
        }
      }
    } catch {
      // Session restoration is best-effort on startup
    }
  }
  if (info.initialFiles.length > 0) {
    await tabManager.openFiles(info.initialFiles);
    await tabManager.activateTabByPath(info.initialFiles[info.initialFiles.length - 1]);
  }
  sessionSyncEnabled = true;
  await persistSessionNow();
}

void bootstrap().catch((err) => {
  console.error('[open-hwp] Bootstrap failed:', err);
});
