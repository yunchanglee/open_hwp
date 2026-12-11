import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import * as tar from 'tar';

const ROOT_DIR = resolve(process.cwd());
const BUILTIN_BUNDLE_DIR = join(ROOT_DIR, 'src-tauri/resources/builtin-bundle');
const FONTS_DIR = join(ROOT_DIR, 'src-tauri/resources/fonts');
const EDITOR_DIR = join(ROOT_DIR, 'node_modules/@rhwp/editor');
const BLANK_HWPX_PATH = join(ROOT_DIR, 'src-tauri/resources/templates/blank.hwpx');
const DIST_BUNDLE_DIR = join(ROOT_DIR, 'dist-bundle');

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
let bundleServeDir = BUILTIN_BUNDLE_DIR;
let tempExtractedDir: string | null = null;

async function resolveBundleServeDir(): Promise<string> {
  const manifestPath = join(DIST_BUNDLE_DIR, 'bundle-manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      latest: { version: string };
    };
    const archivePath = join(DIST_BUNDLE_DIR, `rhwp-bundle-${manifest.latest.version}.tar.gz`);
    if (existsSync(archivePath)) {
      tempExtractedDir = mkdtempSync(join(tmpdir(), 'open-hwp-smoke-'));
      mkdirSync(tempExtractedDir, { recursive: true });
      await tar.extract({ file: archivePath, cwd: tempExtractedDir });
      return tempExtractedDir;
    }
  }
  return BUILTIN_BUNDLE_DIR;
}

test.beforeAll(async () => {
  bundleServeDir = await resolveBundleServeDir();

  server = createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];

    if (rawUrl === '/smoke-host.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;height:100vh;width:100vw;">
  <div id="studio-host" style="width:1280px;height:800px;"></div>
  <script type="module">
    import { createStudio } from '/editor-sdk/index.js';
    window.__runSmoke = async (blankBytesArr) => {
      const t0 = performance.now();
      const studioUrl = location.origin + '/smoke-token/bundle/index.html?fontsCss=' +
        encodeURIComponent(location.origin + '/smoke-token/fonts/fallback-fonts.css');
      const studio = await createStudio('#studio-host', {
        studioUrl,
        chrome: { menu: false, toolbar: true, statusbar: false },
        handshakeTimeoutMs: 5000,
        requestTimeoutMs: 15000,
      });
      const readyMs = performance.now() - t0;

      const loadRes = await studio.loadFile(new Uint8Array(blankBytesArr), 'blank.hwpx', {
        skipUnsavedGuard: true,
        suppressDialogs: true,
      });
      const pages = await studio.pageCount();
      const svg = await studio.getPageSvg(0);
      const hwpxBytes = await studio.exportHwpx();
      const hwpBytes = await studio.exportHwp();

      const hwpReloadRes = await studio.loadFile(new Uint8Array(hwpBytes), 'smoke.hwp', {
        skipUnsavedGuard: true,
        suppressDialogs: true,
      });
      const hwpPages = await studio.pageCount();
      const hwpSvg = await studio.getPageSvg(0);
      studio.destroy();
      return {
        readyMs,
        loadPageCount: loadRes.pageCount,
        pages,
        svgHasRoot: typeof svg === 'string' && svg.includes('<svg'),
        hwpxLen: hwpxBytes.length,
        hwpLen: hwpBytes.length,
        hwpReloadPageCount: hwpReloadRes.pageCount,
        hwpPages,
        hwpSvgHasRoot: typeof hwpSvg === 'string' && hwpSvg.includes('<svg'),
      };
    };
  </script>
</body>
</html>`);
      return;
    }

    if (rawUrl.startsWith('/editor-sdk/')) {
      const rel = rawUrl.slice('/editor-sdk/'.length);
      const fp = join(EDITOR_DIR, rel);
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(readFileSync(fp));
      return;
    }

    const bundlePrefix = '/smoke-token/bundle/';
    const fontsPrefix = '/smoke-token/fonts/';
    let baseDir: string | null = null;
    let relPath = '';

    if (rawUrl === '/smoke-token/bundle' || rawUrl === bundlePrefix) {
      baseDir = bundleServeDir;
      relPath = 'index.html';
    } else if (rawUrl.startsWith(bundlePrefix)) {
      baseDir = bundleServeDir;
      relPath = rawUrl.slice(bundlePrefix.length);
    } else if (rawUrl.startsWith(fontsPrefix)) {
      baseDir = FONTS_DIR;
      relPath = rawUrl.slice(fontsPrefix.length);
    } else {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const fp = join(baseDir, relPath);
      const bytes = readFileSync(fp);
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
  if (tempExtractedDir) {
    rmSync(tempExtractedDir, { recursive: true, force: true });
  }
});

test('rhwp bundle smoke test: ready <5s, blank.hwpx load/render, exportHwpx & exportHwp >0 bytes', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const blankBytes = Array.from(readFileSync(BLANK_HWPX_PATH));
  await page.goto(`http://127.0.0.1:${serverPort}/smoke-host.html`);

  const result = await page.evaluate(
    (bytes) =>
      (window as unknown as { __runSmoke: (b: number[]) => Promise<Record<string, unknown>> }).__runSmoke(
        bytes
      ),
    blankBytes
  );

  expect(result.readyMs).toBeLessThan(5000);
  expect(result.loadPageCount).toBeGreaterThanOrEqual(1);
  expect(result.pages).toBeGreaterThanOrEqual(1);
  expect(result.svgHasRoot).toBe(true);
  expect(result.hwpxLen).toBeGreaterThan(100);
  expect(result.hwpLen).toBeGreaterThan(100);
  expect(result.hwpReloadPageCount).toBeGreaterThanOrEqual(1);
  expect(result.hwpPages).toBeGreaterThanOrEqual(1);
  expect(result.hwpSvgHasRoot).toBe(true);
  expect(pageErrors).toEqual([]);
});
