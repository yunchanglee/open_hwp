import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const dataDir = resolve(__dirname, 'blank-hwpx-data');
const outPath = resolve(rootDir, 'src-tauri/resources/templates/blank.hwpx');

/**
 * Build a minimal valid OWPML (.hwpx) archive with uncompressed `mimetype` entry.
 */
export function buildBlankHwpxBytes() {
  const readPart = (name) => readFileSync(join(dataDir, name), 'utf8');

  return zipSync(
    {
      mimetype: [strToU8('application/hwp+zip'), { level: 0 }],
      'version.xml': strToU8(readPart('version.xml')),
      'META-INF/container.xml': strToU8(readPart('container.xml')),
      'META-INF/container.rdf': strToU8(readPart('container.rdf')),
      'META-INF/manifest.xml': strToU8(readPart('manifest.xml')),
      'Contents/content.hpf': strToU8(readPart('content.hpf')),
      'Contents/header.xml': strToU8(readPart('header.xml')),
      'Contents/section0.xml': strToU8(readPart('section0.xml')),
      'settings.xml': strToU8(readPart('settings.xml')),
    },
    { level: 6 }
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(dirname(outPath), { recursive: true });
  const bytes = buildBlankHwpxBytes();
  writeFileSync(outPath, bytes);
  console.log(`[create-blank-template] Wrote ${outPath} (${bytes.length} bytes)`);
}
