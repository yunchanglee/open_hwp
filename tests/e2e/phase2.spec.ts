import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ROOT_DIR = resolve(process.cwd());
const BUNDLE_DIR = join(ROOT_DIR, 'src-tauri/resources/builtin-bundle');
const FONTS_DIR = join(ROOT_DIR, 'src-tauri/resources/fonts');
const BLANK_HWPX_PATH = join(ROOT_DIR, 'src-tauri/resources/templates/blank.hwpx');
const TEST_TOKEN = 'e2e-phase2-token';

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
    const brokenPrefix = `/${TEST_TOKEN}/broken/bundle/`;
    const vNextPrefix = `/${TEST_TOKEN}/v2/bundle/`;
    const bundlePrefix = `/${TEST_TOKEN}/bundle/`;
    const fontsPrefix = `/${TEST_TOKEN}/fonts/`;

    if (rawUrl.startsWith(brokenPrefix)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        `<!DOCTYPE html><html><head><script>
          window.parent && window.parent.postMessage({ type: 'open-hwp:error', message: 'Simulated corrupted WASM' }, '*');
        </script></head><body>Broken Bundle</body></html>`
      );
      return;
    }

    let baseDir: string | null = null;
    let relPath = '';

    if (rawUrl === `/${TEST_TOKEN}/bundle` || rawUrl === bundlePrefix) {
      baseDir = BUNDLE_DIR;
      relPath = 'index.html';
    } else if (rawUrl.startsWith(bundlePrefix)) {
      baseDir = BUNDLE_DIR;
      relPath = rawUrl.slice(bundlePrefix.length);
    } else if (rawUrl === `/${TEST_TOKEN}/v2/bundle` || rawUrl === vNextPrefix) {
      baseDir = BUNDLE_DIR;
      relPath = 'index.html';
    } else if (rawUrl.startsWith(vNextPrefix)) {
      baseDir = BUNDLE_DIR;
      relPath = rawUrl.slice(vNextPrefix.length);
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

async function installPhase2TauriMock(
  page: Page,
  opts?: { brokenNext?: boolean; startupBrokenCheck?: boolean; initialPrevious?: string | null }
) {
  const blankBytes = Array.from(readFileSync(BLANK_HWPX_PATH));
  const bundleV1Url = `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/bundle/index.html`;
  const bundleNextUrl = opts?.brokenNext
    ? `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/broken/bundle/index.html`
    : `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/v2/bundle/index.html`;
  const fontsBaseUrl = `http://127.0.0.1:${serverPort}/${TEST_TOKEN}/fonts`;
  const startupBroken = Boolean(opts?.startupBrokenCheck);
  const initialPrevious = opts?.initialPrevious ?? null;

  await page.addInitScript(
    ({ blankBytesArg, bundleV1UrlArg, bundleNextUrlArg, fontsBaseUrlArg, startupBrokenArg, initialPreviousArg }) => {
      const listeners = new Map<string, Map<number, (event: unknown) => void>>();
      const callbacks = new Map<number, (payload: unknown) => void>();
      let cbSeq = 1;
      const typedBlank = blankBytesArg as number[];
      const files = new Map<string, number[]>([
        ['/docs/clean.hwpx', typedBlank],
        ['/docs/dirty.hwpx', typedBlank],
      ]);
      let settings = {
        autoUpdate: true,
        checkIntervalHours: 6,
        notifyMode: 'banner_and_os',
        channel: 'stable',
      };
      let activeBundle = startupBrokenArg
        ? {
            bundleUrl: bundleNextUrlArg,
            bundleVersion: '0.10.0',
            bundleSource: 'downloaded',
            previousVersion: '0.9.2' as string | null,
            lastCheckedAt: null as string | null,
            needsHealthCheck: true,
          }
        : {
            bundleUrl: bundleV1UrlArg,
            bundleVersion: initialPreviousArg ? '0.10.0' : '0.9.2',
            bundleSource: initialPreviousArg ? 'downloaded' : 'builtin',
            previousVersion: initialPreviousArg as string | null,
            lastCheckedAt: null as string | null,
            needsHealthCheck: false,
          };
      const blockedVersions: string[] = [];

      const emit = (eventName: string, payload: unknown) => {
        const map = listeners.get(eventName);
        if (!map) return;
        for (const cbId of map.keys()) {
          callbacks.get(cbId)?.({ event: eventName, id: cbId, payload });
        }
      };

      (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ = {
        emit,
        files,
        blockedVersions,
        rollbackCalls: [] as Array<string | null>,
        switchCalls: [] as string[],
        checkCalls: 0,
        verifiedCount: 0,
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
            blockedVersions: string[];
            rollbackCalls: Array<string | null>;
            switchCalls: string[];
            checkCalls: number;
            verifiedCount: number;
          };

          if (cmd === 'plugin:event|listen') {
            const evName = String(args.event);
            const handlerId = Number(args.handler);
            if (!listeners.has(evName)) listeners.set(evName, new Map());
            listeners.get(evName)!.set(handlerId, callbacks.get(handlerId)!);
            return handlerId;
          }
          if (cmd === 'plugin:event|unlisten' || cmd.startsWith('plugin:window|') || cmd.startsWith('plugin:notification|')) {
            return null;
          }
          switch (cmd) {
            case 'get_bootstrap_info':
              return {
                shellVersion: '0.1.0',
                bundleVersion: activeBundle.bundleVersion,
                bundleSource: activeBundle.bundleSource,
                bundleUrl: activeBundle.bundleUrl,
                fontsBaseUrl: fontsBaseUrlArg,
                initialFiles: [],
                settings,
                previousVersion: activeBundle.previousVersion,
                lastCheckedAt: activeBundle.lastCheckedAt,
                needsHealthCheck: activeBundle.needsHealthCheck,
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
              settings = args.settings as typeof settings;
              return settings;
            case 'create_blank_document':
              return typedBlank;
            case 'read_file_bytes':
              return files.get(String(args.path)) || typedBlank;
            case 'write_file_atomic':
              files.set(String(args.path), args.bytes as number[]);
              return null;
            case 'save_file_dialog':
              return '/docs/saved_dirty.hwpx';
            case 'check_bundle_update': {
              mockState.checkCalls += 1;
              activeBundle.lastCheckedAt = '2026-12-11T13:30:00Z';
              emit('bundle-update-status', { state: 'Checking' });
              emit('bundle-update-status', { state: 'Downloading', version: '0.10.0', progress: 64 });
              emit('bundle-update-status', { state: 'Verifying', version: '0.10.0' });
              emit('bundle-update-status', {
                state: 'ReadyToApply',
                version: '0.10.0',
                releaseNotes: '- 표 렌더링 성능 개선\n- HWPX 저장 호환성 보완',
              });
              return { status: 'ready-to-apply', version: '0.10.0' };
            }
            case 'switch_to_staged_bundle': {
              const ver = String(args.version);
              mockState.switchCalls.push(ver);
              activeBundle = {
                bundleUrl: bundleNextUrlArg,
                bundleVersion: ver,
                bundleSource: 'downloaded',
                previousVersion: '0.9.2',
                lastCheckedAt: activeBundle.lastCheckedAt,
                needsHealthCheck: true,
              };
              return { ...activeBundle };
            }
            case 'mark_bundle_verified':
              mockState.verifiedCount += 1;
              activeBundle.needsHealthCheck = false;
              return null;
            case 'rollback_bundle': {
              const failed = (args.failedVersion as string | null) ?? null;
              mockState.rollbackCalls.push(failed);
              if (failed) mockState.blockedVersions.push(failed);
              activeBundle = {
                bundleUrl: bundleV1UrlArg,
                bundleVersion: '0.9.2',
                bundleSource: 'builtin',
                previousVersion: null,
                lastCheckedAt: activeBundle.lastCheckedAt,
                needsHealthCheck: false,
              };
              return { ...activeBundle };
            }
            case 'reset_to_builtin_bundle': {
              activeBundle = {
                bundleUrl: bundleV1UrlArg,
                bundleVersion: '0.9.2',
                bundleSource: 'builtin',
                previousVersion: null,
                lastCheckedAt: activeBundle.lastCheckedAt,
                needsHealthCheck: false,
              };
              return { ...activeBundle };
            }
            default:
              throw new Error(`Unmocked Tauri command: ${cmd}`);
          }
        },
      };
    },
    {
      blankBytesArg: blankBytes,
      bundleV1UrlArg: bundleV1Url,
      bundleNextUrlArg: bundleNextUrl,
      fontsBaseUrlArg: fontsBaseUrl,
      startupBrokenArg: startupBroken,
      initialPreviousArg: initialPrevious,
    }
  );
}

test.describe('Phase 2 Runtime Updater E2E & Design Guide Compliance', () => {
  test('UpdateBanner renders all states with Design Guide height/colors/ARIA and Clean 5s auto-apply reloads tabs', async ({ page }) => {
    await installPhase2TauriMock(page);
    await page.goto('/');

    // Banner is 0px height when idle
    const slot = page.locator('#update-banner-mount');
    expect((await slot.boundingBox())?.height).toBe(0);

    // Open a clean document
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('os-open-files', { paths: ['/docs/clean.hwpx'] });
    });
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toBeHidden({
      timeout: 20_000,
    });

    // Check Downloading state (36px, banner-info, progress bar)
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', { state: 'Downloading', version: '0.10.0', progress: 64 });
    });
    const banner = page.getByTestId('update-banner');
    await expect(banner).toHaveClass(/banner-info/);
    await expect(banner).toHaveAttribute('role', 'status');
    await expect(banner).toContainText('64%');
    await page.waitForTimeout(250);
    expect(Math.round((await slot.boundingBox())?.height || 0)).toBe(36);
    expect((await page.locator('.banner-progress').boundingBox())?.width).toBe(120);

    // Check Verifying state
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', { state: 'Verifying', version: '0.10.0' });
    });
    await expect(banner).toContainText('무결성 검증');

    // ReadyToApply -> CountdownApply (banner-countdown, 5s pill, [지금 적용] / [나중에])
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', {
        state: 'ReadyToApply',
        version: '0.10.0',
        releaseNotes: '렌더링 개선',
      });
    });
    await expect(banner).toHaveClass(/banner-countdown/);
    await expect(page.locator('.live-dot')).toHaveClass(/pending/);
    await expect(page.getByTestId('banner-countdown-pill')).toContainText('s');
    await expect(page.getByTestId('banner-apply-now')).toBeVisible();
    await expect(page.getByTestId('banner-later')).toBeVisible();

    // Test [나중에] keeps StatusBar amber dot, then re-emit ReadyToApply and let 5s countdown expire automatically
    await page.getByTestId('banner-later').click();
    await expect(slot).toHaveCSS('height', '0px');
    await expect(page.locator('.live-dot')).toHaveClass(/pending/);

    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', {
        state: 'ReadyToApply',
        version: '0.10.0',
        releaseNotes: '렌더링 개선',
      });
    });

    // Wait for 5s countdown auto-apply without clicking [지금 적용]
    await expect(banner).toHaveClass(/banner-success/, { timeout: 15_000 });
    await expect(banner).toContainText('rhwp v0.10.0 업데이트가 적용되었습니다');
    await expect(page.getByTestId('status-engine-label')).toContainText('Engine: rhwp v0.10.0');
    await expect(page.locator('.live-dot')).not.toHaveClass(/pending/);

    // Verify iframe reloaded against v2/bundle URL
    const iframeSrc = await page.locator('.editor-pane.active iframe').getAttribute('src');
    expect(iframeSrc).toContain(`/${TEST_TOKEN}/v2/bundle/index.html`);

    // Click [변경 내용] -> opens Release Notes modal
    await page.getByTestId('banner-release-notes').click();
    await expect(page.locator('.about-modal')).toContainText('렌더링 개선');
    await page.keyboard.press('Escape');
    await expect(page.locator('.about-modal')).toBeHidden();
  });

  test('Dirty tab blocks forced reload (WaitingDirty) until saved, then auto-applies', async ({ page }) => {
    await installPhase2TauriMock(page);
    await page.goto('/');

    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('os-open-files', { paths: ['/docs/dirty.hwpx'] });
    });
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toBeHidden({
      timeout: 20_000,
    });

    // Type inside rhwp editor to make tab dirty
    await page.locator('.editor-pane.active iframe').click({ position: { x: 300, y: 260 } });
    await page.keyboard.type('미저장 테스트');
    await expect(page.locator('[role="tab"]').first()).toHaveClass(/dirty/, { timeout: 6_000 });

    // Trigger manual check from SettingsModal
    await page.getByTestId('status-engine-btn').click();
    await page.getByTestId('btn-check-update').click();
    await page.keyboard.press('Escape');

    const banner = page.getByTestId('update-banner');
    await expect(banner).toHaveClass(/banner-warning/);
    await expect(banner).toContainText('미저장 문서를 저장하면 적용됩니다');
    await expect(page.getByTestId('banner-save-apply')).toBeVisible();
    await expect(page.getByTestId('banner-next-launch')).toBeVisible();

    // Verify bundle was NOT switched yet
    const switchCallsBefore = await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        switchCalls: string[];
      };
      return s.switchCalls.length;
    });
    expect(switchCallsBefore).toBe(0);

    // Click [모두 저장 후 적용] -> saves dirty tab and applies update
    await page.getByTestId('banner-save-apply').click();
    await expect(banner).toHaveClass(/banner-success/, { timeout: 15_000 });
    await expect(page.getByTestId('status-engine-label')).toContainText('Engine: rhwp v0.10.0');
  });

  test('Auto-rolls back and displays RolledBack alert banner when new bundle fails healthcheck', async ({ page }) => {
    await installPhase2TauriMock(page, { brokenNext: true });
    await page.goto('/');

    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('os-open-files', { paths: ['/docs/clean.hwpx'] });
    });
    await expect(page.locator('.editor-pane.active .editor-loading-overlay')).toBeHidden({
      timeout: 20_000,
    });

    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', { state: 'ReadyToApply', version: '0.10.0' });
    });
    await page.getByTestId('banner-apply-now').click();

    const banner = page.getByTestId('update-banner');
    await expect(banner).toHaveClass(/banner-danger/, { timeout: 15_000 });
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner).toHaveAttribute('aria-live', 'assertive');
    await expect(banner).toContainText('자동 복구되었습니다');
    await expect(page.getByTestId('status-engine-label')).toContainText('Engine: rhwp v0.9.2');

    const rollbackInfo = await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        rollbackCalls: Array<string | null>;
        blockedVersions: string[];
      };
      return { rollbackCalls: s.rollbackCalls, blockedVersions: s.blockedVersions };
    });
    expect(rollbackInfo.rollbackCalls).toEqual(['0.10.0']);
    expect(rollbackInfo.blockedVersions).toContain('0.10.0');

    // ShellUpgradeRequired banner check
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', {
        state: 'ShellUpgradeRequired',
        version: '2.0.0',
        releasePageUrl: 'https://github.com/edwardkim/rhwp/releases',
      });
    });
    await expect(banner).toHaveClass(/banner-warning/);
    await expect(page.getByTestId('banner-download-page')).toBeVisible();

    // Failed banner check
    await page.evaluate(() => {
      const s = (window as unknown as Record<string, unknown>).__MOCK_TAURI_STATE__ as {
        emit: (name: string, payload: unknown) => void;
      };
      s.emit('bundle-update-status', {
        state: 'Failed',
        error: 'SHA-256 검증 실패',
      });
    });
    await expect(banner).toHaveClass(/banner-danger/);
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner).toContainText('SHA-256 검증 실패');
  });

  test('WelcomeView (0 tabs) update apply, SettingsModal manual rollback & builtin reset, and deferred startup healthcheck rollback', async ({ page }) => {
    // 1. SettingsModal manual rollback & builtin reset with 0 tabs open
    await installPhase2TauriMock(page, { initialPrevious: '0.9.2' });
    await page.goto('/');

    await page.getByTestId('status-engine-btn').click();
    const rollbackBtn = page.getByTestId('btn-rollback');
    await expect(rollbackBtn).toBeEnabled();
    await rollbackBtn.click();
    await expect(page.getByTestId('settings-status-msg')).toContainText('복구했습니다', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('status-engine-label')).toContainText('Engine: rhwp v0.9.2');

    await page.getByTestId('btn-reset-builtin').click();
    await expect(page.getByTestId('settings-status-msg')).toContainText('초기화했습니다', {
      timeout: 15_000,
    });
    await page.keyboard.press('Escape');

    // 2. Deferred broken bundle on next startup triggers automatic healthcheck rollback
    await installPhase2TauriMock(page, { brokenNext: true, startupBrokenCheck: true });
    await page.goto('/');

    const banner = page.getByTestId('update-banner');
    await expect(banner).toHaveClass(/banner-danger/, { timeout: 15_000 });
    await expect(banner).toContainText('자동 복구되었습니다');
    await expect(page.getByTestId('status-engine-label')).toContainText('Engine: rhwp v0.9.2');
  });
});
