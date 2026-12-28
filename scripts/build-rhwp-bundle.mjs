import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const MIN_SHELL_VERSION = '0.1.0';
const DEFAULT_STUDIO_ORIGIN = 'https://edwardkim.github.io/rhwp/';

const BOOTSTRAP_MARKER = '<!-- open-hwp-bootstrap -->';
const BOOTSTRAP_SNIPPET = `${BOOTSTRAP_MARKER}
<style>
  /* Open HWP shell renders OS native menubar and statusbar; keep editor toolbars visible */
  #studio-root.rhwp-chrome-no-menu #studio-header {
    display: block !important;
  }
  #studio-root.rhwp-chrome-no-menu #menu-bar {
    display: none !important;
  }
</style>
<script>
(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var fontsCss = params.get('fontsCss');
    if (fontsCss) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = fontsCss;
      document.head.appendChild(link);
    }
  } catch (e) {
    console.warn('[open-hwp-bootstrap] font injection failed', e);
  }
  function notifyBootError(msg) {
    try {
      var text = String(msg || 'Unknown bundle error');
      if (/ResizeObserver loop/i.test(text)) return;
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'open-hwp:error', message: text }, '*');
      }
    } catch (_) {}
  }
  window.addEventListener('error', function (ev) {
    if (ev && ev.target && ev.target !== window) return;
    notifyBootError(ev && ev.message ? ev.message : 'Script error');
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    notifyBootError(reason && reason.message ? reason.message : reason);
  });
  window.addEventListener('keydown', function (ev) {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    var k = String(ev.key || '').toLowerCase();
    var isShellShortcut =
      k === 'n' || k === 'o' || k === 's' || k === 'p' || k === 'w' || k === 'q' ||
      k === ',' || k === 'tab' || k === '=' || k === '+' || k === '-' || k === '0' ||
      /^[1-9]$/.test(k);
    if (!isShellShortcut) return;
    ev.preventDefault();
    ev.stopPropagation();
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'open-hwp:shortcut',
          key: ev.key,
          shiftKey: !!ev.shiftKey
        }, '*');
      }
    } catch (_) {}
  }, true);
})();
</script>`;

function parseArgs(argv) {
  const opts = {
    builtin: false,
    archiveDir: null,
    fromDir: null,
    studioOrigin: process.env.RHWP_STUDIO_URL || DEFAULT_STUDIO_ORIGIN,
    repoOwner: process.env.GITHUB_REPOSITORY || '<GITHUB_OWNER>/open_hwp',
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--builtin') opts.builtin = true;
    else if (argv[i] === '--archive' && argv[i + 1]) {
      opts.archiveDir = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--from-dir' && argv[i + 1]) {
      opts.fromDir = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    }
  }
  if (!opts.builtin && !opts.archiveDir) opts.builtin = true;
  return opts;
}

function readRhwpPkgVersion() {
  const pkgPath = resolve(rootDir, 'node_modules/@rhwp/editor/package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return pkg.version;
}

function findStaticBundleInPkg() {
  const pkgDir = resolve(rootDir, 'node_modules/@rhwp/editor');
  for (const sub of ['dist', 'studio', 'bundle']) {
    const candidate = join(pkgDir, sub);
    if (existsSync(join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return null;
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Download deployed rhwp-studio static assets via sw.js precache manifest + asset reference scan.
 */
async function downloadStudioFromWeb(studioOrigin, targetDir) {
  const baseUrl = studioOrigin.endsWith('/') ? studioOrigin : `${studioOrigin}/`;
  console.log(`[build-rhwp-bundle] Downloading rhwp-studio static bundle from ${baseUrl}...`);

  const swText = await fetchText(`${baseUrl}sw.js`);
  const discovered = new Set(
    [...swText.matchAll(/url:"([^"]+)"/g)]
      .map((m) => m[1])
      .filter((u) => !u.startsWith('workbox-') && u !== 'sw.js' && u !== 'registerSW.js')
  );
  discovered.add('index.html');

  const downloaded = new Map();
  const queue = [...discovered];

  const enqueueRefs = (text) => {
    for (const m of text.matchAll(/\/rhwp\/([a-zA-Z0-9_.\-/]+)/g)) {
      const rel = m[1];
      if (!rel.endsWith('/') && rel !== 'sw.js' && rel !== 'registerSW.js' && !downloaded.has(rel)) {
        if (!discovered.has(rel)) {
          discovered.add(rel);
          queue.push(rel);
        }
      }
    }
    for (const m of text.matchAll(/(?:^|['"`(])((?:assets|images|fonts)\/[a-zA-Z0-9_.\-/]+\.(?:wasm|js|css|svg|woff2|ttf|otf))/g)) {
      const rel = m[1];
      if (!discovered.has(rel)) {
        discovered.add(rel);
        queue.push(rel);
      }
    }
    for (const m of text.matchAll(/['"`](rhwp_bg\.wasm)['"`]/g)) {
      const rel = m[1];
      // Only fetch root rhwp_bg.wasm if index/assets do not already reference a hashed assets/rhwp_bg-*.wasm
      const hasAssetWasm = [...discovered].some((u) => /assets\/rhwp_bg.*\.wasm$/.test(u));
      if (!hasAssetWasm && !discovered.has(rel)) {
        discovered.add(rel);
        queue.push(rel);
      }
    }
  };

  while (queue.length > 0) {
    const batch = queue.splice(0, 8);
    await Promise.all(
      batch.map(async (relPath) => {
        if (downloaded.has(relPath)) return;
        const url = `${baseUrl}${relPath}`;
        const buf = await fetchBuffer(url);
        downloaded.set(relPath, buf);
        if (
          relPath.endsWith('.html') ||
          relPath.endsWith('.js') ||
          relPath.endsWith('.css') ||
          relPath.endsWith('.webmanifest')
        ) {
          enqueueRefs(buf.toString('utf8'));
        }
      })
    );
  }

  // Prune redundant unhashed root rhwp_bg.wasm if hashed assets/rhwp_bg-*.wasm is present
  const hasAssetWasm = [...downloaded.keys()].some((u) => /assets\/rhwp_bg.*\.wasm$/.test(u));
  if (hasAssetWasm && downloaded.has('rhwp_bg.wasm')) {
    downloaded.delete('rhwp_bg.wasm');
  }

  for (const [relPath, buf] of downloaded.entries()) {
    const outFile = join(targetDir, relPath);
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, buf);
  }

  const hash = createHash('sha256')
    .update(downloaded.get('index.html') || '')
    .digest('hex')
    .slice(0, 12);

  console.log(`[build-rhwp-bundle] Downloaded ${downloaded.size} static files (index hash ${hash})`);
  return { sourceCommit: `pages-${hash}` };
}

function rewriteEmbeddedPaths(bundleDir) {
  const stack = [bundleDir];
  const runtimeBaseExpr = '(location.pathname.replace(/\\/bundle\\/.*$/,"/bundle/"))';

  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const fullPath = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (entry.name.endsWith('.html')) {
        let html = readFileSync(fullPath, 'utf8');
        html = html
          .replace(/<script[^>]*id="vite-plugin-pwa:register-sw"[^>]*><\/script>/g, '')
          .replace(/<link[^>]*rel="manifest"[^>]*>/g, '')
          .replace(/(["'])\/rhwp\//g, '$1./');
        writeFileSync(fullPath, html, 'utf8');
      } else if (entry.name.endsWith('.css')) {
        let css = readFileSync(fullPath, 'utf8');
        const isInAssets = fullPath.includes(`${join(bundleDir, 'assets')}`);
        const prefix = isInAssets ? '../' : './';
        css = css.replace(/url\(\s*\/rhwp\//g, `url(${prefix}`);
        writeFileSync(fullPath, css, 'utf8');
      } else if (entry.name.endsWith('.js')) {
        let js = readFileSync(fullPath, 'utf8');
        // Replace `/rhwp/...` template literals, '/rhwp/...', "/rhwp/..."
        js = js
          .replace(/`\/rhwp\//g, `\`\${${runtimeBaseExpr}}`)
          .replace(/'\/rhwp\//g, `(${runtimeBaseExpr}+'`)
          .replace(/"\/rhwp\//g, `(${runtimeBaseExpr}+"`);
        writeFileSync(fullPath, js, 'utf8');
      }
    }
  }
}

function injectBootstrap(bundleDir) {
  const indexPath = join(bundleDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`Missing index.html in ${bundleDir}`);
  }
  let html = readFileSync(indexPath, 'utf8');
  if (!html.includes(BOOTSTRAP_MARKER)) {
    if (html.includes('</head>')) {
      html = html.replace('</head>', `${BOOTSTRAP_SNIPPET}\n</head>`);
    } else {
      html = `${BOOTSTRAP_SNIPPET}\n${html}`;
    }
    writeFileSync(indexPath, html, 'utf8');
  }
}

function assertHasWasm(dir) {
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (entry.isDirectory()) stack.push(join(cur, entry.name));
      else if (entry.name.endsWith('.wasm')) return true;
    }
  }
  throw new Error(`No .wasm file found in bundle directory: ${dir}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rhwpVersion = readRhwpPkgVersion();
  const tmpBase = mkdtempSync(join(tmpdir(), 'open-hwp-bundle-'));

  try {
    const stagedDir = join(tmpBase, 'bundle');
    mkdirSync(stagedDir, { recursive: true });

    let sourceCommit = 'npm-package';
    const localBundleDir = opts.fromDir || findStaticBundleInPkg();

    if (localBundleDir) {
      cpSync(localBundleDir, stagedDir, { recursive: true });
      sourceCommit = opts.fromDir ? 'local-dir' : 'npm-package';
    } else {
      const res = await downloadStudioFromWeb(opts.studioOrigin, stagedDir);
      sourceCommit = res.sourceCommit;
    }

    rewriteEmbeddedPaths(stagedDir);
    injectBootstrap(stagedDir);
    assertHasWasm(stagedDir);

    const bundleMeta = {
      version: rhwpVersion,
      rhwpVersion,
      sourceCommit,
      builtAt: new Date().toISOString(),
      minShellVersion: MIN_SHELL_VERSION,
    };
    writeFileSync(join(stagedDir, 'bundle-meta.json'), JSON.stringify(bundleMeta, null, 2), 'utf8');

    if (opts.builtin) {
      const builtinDir = resolve(rootDir, 'src-tauri/resources/builtin-bundle');
      rmSync(builtinDir, { recursive: true, force: true });
      mkdirSync(builtinDir, { recursive: true });
      cpSync(stagedDir, builtinDir, { recursive: true });
      console.log(`[build-rhwp-bundle] Builtin bundle ready at ${builtinDir} (v${rhwpVersion}, ${sourceCommit})`);
    }

    if (opts.archiveDir) {
      mkdirSync(opts.archiveDir, { recursive: true });
      const archiveName = `rhwp-bundle-${rhwpVersion}.tar.gz`;
      const archivePath = join(opts.archiveDir, archiveName);

      await tar.create(
        {
          gzip: true,
          file: archivePath,
          cwd: stagedDir,
        },
        readdirSync(stagedDir)
      );

      const archiveBytes = readFileSync(archivePath);
      const sha256 = createHash('sha256').update(archiveBytes).digest('hex');
      const sizeBytes = statSync(archivePath).size;

      const manifest = {
        schemaVersion: 1,
        channel: 'stable',
        latest: {
          version: rhwpVersion,
          rhwpVersion,
          sourceCommit,
          releasedAt: new Date().toISOString(),
          minShellVersion: MIN_SHELL_VERSION,
          downloadUrl: `https://github.com/${opts.repoOwner}/releases/download/bundle-v${rhwpVersion}/${archiveName}`,
          sha256,
          sizeBytes,
          releaseNotes: `rhwp ${rhwpVersion} (${sourceCommit}) runtime bundle`,
        },
      };

      const manifestPath = join(opts.archiveDir, 'bundle-manifest.json');
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
      console.log(`[build-rhwp-bundle] Archive written: ${archivePath} (${sizeBytes} bytes, sha256=${sha256})`);
    }
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[build-rhwp-bundle] Failed:', err);
  process.exit(1);
});
