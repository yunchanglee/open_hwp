<p align="center">
  <img src="assets/icons/icon.svg" alt="Open HWP Logo" width="96" height="96" />
</p>

<h1 align="center">Open HWP</h1>

<p align="center">
  오픈소스 <a href="https://github.com/edwardkim/rhwp"><code>edwardkim/rhwp</code></a> (Rust + WASM, MIT License) 기반의<br />
  <strong>Linux · Windows 크로스플랫폼 경량 HWP / HWPX 데스크톱 뷰어·에디터</strong>
</p>

<p align="center">
  <a href="https://github.com/yunchanglee/open_hwp/releases">
    <img src="https://img.shields.io/badge/version-v0.1.1-0F4C81?style=flat-square" alt="Version v0.1.1" />
  </a>
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows-0D9488?style=flat-square" alt="Platform Linux | Windows" />
  <img src="https://img.shields.io/badge/shell-Tauri%20v2-1D4ED8?style=flat-square" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/license-MIT-475569?style=flat-square" alt="MIT License" />
</p>

Tauri v2 데스크톱 셸과 정적 `rhwp` 엔진 번들(HTML / JS / WASM)을 분리한 2계층 아키텍처를 채택하여, **앱 본체를 재빌드하지 않고도 최신 `rhwp` 엔진 업데이트를 백그라운드에서 안전하게 자동 적용**합니다. 모든 문서는 외부 서버로 전송되지 않고 **100% 로컬 PC 내부에서만 처리**됩니다.

---

## 주요 화면

### 1. 시작 화면 (Welcome View)
최근 연 파일 목록(`.hwp`/`.hwpx` 포맷 뱃지), 드래그 앤 드롭, 활성 엔진 버전을 한눈에 확인할 수 있습니다.

![Open HWP 시작 화면](docs/images/welcome.png)

### 2. 멀티 탭 문서 편집 (라이트 모드)
OS 네이티브 메뉴바, 슬림 멀티 탭 바(최대 5개 활성 LRU 캐시 · 미저장 Dirty 보호), 가독성 중심의 확대된 도구모음·스타일바 및 하단 상태바를 제공합니다.

![Open HWP 멀티 탭 편집 화면](docs/images/editor-light.png)

### 3. OS 다크 모드 & 런타임 자동 업데이트 배너
OS 다크 모드 설정(`prefers-color-scheme`)과 실시간 동기화되며, 새 `rhwp` 엔진 번들 준비 시 비침습적 5초 카운트다운 배너(`[지금 적용]` / `[나중에]`)로 안전하게 적용합니다.

![Open HWP 다크 모드 및 업데이트 배너](docs/images/editor-dark.png)

### 4. 설정 · 엔진 상태 및 복구 모달
Desktop Shell 버전 및 활성 `rhwp` 번들 정보, 수동 업데이트 확인, 직전 정상 버전 롤백, 내장 번들 초기화, 테마·세션 복원 옵션을 제공합니다.

![Open HWP 설정 모달](docs/images/settings-modal.png)

### 5. 인앱 인쇄 미리보기 & PDF 저장
팝업 차단 없는 인앱 인쇄 미리보기 오버레이(`Ctrl+P`)와 네이티브 인쇄/PDF 저장 다이얼로그(`print_webview`)를 지원합니다.

![Open HWP 인쇄 미리보기 화면](docs/images/print-preview.png)

---

## 주요 기능

- **HWP / HWPX 열람 · 편집 · 인쇄/PDF 저장**:
  - `.hwp` / `.hwpx` 열기, 새 문서 작성(`blank.hwpx`), 저장(`Ctrl+S`), 다른 이름으로 저장(`Ctrl+Shift+S`), OS 파일 확장자 연결 및 단일 인스턴스 창 포커스
  - 팝업 차단 없는 인앱 인쇄 미리보기 오버레이 및 네이티브 인쇄 / PDF 저장(`Ctrl+P`, `print_webview` + `#oh-print-host`)
- **멀티 탭 및 하이브리드 LRU 메모리 관리**:
  - OS 네이티브 메뉴바(`파일 / 편집 / 보기 / 엔진 / 도움말`) + 슬림 탭 바(`34px`) + Welcome View(최근 연 파일 최대 10건, 드래그 앤 드롭)
  - 최근 활성 탭 최대 5개 WASM 엔진 인스턴스 유지 및 유휴 Clean 탭 자동 절전(클릭 시 즉시 복원)
  - 미저장(`Dirty`) 탭은 절대 강제 절전·종료하지 않으며 최상위 `UnsavedModal`로 보호
- **런타임 번들 자동 업데이트 & 자동 롤백**:
  - HTTPS 전용 다운로드 + GitHub Releases 호스트 화이트리스트 + `bundle-manifest.json` 스트리밍 SHA-256 검증 + `minShellVersion` 호환성 체크 + Zip Slip / Symlink / Zip Bomb 방어
  - 모든 탭이 Clean 상태일 때 5초 카운트다운 배너 후 무중단 리로드, Dirty 탭 존재 시 `WaitingDirty` 대기
  - 새 번들 5초 헬스체크 실패 시 직전 정상 버전 또는 내장 번들로 자동 롤백 및 실패 버전 차단(`blockedVersions`)
- **세션 복원 · OS 다크 모드 · 셸 자체 업데이트 · 가독성 UI**:
  - Clean·파일 기반 열린 탭 목록(`session.json`) 자동 저장 및 재시작 시 복원 토글(파일 더블클릭 실행 시 기존 세션 보존 병합)
  - OS 다크/라이트 모드 실시간 동기화, 초기 FOUC 방지(`public/theme-boot.js`), WCAG AA(4.5:1+) 명도 대비 토큰
  - `tauri-plugin-updater` 기반 Desktop Shell 자체 업데이트 확인·서명 검증·설치 및 안전 재시작(설치 전 미저장 문서 보호)
  - 휴먼 친화적 앱 UI 및 `rhwp` 도구모음·스타일바 확대 폰트 적용
- **100% 로컬 보안 & 한글 폰트 폴백**:
  - 로컬 루프백 서버(`127.0.0.1`, 세션 토큰 검증) + `tauri://` 부모 오리진 브리지
  - 오픈소스 한글 폰트(`Noto Sans KR`, `NanumMyeongjo`, `NanumGothicCoding` WOFF2, SIL OFL 1.1) 기본 번들링

---

## 다운로드 및 설치

[GitHub Releases](https://github.com/yunchanglee/open_hwp/releases)에서 OS별 최신 배포 패키지를 받을 수 있습니다.

- **Linux**: `.deb` (Ubuntu / Debian), `.rpm` (Fedora / RHEL), `.AppImage`
  ```bash
  # Ubuntu / Debian (.deb 설치 예시)
  sudo dpkg -i "Open HWP_0.1.1_amd64.deb"
  ```
- **Windows**: NSIS 설치 프로그램(`.exe`), Windows Installer(`.msi`), 포터블(`.zip`)

---

## 기술 스택

| 계층 | 기술 구성 |
| :--- | :--- |
| **Desktop Shell** | Tauri v2 (Rust), `axum`, `reqwest` (`rustls-tls`), `tauri-plugin-updater`, `tauri-plugin-single-instance`, `tauri-plugin-dialog`, `tauri-plugin-notification`, `tauri-plugin-opener` |
| **Frontend Shell** | TypeScript, Vite |
| **Document Engine** | `@rhwp/editor` / `rhwp-studio` (Rust + WASM 정적 런타임 번들) |
| **Tests** | `cargo test` (`15/15`), Vitest (`15/15`), Playwright E2E & 번들 스모크 (`15/15`) |

---

## 사전 요구 사항

- **Node.js** `20+` (권장 `22`) & `npm`
- **Rust toolchain** (`stable`) & Cargo
- **Linux 빌드 의존성** (Ubuntu / Debian 기준):
  ```bash
  sudo apt-get update && sudo apt-get install -y \
    libwebkit2gtk-4.1-dev libgtk-3-dev \
    libayatana-appindicator3-dev librsvg2-dev libssl-dev \
    patchelf librsvg2-bin imagemagick rpm
  ```
- **Windows 빌드 의존성**: Microsoft Visual Studio C++ Build Tools, WebView2, `choco install imagemagick rsvg-convert`

---

## 개발 환경 실행 및 빌드

```bash
# 1. 의존성 설치
npm install

# 2. 아이콘, 한글 폰트, 빈 HWPX 템플릿, 내장 rhwp 번들 준비
npm run prepare:all

# 3. 개발 모드 실행
npm run tauri:dev
```

### 패키지 빌드 (프로덕션)

```bash
# 프론트엔드 + Tauri 데스크톱 패키지 빌드
npm run tauri:build

# Linux (Ubuntu 24+ 등 최신 환경에서 AppImage strip 호환 필요 시)
NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 npx tauri build --bundles deb,appimage

# 서명 키 없이 로컬 테스트용 패키지만 생성할 경우
NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 npx tauri build --bundles deb,appimage --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

> **CI/CD 자동 릴리즈 (Node 24 호환 GitHub Actions)**:
> - [`.github/workflows/release-app.yml`](.github/workflows/release-app.yml): `v*.*.*` 태그 푸시 시 `ubuntu-22.04`(AppImage, `.deb`, `.rpm`)와 `windows-latest`(NSIS `.exe`, `.msi`, 포터블 `.zip`) 및 서명된 업데이터 아티팩트(`latest.json`, `.sig`)를 자동 빌드해 Draft Release로 업로드합니다.
> - [`.github/workflows/publish-bundle.yml`](.github/workflows/publish-bundle.yml): 6시간 주기 또는 수동 실행(`workflow_dispatch`)으로 최신 `rhwp` 번들(`rhwp-bundle-<ver>.tar.gz` + `bundle-manifest.json`)을 스모크 테스트 후 자동 퍼블리싱합니다.

---

## 테스트 실행

```bash
# 프론트엔드 타입 검사 + 빌드 + Vitest 단위 테스트 (15/15)
npm run build && npm test

# Rust 포맷 / Clippy / 단위·로컬 HTTP 통합 테스트 (15/15)
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --offline --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --offline

# Playwright E2E + 번들 스모크 테스트 (15/15, 최초 1회: npx playwright install chromium)
npx playwright test

# 번들 스모크 테스트만 단독 실행
PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test tests/smoke/bundle-smoke.spec.ts
```

---

## 프로젝트 구조

```text
open_hwp/
├── assets/icons/              # 마스터 벡터 아이콘 (icon.svg, doc-hwp.svg, doc-hwpx.svg)
├── docs/                      # PRD, PLAN, IMPLEMENTATION_PLAN, DESIGN_GUIDE, QA 리포트
│   └── images/                # README 주요 화면 스크린샷
├── public/theme-boot.js       # 초기 FOUC 방지 동기 테마 부트스크랩 스크립트
├── scripts/                   # 아이콘·폰트·빈 HWPX 템플릿·rhwp 번들 준비 스크립트
├── src/                       # Vite + TypeScript 프론트엔드 셸
│   ├── adapter/rhwpAdapter.ts # rhwp 단일 격리 어댑터
│   ├── components/            # TabBar, UpdateBanner, WelcomeView, StatusBar, Modals
│   ├── state/                 # TabManager(LRU), UpdateController, ThemeManager, sessionHelper
│   └── styles/                # DESIGN_GUIDE 기반 Light/Dark WCAG AA 토큰 및 스타일
├── src-tauri/                 # Tauri v2 Rust 백엔드 (로컬 서버·브리지, 파일/세션 I/O, 업데이터)
│   ├── linux/                 # Freedesktop MIME XML, postinst/postrm 스크립트
│   └── windows/hooks.nsh      # NSIS 파일 확장자 연결/복원 훅
├── tests/
│   ├── unit/                  # Vitest 단위 테스트
│   ├── e2e/                   # Playwright Phase 1·2·4 E2E 테스트
│   └── smoke/                 # rhwp 번들 실동작 스모크 테스트
└── .github/workflows/         # 런타임 번들 퍼블리싱 & 데스크톱 릴리즈 CI/CD
```

---

## 라이선스 및 저작권

- **Open HWP**: MIT License — `Copyright. 2026 (주)키텍 Co., Ltd.`
- **엔진**: [`edwardkim/rhwp`](https://github.com/edwardkim/rhwp) — MIT License
- **번들 폰트**: Noto Sans KR, NanumMyeongjo, NanumGothicCoding — SIL Open Font License 1.1
