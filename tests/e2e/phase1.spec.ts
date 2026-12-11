import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ROOT_DIR = resolve(process.cwd());
const BUNDLE_DIR = join(ROOT_DIR, 'src-tauri/resources/builtin-bundle');
const FONTS_DIR = join(ROOT_DIR, 'src-tauri/resources/fonts');
const BLANK_HWPX_PATH = join(ROOT_DIR, 'src-tauri/resources/templates/blank.hwpx');
const TEST_TOKEN = 'e2e-session-token';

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
      const filePath = join(baseDir, relPath);
      const data = readFileSync(filePath);
      const mime = MIME_MAP[extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(data);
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

async function installTauriMock(page: Page, opts?: { initialRecent?: Array<Record<string, unknown>> }) {
  const blankBytes = Array.from(readFileSync(BLANK_HWPX_PATH));
  const bundleUrl = `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/bundle/index.html`;
  const fontsBaseUrl = `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/fonts`;
  const initialRecent = opts?.initialRecent ?? [
    {
      path: '/home/andrew/Documents/2026_사업계획서.hwp',
      name: '2026_사업계획서.hwp',
      format: 'hwp',
      lastOpenedAt: new Date().toISOString(),
      exists: true,
    },
    {
      path: '/tmp/삭제된_초안.hwpx',
      name: '삭제된_초안.hwpx',
      format: 'hwpx',
      lastOpenedAt: new Date(Date.now() - 86_400_000 * 3).toISOString(),
      exists: false,
    },
  ];

  await page.addInitScript(
    ({ blankBytesArg, bundleUrlArg, fontsBaseUrlArg, initialRecentArg }) => {
      const listeners = new Map<string, Map<number, (event: unknown) => void>>();
      const callbacks = new Map<number, (payload: unknown) => void>();
      let cbSeq = 1;
      const recentFiles = [...initialRecentArg];
      const typedBlank = blankBytesArg as number[];
      const files = new Map<string, number[]>([
        ['/home/andrew/Documents/2026_사업계획서.hwp', typedBlank],
        ['/docs/sample1.hwpx', typedBlank],
        ['/docs/sample2.hwpx', typedBlank],
        ['/docs/sample3.hwpx', typedBlank],
        ['/docs/sample4.hwpx', typedBlank],
        ['/docs/sample5.hwpx', typedBlank],
        ['/docs/sample6.hwpx', typedBlank],
        ['/docs/sample7.hwpx', typedBlank],
      ]);
      let settings = {
        autoUpdate: true,
        checkIntervalHours: 6,
        notifyMode: 'banner_and_os',
        channel: 'stable',
      };

      (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ = {
        files,
        recentFiles,
        pickedOpenFiles: ['/docs/sample1.hwpx'],
        pickedSavePath: '/docs/saved_output.hwpx',
        writtenFiles: [] as Array<{ path: string; size: number }>,
        emit: (eventName: string, payload: unknown) => {
          const map = listeners.get(eventName);
          if (!map) return;
          for (const cbId of map.keys()) {
            const fn = callbacks.get(cbId);
            fn?.({ event: eventName, id: cbId, payload });
          }
        },
      };

      (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener(event: string, eventId: number) {
          listeners.get(event)?.delete(eventId);
        },
      };

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: 'main' },
          currentWebview: { label: 'main' },
        },
        transformCallback(cb: (payload: unknown) => void, once = false) {
          const id = cbSeq++;
          callbacks.set(id, (data) => {
            cb(data);
            if (once) callbacks.delete(id);
          });
          return id;
        },
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          const mockState = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
            files: Map<string, number[]>;
            recentFiles: Array<Record<string, unknown>>;
            pickedOpenFiles: string[];
            pickedSavePath: string | null;
            writtenFiles: Array<{ path: string; size: number }>;
          };

          if (cmd === 'plugin:event|listen') {
            const evName = String(args.event);
            const handlerId = Number(args.handler);
            if (!listeners.has(evName)) listeners.set(evName, new Map());
            listeners.get(evName)!.set(handlerId, callbacks.get(handlerId)!);
            return handlerId;
          }
          if (cmd === 'plugin:event|unlisten') {
            return null;
          }
          if (cmd.startsWith('plugin:window|')) {
            return null;
          }
          switch (cmd) {
            case 'get_bootstrap_info':
              return {
                shellVersion: '0.1.0',
                bundleVersion: '0.9.2',
                bundleSource: 'builtin',
                bundleUrl: bundleUrlArg,
                fontsBaseUrl: fontsBaseUrlArg,
                initialFiles: [],
                settings,
                previousVersion: null,
                lastCheckedAt: null,
              };
            case 'get_recent_files':
              return [...mockState.recentFiles];
            case 'add_recent_file': {
              const p = String(args.path);
              const idx = mockState.recentFiles.findIndex((r) => r.path === p);
              if (idx >= 0) mockState.recentFiles.splice(idx, 1);
              const name = p.split('/').pop() || p;
              mockState.recentFiles.unshift({
                path: p,
                name,
                format: name.endsWith('.hwp') ? 'hwp' : 'hwpx',
                lastOpenedAt: new Date().toISOString(),
                exists: true,
              });
              return [...mockState.recentFiles];
            }
            case 'clear_recent_files':
              mockState.recentFiles.length = 0;
              return [];
            case 'get_settings':
              return settings;
            case 'save_settings':
              settings = args.settings as typeof settings;
              return settings;
            case 'create_blank_document':
              return blankBytesArg;
            case 'read_file_bytes': {
              const p = String(args.path);
              if (p.includes('broken')) {
                throw new Error('파일을 읽을 수 없습니다 (손상됨)');
              }
              return mockState.files.get(p) || blankBytesArg;
            }
            case 'write_file_atomic': {
              const p = String(args.path);
              const bytes = args.bytes as number[];
              mockState.files.set(p, bytes);
              mockState.writtenFiles.push({ path: p, size: bytes.length });
              return null;
            }
            case 'open_file_dialog':
              return mockState.pickedOpenFiles;
            case 'save_file_dialog':
              return mockState.pickedSavePath;
            default:
              throw new Error(`Unmocked Tauri command: ${cmd}`);
          }
        },
      };
    },
    {
      blankBytesArg: blankBytes,
      bundleUrlArg: bundleUrl,
      fontsBaseUrlArg: fontsBaseUrl,
      initialRecentArg: initialRecent,
    }
  );
}

test.describe('Phase 1 E2E & Design Guide Compliance', () => {
  test('WelcomeView, Design Guide tokens, dimensions, and recent files rendering', async ({ page }) => {
    await installTauriMock(page);
    await page.goto('/');

    // 1. Design Guide tokens & dimensions
    const metrics = await page.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      const tabBar = document.querySelector('.tab-bar')!.getBoundingClientRect();
      const statusBar = document.querySelector('.status-bar')!.getBoundingClientRect();
      const title = document.querySelector('.welcome-title')!;
      const titleStyle = getComputedStyle(title);
      const dropzone = document.querySelector('.dropzone')!.getBoundingClientRect();
      const logo = document.querySelector('.welcome-logo')!.getBoundingClientRect();
      return {
        brand: rootStyle.getPropertyValue('--oh-brand').trim().toLowerCase(),
        accent: rootStyle.getPropertyValue('--oh-accent').trim().toLowerCase(),
        bgApp: rootStyle.getPropertyValue('--oh-bg-app').trim().toLowerCase(),
        tabBarHeight: tabBar.height,
        statusBarHeight: statusBar.height,
        titleFontSize: titleStyle.fontSize,
        titleFontWeight: titleStyle.fontWeight,
        dropzoneHeight: dropzone.height,
        logoWidth: logo.width,
        logoHeight: logo.height,
      };
    });

    expect(metrics.brand).toBe('#0f4c81');
    expect(metrics.accent).toBe('#0d9488');
    expect(metrics.bgApp).toBe('#f1f5f9');
    expect(metrics.tabBarHeight).toBe(34);
    expect(metrics.statusBarHeight).toBe(24);
    expect(metrics.titleFontSize).toBe('24px');
    expect(Number(metrics.titleFontWeight)).toBe(700);
    expect(metrics.dropzoneHeight).toBe(88);
    expect(metrics.logoWidth).toBe(64);
    expect(metrics.logoHeight).toBe(64);

    // 2. WelcomeView content & missing recent file styling
    await expect(page.getByTestId('welcome-engine-pill')).toContainText('rhwp v0.9.2');
    const recentRows = page.locator('.recent-row');
    await expect(recentRows).toHaveCount(2);
    const missingRow = recentRows.nth(1);
    await expect(missingRow).toHaveClass(/missing/);
    await expect(missingRow).toBeDisabled();
    const missingOpacity = await missingRow.evaluate((el) => getComputedStyle(el).opacity);
    expect(Number(missingOpacity)).toBeCloseTo(0.48, 2);

    // 3. Clear recent files
    await page.getByTestId('welcome-clear-recent').click();
    await expect(page.locator('.recent-empty')).toBeVisible();
  });

  test('Boots real rhwp WASM bundle in iframe, creates blank doc, exports & saves', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await installTauriMock(page);
    await page.goto('/');

    // Click "새 문서 만들기" -> loads blank.hwpx into real rhwp-studio iframe served from 127.0.0.1
    await page.getByTestId('welcome-new-btn').click();

    const firstTab = page.locator('[role="tab"]').first();
    await expect(firstTab).toContainText('제목 없음 1.hwpx');
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    // Wait for loading overlay to disappear (means real rhwp ready handshake + blank.hwpx loadFile succeeded!)
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toBeHidden({
      timeout: 20_000,
    });

    const iframe = page.locator('.editor-pane.active iframe');
    await expect(iframe).toBeVisible();
    const src = await iframe.getAttribute('src');
    expect(src).toContain(`http://127.0.0.1:${serverPort}/${TEST_TOKEN}/bundle/index.html`);
    expect(src).toContain('fontsCss=');

    // Verify fallback-fonts.css link was injected inside iframe head AND toolbars remain visible while rhwp menu-bar is hidden
    const frameHandle = await iframe.elementHandle();
    const childFrame = await frameHandle?.contentFrame();
    expect(childFrame).toBeTruthy();
    const iframeUi = await childFrame!.evaluate(() => {
      const hasFontCss = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((l) =>
        (l as HTMLLinkElement).href.includes('fallback-fonts.css')
      );
      const menuBar = document.getElementById('menu-bar');
      const iconToolbar = document.getElementById('icon-toolbar');
      const styleBar = document.getElementById('style-bar');
      const statusBar = document.getElementById('status-bar');
      return {
        hasFontCss,
        menuDisplay: menuBar ? getComputedStyle(menuBar).display : 'missing',
        toolbarDisplay: iconToolbar ? getComputedStyle(iconToolbar).display : 'missing',
        toolbarHeight: iconToolbar ? iconToolbar.getBoundingClientRect().height : 0,
        styleBarDisplay: styleBar ? getComputedStyle(styleBar).display : 'missing',
        statusDisplay: statusBar ? getComputedStyle(statusBar).display : 'missing',
      };
    });
    expect(iframeUi.hasFontCss).toBe(true);
    expect(iframeUi.menuDisplay).toBe('none');
    expect(iframeUi.toolbarDisplay).not.toBe('none');
    expect(iframeUi.toolbarHeight).toBeGreaterThan(20);
    expect(iframeUi.styleBarDisplay).not.toBe('none');
    expect(iframeUi.statusDisplay).toBe('none');

    // Trigger Ctrl+S on shell (OS native menu accelerator also routes to file:save)
    await firstTab.focus();
    await page.keyboard.press('Control+s');
    await expect(firstTab).toContainText('saved_output.hwpx', { timeout: 10_000 });
    const written = await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        writtenFiles: Array<{ path: string; size: number }>;
      };
      return s.writtenFiles;
    });
    expect(written.length).toBeGreaterThanOrEqual(1);
    expect(written[0].path).toBe('/docs/saved_output.hwpx');
    expect(written[0].size).toBeGreaterThan(100);

    // Close tab -> returns to WelcomeView
    await firstTab.locator('.tab-close-btn').click();
    await expect(page.locator('[role="tab"]')).toHaveCount(0);
    await expect(page.getByTestId('welcome-open-btn')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('Multi-tab LRU suspension at >5 tabs, iframe shortcuts, ARIA, SettingsModal, and InfoModal', async ({ page }) => {
    await installTauriMock(page);
    await page.goto('/');

    // Open 7 files via os-open-files event + duplicate path should not create 8th tab
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('os-open-files', {
        paths: [
          '/docs/sample1.hwpx',
          '/docs/sample2.hwpx',
          '/docs/sample3.hwpx',
          '/docs/sample4.hwpx',
          '/docs/sample5.hwpx',
          '/docs/sample6.hwpx',
          '/docs/sample7.hwpx',
          '/docs/sample2.hwpx',
        ],
      });
    });

    const tabs = page.locator('[role="tab"]');
    await expect(tabs).toHaveCount(7, { timeout: 25_000 });
    // Duplicate sample2 should now be active
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

    // Wait until LRU suspension kicks in
    await expect(page.locator('.tab-item.suspended')).toHaveCount(2, { timeout: 25_000 });
    await expect(page.getByTestId('status-memory')).toContainText('활성 5/5 · 절전 2');

    // Suspended tab style & ARIA check
    const suspendedTab = page.locator('.tab-item.suspended').first();
    await expect(suspendedTab.locator('.tab-sleep-tag')).toHaveText('절전');
    const suspOpacity = await suspendedTab.evaluate((el) => getComputedStyle(el).opacity);
    expect(Number(suspOpacity)).toBeCloseTo(0.62, 2);

    // Focus inside rhwp iframe and press Ctrl+1 -> shell shortcut bridge switches to tab 1
    const activeIframe = page.locator('.editor-pane.active iframe');
    await activeIframe.click({ position: { x: 100, y: 100 } });
    await page.keyboard.press('Control+1');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

    // Open SettingsModal via StatusBar engine button
    await page.getByTestId('status-engine-btn').click();
    const settingsDialog = page.locator('.settings-modal');
    await expect(settingsDialog).toBeVisible();
    await expect(settingsDialog).toHaveAttribute('role', 'dialog');
    await expect(settingsDialog).toHaveAttribute('aria-modal', 'true');
    await page.waitForTimeout(220);
    const modalRect = await settingsDialog.boundingBox();
    expect(Math.round(modalRect?.width || 0)).toBe(680);
    expect(Math.round(modalRect?.height || 0)).toBe(480);

    // StatusBar engine button opens directly to '엔진 상태 및 복구' tab per DESIGN_GUIDE
    await expect(settingsDialog).toContainText('엔진 상태 및 복구');
    await expect(settingsDialog).toContainText('v0.9.2 (builtin)');

    // Switch to '엔진 업데이트' tab (nav button stays focused), toggle auto update & notify radio
    const updateNavBtn = settingsDialog.locator('[data-stab="update"]');
    await updateNavBtn.click();
    await expect(updateNavBtn).toBeFocused();

    const autoToggle = page.getByTestId('setting-auto-update');
    await expect(autoToggle).toHaveAttribute('aria-checked', 'true');
    await autoToggle.click();
    await expect(autoToggle).toHaveAttribute('aria-checked', 'false');

    const bannerOnlyRadio = settingsDialog.locator('input[name="oh-notify-mode"][value="banner_only"]');
    await bannerOnlyRadio.check();
    await expect(bannerOnlyRadio).toBeChecked();

    await settingsDialog.locator('[data-stab="fonts"]').click();
    await expect(settingsDialog).toContainText('Noto Sans KR');
    await expect(settingsDialog).toContainText('NanumMyeongjo');
    await expect(settingsDialog).toContainText('NanumGothicCoding');

    // Close SettingsModal with Escape
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toBeHidden();

    // Open Licenses & About via native-menu-action
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('native-menu-action', { action: 'help:licenses' });
    });
    await expect(page.locator('.about-modal')).toContainText('MIT License');
    await page.keyboard.press('Escape');
    await expect(page.locator('.about-modal')).toBeHidden();

    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('native-menu-action', { action: 'help:about' });
    });
    await expect(page.locator('.about-modal')).toContainText('Desktop Shell');
    await page.keyboard.press('Escape');
    await expect(page.locator('.about-modal')).toBeHidden();
  });

  test('UnsavedModal dirty protection (typing in rhwp, Esc, discard, save), recent open, and read error UI', async ({ page }) => {
    await installTauriMock(page);
    await page.goto('/');

    // Click existing recent file row on WelcomeView
    await page.locator('.recent-row').first().click();
    const firstTab = page.locator('[role="tab"]').first();
    await expect(firstTab).toContainText('2026_사업계획서.hwp');
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toBeHidden({
      timeout: 20_000,
    });

    // Type inside real rhwp iframe canvas to trigger dirty state
    const activeIframe = page.locator('.editor-pane.active iframe');
    const frameHandle = await activeIframe.elementHandle();
    const childFrame = await frameHandle?.contentFrame();
    expect(childFrame).toBeTruthy();
    await activeIframe.click({ position: { x: 300, y: 260 } });
    await page.keyboard.type('테스트 입력');

    // Wait for dirty dot & status bar dirty text
    await expect(firstTab).toHaveClass(/dirty/, { timeout: 6_000 });
    await expect(page.locator('.status-dirty')).toContainText('● 수정됨');

    // Attempt to close dirty tab -> UnsavedModal appears
    await firstTab.locator('.tab-close-btn').click();
    const confirmModal = page.locator('.confirm-modal');
    await expect(confirmModal).toBeVisible();
    await expect(confirmModal).toHaveAttribute('role', 'dialog');
    await expect(confirmModal).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('unsaved-discard')).toHaveText('저장 안 함');
    await expect(page.getByTestId('unsaved-save')).toHaveText('저장');

    // Focus trap inside UnsavedModal: Tab cycles within modal buttons
    await expect(page.getByTestId('unsaved-save')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('unsaved-discard')).toBeFocused();

    // Esc cancels close and preserves dirty tab
    await page.keyboard.press('Escape');
    await expect(confirmModal).toBeHidden();
    await expect(page.locator('[role="tab"]')).toHaveCount(1);

    // Re-open UnsavedModal and click '저장 안 함' -> closes tab & shows WelcomeView
    await firstTab.locator('.tab-close-btn').click();
    await expect(confirmModal).toBeVisible();
    await page.getByTestId('unsaved-discard').click();
    await expect(confirmModal).toBeHidden();
    await expect(page.locator('[role="tab"]')).toHaveCount(0);
    await expect(page.getByTestId('welcome-open-btn')).toBeVisible();

    // Opening a broken file displays error state cleanly
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('os-open-files', { paths: ['/docs/broken.hwpx'] });
    });
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toContainText('문서를 열 수 없습니다');
  });
});
