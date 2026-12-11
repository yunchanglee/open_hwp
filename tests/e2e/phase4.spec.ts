import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ROOT_DIR = resolve(process.cwd());
const BUNDLE_DIR = join(ROOT_DIR, 'src-tauri/resources/builtin-bundle');
const FONTS_DIR = join(ROOT_DIR, 'src-tauri/resources/fonts');
const BLANK_HWPX_PATH = join(ROOT_DIR, 'src-tauri/resources/templates/blank.hwpx');
const LOCAL_SERVER_RS = readFileSync(join(ROOT_DIR, 'src-tauri/src/local_server.rs'), 'utf8');
const ORIGIN_BRIDGE_SCRIPT =
  LOCAL_SERVER_RS.match(/const ORIGIN_BRIDGE_SCRIPT: &str = r#"(.*?)"#;/s)?.[1] ?? '';
const UI_SCALE_STYLE =
  LOCAL_SERVER_RS.match(/const UI_SCALE_STYLE: &str = r#"(.*?)"#;/s)?.[1] ?? '';
const PRINT_BRIDGE_SCRIPT =
  LOCAL_SERVER_RS.match(/const PRINT_BRIDGE_SCRIPT: &str = r#"(.*?)"#;/s)?.[1] ?? '';
const TEST_TOKEN = 'e2e-phase4-token';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

let server: Server;
let serverPort = 0;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    const bundlePrefix = `/${TEST_TOKEN}/bundle/`;
    const fontsPrefix = `/${TEST_TOKEN}/fonts/`;

    let baseDir: string | null = null;
    let relPath = '';

    if (rawUrl === `/${TEST_TOKEN}/bundle` || rawUrl === bundlePrefix) {
      baseDir = BUNDLE_DIR;
      relPath = 'index.html';
    } else if (rawUrl.startsWith(bundlePrefix)) {
      baseDir = BUNDLE_DIR;
      relPath = rawUrl.slice(bundlePrefix.length);
    } else if (rawUrl.startsWith(fontsPrefix)) {
      baseDir = FONTS_DIR;
      relPath = rawUrl.slice(fontsPrefix.length);
    } else {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (relPath.includes('..') || relPath.includes('\\')) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const fp = join(baseDir, relPath);
      let bytes = readFileSync(fp);
      const cleanRel = relPath.replace(/^\.\//, '');
      if (cleanRel === 'index.html' && ORIGIN_BRIDGE_SCRIPT) {
        let html = bytes.toString('utf8').replace('<head>', `<head>\n${ORIGIN_BRIDGE_SCRIPT}`);
        if (UI_SCALE_STYLE) {
          html = html.replace('</head>', `${UI_SCALE_STYLE}\n</head>`);
        }
        bytes = Buffer.from(html);
      } else if (cleanRel === 'print.html' && PRINT_BRIDGE_SCRIPT) {
        bytes = Buffer.from(bytes.toString('utf8').replace('<head>', `<head>\n${PRINT_BRIDGE_SCRIPT}`));
      }
      res.writeHead(200, {
        'Content-Type': MIME_MAP[extname(fp).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolveListen();
    });
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolveClose) => {
    server.close(() => resolveClose());
  });
});

async function installPhase4TauriMock(
  page: Page,
  options: {
    initialFiles?: string[];
    sessionState?: { openFiles: string[]; activeFile: string | null };
    restoreSession?: boolean;
    themeMode?: 'system' | 'light' | 'dark';
    shellUpdateAvailable?: boolean;
  } = {}
): Promise<void> {
  const blankBytes = Array.from(readFileSync(BLANK_HWPX_PATH));
  const origin = `http://127.0.0.1:${serverPort}`;

  await page.addInitScript(
    ({ blank, baseOrigin, token, opts }) => {
      const listeners = new Map<string, Map<number, (event: unknown) => void>>();
      let nextListenerId = 1;

      let settings = {
        autoUpdate: true,
        checkIntervalHours: 6,
        notifyMode: 'banner_and_os',
        channel: 'stable',
        themeMode: opts.themeMode ?? 'system',
        restoreSession: opts.restoreSession ?? true,
      };
      let savedSession = opts.sessionState ?? { openFiles: [], activeFile: null };

      const w = window as unknown as Record<string, unknown>;
      w.__PHASE4_SAVED_SESSIONS__ = [];
      w.__PHASE4_INSTALL_CALLS__ = 0;
      w.__PHASE4_PRINT_CALLS__ = 0;

      const emitEvent = (eventName: string, payload: unknown) => {
        const map = listeners.get(eventName);
        if (!map) return;
        for (const fn of map.values()) {
          fn({ event: eventName, id: 0, payload });
        }
      };
      w.__EMIT_TAURI_EVENT__ = emitEvent;

      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (event: string, eventId: number) => {
          listeners.get(event)?.delete(eventId);
        },
      };

      w.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: 'main' },
          currentWebview: { windowLabel: 'main', label: 'main' },
        },
        transformCallback: (callback: (data: unknown) => void) => {
          const id = nextListenerId++;
          w[`__cb_${id}`] = callback;
          return id;
        },
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          switch (cmd) {
            case 'get_bootstrap_info':
              return {
                shellVersion: '0.1.0',
                bundleVersion: '0.9.2',
                bundleSource: 'builtin',
                bundleUrl: `${baseOrigin}/${token}/bundle/index.html`,
                fontsBaseUrl: `${baseOrigin}/${token}/fonts`,
                initialFiles: opts.initialFiles ?? [],
                settings,
                previousVersion: null,
                lastCheckedAt: null,
                needsHealthCheck: false,
              };
            case 'get_recent_files':
              return [];
            case 'add_recent_file':
              return [];
            case 'clear_recent_files':
              return [];
            case 'get_settings':
              return settings;
            case 'save_settings':
              settings = { ...settings, ...(args.settings as Record<string, unknown>) };
              return settings;
            case 'load_session':
              if (!settings.restoreSession) return { openFiles: [], activeFile: null };
              return savedSession;
            case 'save_session':
              savedSession = args.session as { openFiles: string[]; activeFile: string | null };
              (w.__PHASE4_SAVED_SESSIONS__ as unknown[]).push(savedSession);
              return savedSession;
            case 'create_blank_document':
              return [...blank];
            case 'read_file_bytes':
              return [...blank];
            case 'write_file_atomic':
              return null;
            case 'check_shell_update':
              return opts.shellUpdateAvailable
                ? {
                    available: true,
                    currentVersion: '0.1.0',
                    version: '0.2.0',
                    notes: 'Desktop shell v0.2.0 fixes',
                    releasePageUrl: 'https://github.com/openhwp/open_hwp/releases/latest',
                    message: 'Open HWP v0.2.0 업데이트가 준비되었습니다. 지금 설치할 수 있습니다.',
                  }
                : {
                    available: false,
                    currentVersion: '0.1.0',
                    releasePageUrl: 'https://github.com/openhwp/open_hwp/releases/latest',
                    message: '현재 최신 앱 본체(v0.1.0)를 사용 중입니다.',
                  };
            case 'install_shell_update': {
              w.__PHASE4_INSTALL_CALLS__ = Number(w.__PHASE4_INSTALL_CALLS__) + 1;
              emitEvent('shell-update-status', { state: 'Downloading', version: '0.2.0', progress: 45 });
              setTimeout(() => {
                emitEvent('shell-update-status', { state: 'Installing', version: '0.2.0', progress: 100 });
              }, 60);
              setTimeout(() => {
                emitEvent('shell-update-status', { state: 'ReadyToRestart', version: '0.2.0', progress: 100 });
              }, 140);
              return 'Open HWP v0.2.0 설치가 완료되었습니다. 앱을 재시작하면 새 버전이 적용됩니다.';
            }
            case 'plugin:event|listen': {
              const eventName = String(args.event || '');
              const handlerId = Number(args.handler || 0);
              const cb = w[`__cb_${handlerId}`] as (event: unknown) => void;
              if (!listeners.has(eventName)) listeners.set(eventName, new Map());
              listeners.get(eventName)!.set(handlerId, cb);
              return handlerId;
            }
            case 'plugin:event|unlisten': {
              const eventName = String(args.event || '');
              const eventId = Number(args.eventId || 0);
              listeners.get(eventName)?.delete(eventId);
              return null;
            }
            case 'plugin:window|theme':
              return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
            case 'plugin:window|listen':
              return 0;
            case 'plugin:window|set_title':
              return null;
            case 'print_webview':
              w.__PHASE4_PRINT_CALLS__ = Number(w.__PHASE4_PRINT_CALLS__) + 1;
              return null;
            default:
              return null;
          }
        },
      };
    },
    { blank: blankBytes, baseOrigin: origin, token: TEST_TOKEN, opts: options }
  );
}

test('Phase 4 E2E 1: OS Dark Mode auto-sync, manual theme switch & DESIGN_GUIDE dark tokens compliance', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await installPhase4TauriMock(page, { themeMode: 'system' });
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const darkTokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      bgApp: cs.getPropertyValue('--oh-bg-app').trim().toLowerCase(),
      bgSurface: cs.getPropertyValue('--oh-bg-surface').trim().toLowerCase(),
      brand: cs.getPropertyValue('--oh-brand').trim().toLowerCase(),
      onBrand: cs.getPropertyValue('--oh-on-brand').trim().toLowerCase(),
      textPrimary: cs.getPropertyValue('--oh-text-primary').trim().toLowerCase(),
    };
  });
  expect(darkTokens.bgApp).toBe('#0f172a');
  expect(darkTokens.bgSurface).toBe('#1e293b');
  expect(darkTokens.brand).toBe('#38bdf8');
  expect(darkTokens.onBrand).toBe('#0f172a');
  expect(darkTokens.textPrimary).toBe('#f8fafc');

  // Verify primary button renders dark text on light-sky accent for readable contrast
  const primaryBtnColors = await page.locator('[data-testid="welcome-open-btn"]').evaluate((el) => {
    const st = getComputedStyle(el);
    return { bg: st.backgroundColor, fg: st.color };
  });
  expect(primaryBtnColors.bg).toBe('rgb(56, 189, 248)');
  expect(primaryBtnColors.fg).toBe('rgb(15, 23, 42)');

  // Open Settings -> Fonts & General -> switch theme manually to light & back to dark
  await page.keyboard.press('Control+,');
  await page.locator('.snav-btn[data-stab="fonts"]').click();
  const themeSelect = page.getByTestId('setting-theme-mode');
  await expect(themeSelect).toHaveValue('system');
  await themeSelect.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await themeSelect.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('Phase 4 E2E 2: Clean session restore on startup & dirty draft exclusion', async ({ page }) => {
  await installPhase4TauriMock(page, {
    restoreSession: true,
    sessionState: {
      openFiles: ['/docs/alpha.hwpx', '/docs/beta.hwpx'],
      activeFile: '/docs/beta.hwpx',
    },
  });
  await page.goto('/');

  // Both restored tabs appear and beta.hwpx is active
  const tabs = page.locator('.tab-item');
  await expect(tabs).toHaveCount(2);
  await expect(page.locator('.tab-item.active')).toContainText('beta.hwpx');
  await expect(page.locator('.tab-item.active .tab-name')).toBeVisible();

  // Wait for both restored rhwp panes to finish loading
  await expect(page.locator('.editor-loading-overlay:not(.hidden)')).toHaveCount(0, {
    timeout: 15_000,
  });

  // Open a new unsaved blank document (which should be excluded from session.json)
  await page.locator('.tab-add').click();
  await expect(tabs).toHaveCount(3);
  await page.waitForTimeout(400);

  const savedSessions = await page.evaluate(
    () =>
      (window as unknown as {
        __PHASE4_SAVED_SESSIONS__: Array<{ openFiles: string[]; activeFile: string | null }>;
      }).__PHASE4_SAVED_SESSIONS__
  );
  const latest = savedSessions[savedSessions.length - 1];
  expect(latest.openFiles).toEqual(['/docs/alpha.hwpx', '/docs/beta.hwpx']);

  // Disable restoreSession in settings -> verifies session cleared
  await page.keyboard.press('Control+,');
  await page.locator('.snav-btn[data-stab="fonts"]').click();
  const restoreToggle = page.getByTestId('setting-restore-session');
  await expect(restoreToggle).toHaveAttribute('aria-checked', 'true');
  await restoreToggle.click();
  await expect(restoreToggle).toHaveAttribute('aria-checked', 'false');

  await page.waitForTimeout(150);
  const sessionsAfterToggle = await page.evaluate(
    () =>
      (window as unknown as {
        __PHASE4_SAVED_SESSIONS__: Array<{ openFiles: string[]; activeFile: string | null }>;
      }).__PHASE4_SAVED_SESSIONS__
  );
  const cleared = sessionsAfterToggle[sessionsAfterToggle.length - 1];
  expect(cleared.openFiles).toEqual([]);
});

test('Phase 4 E2E 3: Shell self-updater flow from ShellUpgradeRequired banner and SettingsModal', async ({
  page,
}) => {
  await installPhase4TauriMock(page, { shellUpdateAvailable: true });
  await page.goto('/');

  // 1. Trigger ShellUpgradeRequired from bundle-update-status -> install directly from banner
  await page.evaluate(() => {
    const emit = (window as unknown as { __EMIT_TAURI_EVENT__: (n: string, p: unknown) => void })
      .__EMIT_TAURI_EVENT__;
    emit('bundle-update-status', {
      state: 'ShellUpgradeRequired',
      version: '2.0.0',
      releasePageUrl: 'https://github.com/openhwp/open_hwp/releases/latest',
    });
  });

  const banner = page.getByTestId('update-banner');
  await expect(banner).toBeVisible();
  await expect(page.getByTestId('banner-install-shell')).toBeVisible();
  await page.getByTestId('banner-install-shell').click();

  await expect(banner).toContainText('Open HWP v0.2.0');
  await expect(banner).toContainText('앱을 재시작해 적용하세요.');
  await expect(page.getByTestId('banner-restart-app')).toBeVisible();

  // 2. Also check manual shell update flow inside SettingsModal -> Engine Status
  await page.keyboard.press('Control+,');
  await page.locator('.snav-btn[data-stab="status"]').click();
  await page.getByTestId('btn-check-shell-update').click();
  await expect(page.getByTestId('settings-status-msg')).toContainText('Open HWP v0.2.0 업데이트가 준비되었습니다');
  await expect(page.getByTestId('btn-install-shell-update')).toBeVisible();

  await page.getByTestId('btn-install-shell-update').click();
  await expect(page.getByTestId('settings-status-msg')).toContainText('설치가 완료되었습니다');

  const installCalls = await page.evaluate(
    () => (window as unknown as { __PHASE4_INSTALL_CALLS__: number }).__PHASE4_INSTALL_CALLS__
  );
  expect(installCalls).toBe(2);
});

test('Phase 4 E2E 4: initialFiles preserves saved session tabs & shell check failure avoids browser open', async ({
  page,
}) => {
  await installPhase4TauriMock(page, {
    restoreSession: true,
    sessionState: {
      openFiles: ['/docs/prev1.hwpx'],
      activeFile: '/docs/prev1.hwpx',
    },
    initialFiles: ['/docs/clicked.hwpx'],
    shellUpdateAvailable: false,
  });

  // Override check_shell_update to simulate offline failure (checkFailed: true)
  await page.addInitScript(() => {
    const orig = (window as unknown as { __TAURI_INTERNALS__: { invoke: Function } }).__TAURI_INTERNALS__
      .invoke;
    (window as unknown as { __TAURI_INTERNALS__: { invoke: Function } }).__TAURI_INTERNALS__.invoke =
      async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === 'check_shell_update') {
          return {
            available: false,
            checkFailed: true,
            currentVersion: '0.1.0',
            message: '앱 본체 업데이트 확인에 실패했습니다: offline',
          };
        }
        return orig(cmd, args);
      };
  });

  await page.goto('/');

  // Both previous session tab and newly launched initialFile should be open, with clicked.hwpx active
  const tabs = page.locator('.tab-item');
  await expect(tabs).toHaveCount(2);
  await expect(page.locator('.tab-item.active')).toContainText('clicked.hwpx');

  // ShellUpgradeRequired check failure must render alert banner instead of throwing/opening URL
  await page.evaluate(() => {
    const emit = (window as unknown as { __EMIT_TAURI_EVENT__: (n: string, p: unknown) => void })
      .__EMIT_TAURI_EVENT__;
    emit('bundle-update-status', {
      state: 'ShellUpgradeRequired',
      version: '2.0.0',
      releasePageUrl: 'https://github.com/openhwp/open_hwp/releases/latest',
    });
  });

  await page.getByTestId('banner-install-shell').click();
  await expect(page.getByTestId('update-banner')).toHaveClass(/banner-danger/);
  await expect(page.getByTestId('update-banner')).toContainText('offline');
});

test('Phase 4 E2E 5: SettingsModal Shell install with Dirty tab shows UnsavedModal above SettingsModal', async ({
  page,
}) => {
  await installPhase4TauriMock(page, { shellUpdateAvailable: true });
  await page.goto('/');

  // Create a new document and type inside rhwp editor to make it Dirty
  await page.locator('.tab-add').click();
  await expect(page.locator('.editor-loading-overlay:not(.hidden)')).toHaveCount(0, {
    timeout: 15_000,
  });
  const editorFrame = page.frameLocator('.editor-pane.active iframe');
  await editorFrame.locator('body').click({ position: { x: 260, y: 260 } });
  await page.keyboard.type('Dirty Draft Text');
  await expect(page.locator('.tab-item.dirty')).toHaveCount(1, { timeout: 10_000 });

  // Open Settings -> Engine Status -> Check Shell Update -> Install Shell Update
  await page.keyboard.press('Control+,');
  await page.locator('.snav-btn[data-stab="status"]').click();
  await page.getByTestId('btn-check-shell-update').click();
  await expect(page.getByTestId('btn-install-shell-update')).toBeVisible();
  await page.getByTestId('btn-install-shell-update').click();

  // UnsavedModal must appear ABOVE SettingsModal and accept clicks & Escape cleanly
  const unsavedBackdrop = page.getByTestId('unsaved-modal-backdrop');
  const settingsBackdrop = page.getByTestId('settings-modal-backdrop');
  await expect(unsavedBackdrop).toBeVisible();
  await expect(settingsBackdrop).toBeVisible();

  const hitTopModal = await page.evaluate(() => {
    const cancelBtn = document.querySelector('[data-testid="unsaved-cancel"]') as HTMLElement | null;
    if (!cancelBtn) return false;
    const rect = cancelBtn.getBoundingClientRect();
    const topEl = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return topEl === cancelBtn || cancelBtn.contains(topEl);
  });
  expect(hitTopModal).toBe(true);

  // Escape must dismiss ONLY UnsavedModal while keeping SettingsModal open
  await page.keyboard.press('Escape');
  await expect(unsavedBackdrop).toHaveClass(/hidden/);
  await expect(settingsBackdrop).not.toHaveClass(/hidden/);

  const installCalls = await page.evaluate(
    () => (window as unknown as { __PHASE4_INSTALL_CALLS__: number }).__PHASE4_INSTALL_CALLS__
  );
  expect(installCalls).toBe(0);
});

test('Phase 4 E2E 6: In-app Print Preview (without popup block) and native print_webview bridge', async ({
  page,
}) => {
  await installPhase4TauriMock(page);
  const dialogs: string[] = [];
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.dismiss();
  });

  await page.goto('/');
  await expect(page.getByTestId('welcome-copyright')).toContainText('Copyright. 2026 (주)키텍 Co., Ltd.');

  // Verify About modal copyright notice via Help -> About menu action
  await page.evaluate(() => {
    const emit = (window as unknown as { __EMIT_TAURI_EVENT__: (n: string, p: unknown) => void })
      .__EMIT_TAURI_EVENT__;
    emit('native-menu-action', { action: 'help:about' });
  });
  await expect(page.getByTestId('about-copyright')).toContainText('Copyright. 2026 (주)키텍 Co., Ltd.');
  await page.getByTestId('info-close-btn').click();

  await page.locator('.tab-add').click();
  await expect(page.locator('.editor-loading-overlay:not(.hidden)')).toHaveCount(0, {
    timeout: 15_000,
  });

  // Verify human-friendly UI font scaling applied in both Shell tabs and rhwp toolbar
  const tabFontPx = await page
    .locator('.tab-item')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(tabFontPx).toBeGreaterThanOrEqual(13.5);

  const studioFrame = page.frameLocator('.editor-pane.active iframe');
  const toolbarLabelPx = await studioFrame
    .locator('#icon-toolbar .tb-label')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(toolbarLabelPx).toBeGreaterThanOrEqual(12);

  // Trigger Print via Ctrl+P (shell shortcut -> rhwp file:print -> window.open print.html polyfill)
  await page.keyboard.press('Control+p');

  const previewOverlay = studioFrame.locator('#oh-print-preview-overlay');
  await expect(previewOverlay).toBeVisible({ timeout: 10_000 });

  const previewFrame = studioFrame.frameLocator('#oh-print-preview-frame');
  await expect(previewFrame.locator('#print-btn')).toBeVisible({ timeout: 10_000 });
  await expect(previewFrame.locator('.page svg')).toHaveCount(1, { timeout: 10_000 });

  // Clicking print inside preview dispatches open-hwp:print-html -> #oh-print-host + print_webview
  await previewFrame.locator('#print-btn').click();
  await expect(page.locator('#oh-print-host .page svg')).toHaveCount(1, { timeout: 10_000 });
  await expect
    .poll(
      async () =>
        page.evaluate(
          () => (window as unknown as { __PHASE4_PRINT_CALLS__: number }).__PHASE4_PRINT_CALLS__
        ),
      { timeout: 5_000 }
    )
    .toBe(1);

  // Closing preview removes overlay cleanly; zero popup-blocked dialogs occurred
  await previewFrame.locator('#close-btn').click();
  await expect(previewOverlay).toHaveCount(0);
  expect(dialogs).toEqual([]);
});
