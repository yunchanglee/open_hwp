import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const outFontsDir = resolve(rootDir, 'src-tauri/resources/fonts');

const FONT_ASSETS = [
  {
    pkg: '@fontsource/noto-sans-kr',
    files: [
      'files/noto-sans-kr-korean-400-normal.woff2',
      'files/noto-sans-kr-korean-700-normal.woff2',
      'files/noto-sans-kr-latin-400-normal.woff2',
      'files/noto-sans-kr-latin-700-normal.woff2',
    ],
    licenseName: 'LICENSE-noto-sans-kr.txt',
  },
  {
    pkg: '@fontsource/nanum-myeongjo',
    files: [
      'files/nanum-myeongjo-korean-400-normal.woff2',
      'files/nanum-myeongjo-korean-700-normal.woff2',
      'files/nanum-myeongjo-latin-400-normal.woff2',
      'files/nanum-myeongjo-latin-700-normal.woff2',
    ],
    licenseName: 'LICENSE-nanum-myeongjo.txt',
  },
  {
    pkg: '@fontsource/nanum-gothic-coding',
    files: [
      'files/nanum-gothic-coding-korean-400-normal.woff2',
      'files/nanum-gothic-coding-latin-400-normal.woff2',
    ],
    licenseName: 'LICENSE-nanum-gothic-coding.txt',
  },
];

mkdirSync(outFontsDir, { recursive: true });

let totalBytes = 0;

for (const group of FONT_ASSETS) {
  const pkgRoot = resolve(rootDir, 'node_modules', group.pkg);
  copyFileSync(resolve(pkgRoot, 'LICENSE'), resolve(outFontsDir, group.licenseName));

  for (const relFile of group.files) {
    const src = resolve(pkgRoot, relFile);
    const base = relFile.split('/').pop();
    const dst = resolve(outFontsDir, base);
    copyFileSync(src, dst);
    totalBytes += statSync(dst).size;
  }
}

const KOREAN_UNICODE_RANGE =
  'U+1100-11FF, U+3130-318F, U+A960-A97F, U+AC00-D7AF, U+D7B0-D7FF';
const LATIN_UNICODE_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+FEFF, U+FFFD';

function buildFontFaceRules(aliases, weights, localNames) {
  const rules = [];
  for (const family of aliases) {
    for (const [weight, woff2Files] of Object.entries(weights)) {
      const localPrefix = localNames
        .map((n) => `local('${n}')`)
        .join(', ');
      for (const file of woff2Files) {
        const srcParts = localPrefix
          ? `${localPrefix}, url('./${file}') format('woff2')`
          : `url('./${file}') format('woff2')`;
        const unicodeRange = file.includes('-latin-')
          ? LATIN_UNICODE_RANGE
          : KOREAN_UNICODE_RANGE;
        rules.push(`@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  unicode-range: ${unicodeRange};
  src: ${srcParts};
}`);
      }
    }
  }
  return rules.join('\n\n');
}

const gothicFaces = buildFontFaceRules(
  [
    'Noto Sans KR',
    '맑은 고딕',
    'Malgun Gothic',
    '함초롬돋움',
    'HCR Dotum',
    '돋움',
    'Dotum',
    '굴림',
    'Gulim',
  ],
  {
    400: [
      'noto-sans-kr-korean-400-normal.woff2',
      'noto-sans-kr-latin-400-normal.woff2',
    ],
    700: [
      'noto-sans-kr-korean-700-normal.woff2',
      'noto-sans-kr-latin-700-normal.woff2',
    ],
  },
  ['Malgun Gothic', '맑은 고딕', 'HCR Dotum', '함초롬돋움', 'Noto Sans KR']
);

const myeongjoFaces = buildFontFaceRules(
  ['NanumMyeongjo', '바탕', 'Batang', '함초롬바탕', 'HCR Batang', '궁서', 'Gungsuh'],
  {
    400: [
      'nanum-myeongjo-korean-400-normal.woff2',
      'nanum-myeongjo-latin-400-normal.woff2',
    ],
    700: [
      'nanum-myeongjo-korean-700-normal.woff2',
      'nanum-myeongjo-latin-700-normal.woff2',
    ],
  },
  ['Batang', '바탕', 'HCR Batang', '함초롬바탕', 'NanumMyeongjo']
);

const codingFaces = buildFontFaceRules(
  ['NanumGothicCoding', '돋움체', 'DotumChe', '굴림체', 'GulimChe', '바탕체', 'BatangChe'],
  {
    400: [
      'nanum-gothic-coding-korean-400-normal.woff2',
      'nanum-gothic-coding-latin-400-normal.woff2',
    ],
  },
  ['NanumGothicCoding', 'DotumChe', '돋움체']
);

const cssContent = `/* Open HWP Bundled Korean Fallback Fonts (SIL Open Font License 1.1) */

${gothicFaces}

${myeongjoFaces}

${codingFaces}
`;

writeFileSync(resolve(outFontsDir, 'fallback-fonts.css'), cssContent, 'utf8');

const mb = (totalBytes / (1024 * 1024)).toFixed(2);
console.log(`[prepare-fonts] Bundled fonts into ${outFontsDir} (${mb} MB)`);
if (totalBytes > 20 * 1024 * 1024) {
  console.warn(`[prepare-fonts] WARNING: Total font size ${mb} MB exceeds 20 MB budget!`);
}
