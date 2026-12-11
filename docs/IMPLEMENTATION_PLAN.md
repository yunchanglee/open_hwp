# Open HWP 상세 구현 계획 (Implementation Plan)

- **문서 버전**: v1.0 (확정)
- **작성일**: 2026-12-11
- **기준 문서**: [`docs/PRD.md`](PRD.md) · [`docs/PLAN.md`](PLAN.md) · [`docs/DESIGN_GUIDE.md`](DESIGN_GUIDE.md) ([시안](design-mockup.html))
- **대상 프로젝트**: `open_hwp` (`com.openhwp.app`)

---

## 1. 구현 목표 (Goal Description)

[`docs/PRD.md`](PRD.md)와 [`docs/PLAN.md`](PLAN.md)를 기반으로 **Open HWP (`com.openhwp.app`)** 데스크톱 애플리케이션을 처음부터 끝까지 구현하기 위한 실행 설계서입니다.  
본 문서는 **구현 에이전트가 추가 추측 없이 Phase 0 → Phase 4 순서대로 즉시 착수·검증**할 수 있도록, 파일 단위 생성 목록, Rust/TypeScript 인터페이스 계약, 번들/폰트/아이콘 빌드 파이프라인, 보안 규칙, CI/CD, 테스트 명령까지 구체적으로 정의합니다.

### 핵심 구현 목표
1. **Tauri v2 데스크톱 셸 + 런타임 `rhwp` 번들 2계층 분리**: `rhwp` 원본을 포크·수정하지 않고, 로컬 루프백 HTTP 서버(`127.0.0.1:<port>/<token>/`)로 정적 번들과 오픈소스 한글 폰트를 서빙합니다.
2. **실사용 중심 멀티 탭 MVP (Phase 1)**: OS 네이티브 메뉴바 + 슬림 탭 바 + Welcome View + 하이브리드 LRU 캐시(활성 최대 5탭, Dirty 탭 언로드 금지) + 새 빈 문서 생성 + 최근 파일 + 원자적 저장 + Linux/Windows 앱·문서 아이콘 및 확장자 연결.
3. **안전한 런타임 번들 자동 업데이트 (Phase 2)**: GitHub Releases(`bundle-manifest.json`) 감지 → 비침습 배너 알림 및 자동 다운로드 → SHA-256 + Zip Slip 방어 → `staging/` 격리 및 `current.json` 원자적 교체 → Clean 5초 카운트다운 리로드 / Dirty 보호 → 5초 `ready` 헬스체크 실패 시 자동 롤백(`blockedVersions`).
4. **자동화된 번들 퍼블리싱 및 크로스플랫폼 빌드 (Phase 3)**: GitHub Actions 기반 6시간 주기 `@rhwp/editor`/`rhwp-studio` 번들 스모크 테스트 및 퍼블리싱 + Linux(`.AppImage`, `.deb`, `.rpm`) / Windows(NSIS `.exe`, `.msi`, 포터블) 릴리즈 빌드.

---

## 2. 확정 전제 조건 (Confirmed Prerequisites)

- **로컬 사전 환경 설치 승인 완료 (Phase 0)**: 현재 개발 머신(Zorin OS 18.2 / Ubuntu 24.04 `noble`, Node `v22.24.0`, npm `10.9.9`)에서 `rustup` 및 Tauri v2 시스템 패키지(`libwebkit2gtk-4.1-dev` 등) 설치는 **구현 에이전트가 Phase 0에서 직접 진행**합니다.
- **Git / GitHub 저장소**: 아직 미생성 상태이며 현재 프로젝트명(`open_hwp`)으로 GitHub에 생성 예정입니다.
  - 코드상 매니페스트 URL은 `OPEN_HWP_MANIFEST_URL` 환경변수(컴파일 타임 `option_env!`)로 주입 가능하게 설계하고, 기본값은 `https://github.com/<GITHUB_OWNER>/open_hwp/releases/download/bundle-latest/bundle-manifest.json` 플레이스홀더로 설정합니다. (GitHub 원격 저장소 연결 시 `<GITHUB_OWNER>`를 실제 소유자 ID로 치환)
- **`rhwp` 정적 번들 소싱 전략**: `@rhwp/editor` npm 패키지는 기본적으로 원격 `studioUrl`(`https://edwardkim.github.io/rhwp/`)을 iframe으로 임베드하는 SDK 래퍼이므로, `scripts/build-rhwp-bundle.mjs`는 **1) `@rhwp/editor` 내 정적 번들 포함 여부 우선 검사 → 2) 미포함 시 `edwardkim/rhwp`의 `gh-pages` 정적 산출물을 추출해 로컬 패키징 + `@font-face` 주입 훅 추가**하는 하이브리드 전략을 사용합니다.

---

## 3. 전체 아키텍처 개요

```mermaid
flowchart LR
    subgraph Frontend["Frontend Shell (Vite + TypeScript)"]
        MAIN["main.ts"]
        TM["TabManager<br/>(LRU max 5, Dirty 보호)"]
        ADP["RhwpAdapter<br/>(@rhwp/editor / postMessage)"]
        UC["UpdateController<br/>(State Machine + 5s Countdown)"]
        UI["TabBar / WelcomeView /<br/>UpdateBanner / StatusBar / SettingsModal"]
    end

    subgraph Backend["Desktop Shell (Tauri v2 / Rust)"]
        LIB["lib.rs (IPC Commands + Plugins)"]
        MENU["menu.rs (Native Menu)"]
        FOPS["file_ops.rs (Atomic Save + Blank HWPX)"]
        SRV["local_server.rs<br/>(127.0.0.1:port/:token/bundle & /fonts)"]
        UPD["bundle_updater.rs<br/>(Manifest + HTTPS + SHA256 + ZipSlip + Rollback)"]
        ST["state.rs (AppState + current.json + settings.json)"]
    end

    subgraph Storage["Local Storage"]
        RES["resources/builtin-bundle & fonts"]
        DATA["app_data/bundles/{releases,staging,current.json}"]
    end

    MAIN --> TM & UC & UI
    TM --> ADP
    ADP <-->|"http://127.0.0.1:port/:token/bundle/"| SRV
    MAIN <-->|"Tauri invoke / listen"| LIB
    LIB --> MENU & FOPS & SRV & UPD & ST
    SRV --> RES & DATA
    UPD --> DATA
```

---

## 4. 단계별 변경 명세 (Proposed Changes)

구현 에이전트는 **Component 0 → Component 6** 순서로 진행하며, 각 컴포넌트 완료 시 해당하는 단위 테스트 및 빌드를 통과한 뒤 다음 컴포넌트로 넘어갑니다.

---

### Component 0: 개발 환경 사전 준비 및 Git 초기화 (Prerequisites)

현재 머신(Zorin OS 18.2 / Ubuntu 24.04 `noble`)에서 Tauri v2 빌드 및 아이콘 생성을 위해 아래 사전 환경을 준비합니다.

1. **Git 저장소 초기화** (추후 GitHub `open_hwp` 원격 저장소 생성 시 `origin` 연결):
   ```bash
   cd /home/andrew/git/open_hwp
   git init -b main
   ```
2. **Rust 툴체인 설치 (`rustup`)**:
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
   source "$HOME/.cargo/env"
   rustc --version && cargo --version
   ```
3. **Linux Tauri v2 시스템 의존성 및 아이콘 도구 설치**:
   ```bash
   sudo apt-get update
   sudo apt-get install -y \
     build-essential pkg-config curl wget file \
     libwebkit2gtk-4.1-dev libgtk-3-dev \
     libayatana-appindicator3-dev librsvg2-dev libssl-dev \
     patchelf librsvg2-bin imagemagick
   ```

#### [NEW] `.gitignore`
- `node_modules/`, `dist/`, `src-tauri/target/`, `src-tauri/resources/builtin-bundle/`, `src-tauri/resources/fonts/`, `*.log`, `.DS_Store`, `coverage/` 등 빌드 산출물 및 대용량 생성 리소스 제외(단, `assets/icons/*.svg` 및 스크립트는 추적).

---

### Component 1: 프로젝트 스캐폴딩 및 Tauri v2 기본 설정 (Phase 1 기반)

프론트엔드(Vite + TypeScript + Vitest)와 Rust 백엔드(Tauri v2)의 기본 골격과 보안 권한(Capabilities)을 구성합니다.

#### [NEW] `package.json`
- 주요 의존성:
  - `dependencies`: `@tauri-apps/api` (`^2.2.0`), `@tauri-apps/plugin-dialog` (`^2.2.0`), `@tauri-apps/plugin-notification` (`^2.2.0`), `@tauri-apps/plugin-opener` (`^2.2.0`), `@rhwp/editor` (`latest`)
  - `devDependencies`: `@tauri-apps/cli` (`^2.2.0`), `vite` (`^6.0.0`), `typescript` (`^5.7.0`), `vitest` (`^3.0.0`), `jsdom` (`^26.0.0`), `@playwright/test` (`^1.50.0`), `@fontsource/noto-sans-kr`, `@fontsource/nanum-myeongjo`, `@fontsource/nanum-gothic-coding`, `tar`, `fflate`
- 주요 npm scripts:
  ```json
  {
    "scripts": {
      "dev": "vite",
      "build": "tsc --noEmit && vite build",
      "test": "vitest run",
      "prepare:fonts": "node scripts/prepare-fonts.mjs",
      "prepare:icons": "bash scripts/generate-icons.sh",
      "prepare:bundle": "node scripts/build-rhwp-bundle.mjs --builtin",
      "prepare:all": "npm run prepare:icons && npm run prepare:fonts && npm run prepare:bundle",
      "tauri": "tauri",
      "tauri:dev": "tauri dev",
      "tauri:build": "tauri build"
    }
  }
  ```

#### [NEW] `tsconfig.json` & `vite.config.ts` & `index.html`
- `vite.config.ts`: `clearScreen: false`, `server.port: 1420`, `strictPort: true`, `build.target: ['es2021', 'chrome105', 'safari15']`.
- `index.html`: `<div id="app"></div>` 루트 컨테이너 및 CSP 설정(`frame-src http://127.0.0.1:*; connect-src 'self' http://127.0.0.1:* ipc: http://ipc.localhost;`).

#### [NEW] `src-tauri/Cargo.toml`
- Tauri v2 + 핵심 크레이트 구성:
  ```toml
  [package]
  name = "open-hwp"
  version = "0.1.0"
  edition = "2021"

  [lib]
  name = "open_hwp_lib"
  crate-type = ["staticlib", "cdylib", "rlib"]

  [build-dependencies]
  tauri-build = { version = "2", features = [] }

  [dependencies]
  tauri = { version = "2", features = ["protocol-asset"] }
  tauri-plugin-dialog = "2"
  tauri-plugin-single-instance = "2"
  tauri-plugin-notification = "2"
  tauri-plugin-opener = "2"
  serde = { version = "1", features = ["derive"] }
  serde_json = "1"
  tokio = { version = "1", features = ["full"] }
  axum = "0.8"
  tower-http = { version = "0.6", features = ["fs", "set-header"] }
  reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "stream", "json"] }
  sha2 = "0.10"
  hex = "0.4"
  flate2 = "1"
  tar = "0.4"
  semver = "1"
  rand = "0.8"
  chrono = { version = "0.4", features = ["serde"] }
  thiserror = "2"
  tracing = "0.1"
  tracing-subscriber = "0.3"
  url = "2"
  ```
  > `reqwest`는 Linux 배포판별 OpenSSL 버전 차이를 피하기 위해 `rustls-tls`를 사용합니다.

#### [NEW] `src-tauri/tauri.conf.json`
- 핵심 설정 항목:
  - `productName`: `"Open HWP"`, `identifier`: `"com.openhwp.app"`
  - `app.windows[0]`: `title: "Open HWP"`, `width: 1280`, `height: 860`, `minWidth: 800`, `minHeight: 600`, `decorations: true` (OS 네이티브 메뉴바/타이틀바 사용)
  - `bundle.active: true`, `targets: ["appimage", "deb", "rpm", "nsis", "msi"]`
  - `bundle.icon`: `["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.ico"]`
  - `bundle.resources`: `["resources/builtin-bundle/**/*", "resources/fonts/**/*", "resources/templates/**/*", "resources/icons/**/*"]`
  - `bundle.fileAssociations`:
    ```json
    [
      {
        "ext": ["hwp"],
        "name": "Hancom HWP Document",
        "description": "Hangul Word Processor Document (.hwp)",
        "mimeType": "application/x-hwp",
        "role": "Editor"
      },
      {
        "ext": ["hwpx"],
        "name": "Hancom HWPX Document",
        "description": "OWPML Hangul Document (.hwpx)",
        "mimeType": "application/vnd.hancom.hwpx",
        "role": "Editor"
      }
    ]
    ```

#### [NEW] `src-tauri/capabilities/default.json`
- `core:default`, `dialog:default`, `notification:default`, `opener:default` 권한만 최소 권한 원칙으로 부여.

---

### Component 2: 아이콘 · 한글 폰트 · `rhwp` 번들 · 빈 문서 템플릿 파이프라인

#### [NEW] `assets/icons/icon.svg`, `assets/icons/doc-hwp.svg`, `assets/icons/doc-hwpx.svg`
- **`icon.svg`** (`1024x1024` viewBox): 블루/틸 그라데이션(`#0F4C81` → `#14B8A6`) 둥근 스퀘어클 + 접힌 흰색 문서 시트 + 기하학 한글 모티프(`ㅎ` + 문서 라인). `16px`에서도 선명하도록 스트로크/대비 설계.
- **`doc-hwp.svg` / `doc-hwpx.svg`**: 문서 시트 + 하단 고대비 `HWP`(블루) / `HWPX`(틸) 뱃지.
- `src/assets/logo.svg`로도 복사해 Welcome View/About 다이얼로그에서 공유.

#### [NEW] `scripts/generate-icons.sh`
- `assets/icons/icon.svg`로부터 `npx tauri icon assets/icons/icon.svg` 실행하여 `src-tauri/icons/` 일괄 생성(32, 128, 256, 512 PNG 및 멀티 레이어 Windows `.ico`).
- `rsvg-convert` + `magick`(또는 `convert`)으로 `doc-hwp.svg` / `doc-hwpx.svg`를 멀티 해상도 `src-tauri/resources/icons/doc-hwp.ico`, `doc-hwpx.ico` 및 Linux MIME SVG(`application-x-hwp.svg`, `application-vnd.hancom.hwpx.svg`)로 생성.

#### [NEW] `scripts/prepare-fonts.mjs`
- `@fontsource/noto-sans-kr`(400, 700), `@fontsource/nanum-myeongjo`(400, 700), `@fontsource/nanum-gothic-coding`(400)에서 `.woff2` 파일 및 `LICENSE`(OFL 1.1) 추출 → `src-tauri/resources/fonts/` 배치.
- 폰트 폴백 매핑 CSS(`src-tauri/resources/fonts/fallback-fonts.css`) 자동 생성:
  - `'맑은 고딕'`, `'Malgun Gothic'`, `'함초롬돋움'`, `'HCR Dotum'`, `'돋움'`, `'Dotum'`, `'굴림'`, `'Gulim'` → `local(...)` 우선 후 번들 `Noto Sans KR` WOFF2 폴백
  - `'바탕'`, `'Batang'`, `'함초롬바탕'`, `'HCR Batang'`, `'궁서'` → `local(...)` 우선 후 번들 `NanumMyeongjo` WOFF2 폴백
  - `'돋움체'`, `'굴림체'`, `'바탕체'` → 번들 `NanumGothicCoding` WOFF2 폴백
- 총 번들 폰트 크기 검증(20MB 초과 시 경고).

#### [NEW] `scripts/build-rhwp-bundle.mjs`
- 동작 흐름:
  1. `node_modules/@rhwp/editor` 버전(`rhwpVersion`) 조회 및 패키지 내부 정적 번들 존재 여부 확인.
  2. 패키지가 원격 `studioUrl` 래퍼인 경우, `edwardkim/rhwp`의 `gh-pages` 브랜치 정적 산출물(shallow clone `--depth 1 --branch gh-pages https://github.com/edwardkim/rhwp.git`)을 임시 디렉토리로 가져와 `index.html`, `assets/`, `*.wasm` 추출.
  3. 추출된 `index.html`에 다음 경량 부트스트랩 주입(원본 번들 로직 수정 없이 `<head>` 끝에만 삽입):
     - 쿼리 파라미터 `?fontsCss=<url>`가 전달되면 `<link rel="stylesheet" href="...">`를 동적 추가(번들 한글 폰트 적용)
     - 부팅 실패 시 부모 창으로 `{ type: 'open-hwp:error', message }` 전송하는 `window.onerror`/`unhandledrejection` 리스너
  4. `bundle-meta.json` 생성: `{ version, rhwpVersion, sourceCommit, builtAt, minShellVersion }`.
  5. 모드 분기:
     - `--builtin`: `src-tauri/resources/builtin-bundle/`에 복사 (오프라인·복구용 내장 번들)
     - `--archive <outDir>`: `rhwp-bundle-<version>.tar.gz` 생성 + SHA-256 계산 + `bundle-manifest.json` 생성 (CI 퍼블리싱용).

#### [NEW] `scripts/create-blank-template.mjs` & `src-tauri/resources/templates/blank.hwpx`
- 표준 OWPML 최소 구조(`mimetype`, `version.xml`, `META-INF/container.xml`, `META-INF/manifest.xml`, `Contents/content.hpf`, `Contents/header.xml`, `Contents/section0.xml`)를 ZIP(무압축 `mimetype` 첫 엔트리 준수)으로 생성해 `src-tauri/resources/templates/blank.hwpx` 저장.
- `rhwp` 스모크 테스트에서 이 `blank.hwpx`가 오류 없이 로드·편집·재저장되는지 반드시 검증.

---

### Component 3: Rust 백엔드 코어 (로컬 서버 · 파일 I/O · 네이티브 메뉴 · 영속 상태)

#### [NEW] `src-tauri/src/state.rs`
- `AppState` (Tauri Managed State):
  - `shell_version: String` (`env!("CARGO_PKG_VERSION")`)
  - `session_token: String` (CSPRNG 32바이트 hex)
  - `server_port: u16`
  - `active_bundle_dir: Arc<RwLock<PathBuf>>` (런타임 원자적 루트 전환용)
  - `bundle_meta: Arc<RwLock<ActiveBundleMeta>>`
  - `settings: Arc<RwLock<AppSettings>>`
  - `recent_files: Arc<RwLock<Vec<RecentFileEntry>>>`
  - `initial_files: Arc<Mutex<Vec<String>>>` (앱 시작 시 CLI 인자로 전달된 `.hwp`/`.hwpx` 경로)
  - `update_lock: Arc<tokio::sync::Mutex<()>>` (중복 업데이트 체크 방지)
- 영속 경로 헬퍼:
  - `bundles_dir()` → `app_data_dir()/bundles/` (`releases/`, `staging/`, `current.json`)
  - `settings_path()` → `app_config_dir()/settings.json`
  - `recent_files_path()` → `app_data_dir()/recent-files.json`

#### [NEW] `src-tauri/src/local_server.rs`
- `axum` 기반 비동기 HTTP 서버를 `127.0.0.1:0`으로 바인딩하고 OS 할당 포트 반환.
- 라우팅:
  - `GET /{token}/bundle/{*path}` 및 `GET /{token}/bundle/` → `token == session_token` 검증 실패 시 `403 Forbidden`. 일치 시 `active_bundle_dir.read()`에서 경로 정규화(디렉토리 트래버설 방지) 후 파일 서빙.
  - `GET /{token}/fonts/{*path}` → `resources/fonts/`에서 정적 서빙.
- 응답 헤더 강제:
  - `.wasm` → `application/wasm`, `.js`/`.mjs` → `application/javascript`, `.css` → `text/css`, `.woff2` → `font/woff2`
  - `Cache-Control: no-store` (번들 교체 시 구버전 캐시 잔존 방지)
  - `Access-Control-Allow-Origin: *` (같은 루프백 내 폰트/WASM 로딩 허용; 토큰으로 접근 격리)

#### [NEW] `src-tauri/src/file_ops.rs`
- Tauri Commands:
  - `open_file_dialog`: `tauri_plugin_dialog`로 `.hwp`, `.hwpx` 멀티 선택
  - `save_file_dialog`: 기본 파일명/포맷 필터 적용
  - `read_file_bytes`: 파일 크기 상한 확인 및 바이너리 읽기
  - `write_file_atomic`: 동일 디렉토리에 `.open-hwp-<rand>.tmp` 생성 → 전체 바이트 기록 → `sync_all()` → `std::fs::rename`으로 원자적 덮어쓰기 (Windows에서 대상 파일 존재 시 안전 교체 처리 포함)
  - `create_blank_document`: 내장 `resources/templates/blank.hwpx` 바이트 반환
- 최근 파일 관리 (`get_recent_files`, `add_recent_file`, `clear_recent_files`): 최대 10건, 중복 시 최상단 이동, `exists` 플래그 반환.

#### [NEW] `src-tauri/src/menu.rs`
- `docs/PLAN.md` 2.2절의 네이티브 메뉴바(`파일`, `편집`, `보기`, `엔진`, `도움말`)를 Tauri v2 `tauri::menu::MenuBuilder`로 생성.
- 메뉴 항목 클릭 시 `app.emit("native-menu-action", MenuActionPayload { action })` 발행.
- 최근 파일 변경 시 `파일 > 최근 연 파일` 서브메뉴를 동적 갱신하는 헬퍼 제공.

#### [NEW] `src-tauri/src/lib.rs` & `src-tauri/src/main.rs`
- 플러그인 등록:
  - `tauri_plugin_single_instance::init(|app, argv, _cwd| { ... })`: 2번째 인스턴스 실행 시 인자에서 `.hwp`/`.hwpx` 경로 추출 → 기존 메인 창 포커스(`unminimize` + `set_focus`) + `os-open-files` 이벤트 발행.
  - `tauri_plugin_dialog`, `tauri_plugin_notification`, `tauri_plugin_opener`.
- 부트스트랩 순서:
  1. `current.json` 로드 → 활성 번들 디렉토리 검증(없거나 손상 시 `previousVersion` → `builtin-bundle` 폴백).
  2. `local_server::start(...)` 실행.
  3. 네이티브 메뉴 및 `AppState` 등록.
  4. 시작 후 1초 지연 비동기 태스크로 `bundle_updater::spawn_background_checker(...)` 시작 (설정 `autoUpdate == true` 시).

---

### Component 4: 프론트엔드 셸 (`RhwpAdapter` · `TabManager` · UI)

#### [NEW] `src/types/ipc.ts` & `src/types/tab.ts`
- `BootstrapInfo`, `AppSettings`, `RecentFileEntry`, `UpdateStatusEvent`, `DocumentTab`, `TabSnapshot` 등 `docs/PLAN.md` 4.2~4.3절과 1:1 일치하는 TypeScript 타입 정의.

#### [NEW] `src/adapter/rhwpAdapter.ts`
- **단일 격리 레이어**: `@rhwp/editor`의 `createStudio` / `createEditor`만 이 파일에서 import.
- 핵심 구현 사항:
  - `mount(container, bundleUrl, { fontsBaseUrl, timeoutMs })`:
    - `studioUrl`에 `?fontsCss=${encodeURIComponent(`${fontsBaseUrl}/fallback-fonts.css`)}` 부착.
    - `Promise.race([createStudio(container, { studioUrl }), timeoutPromise(timeoutMs)])`로 **5초 `ready` 헬스체크** 보장.
    - iframe 내부에서 `open-hwp:error` 메시지 수신 시 즉시 reject하여 롤백 트리거로 전달.
  - `loadFile(bytes, fileName)`: `bytes.buffer` 복사본(Transferable 안전성)으로 `studio.loadFile(...)` 호출.
  - `exportFile(format)`: `format === 'hwpx' ? studio.exportHwpx() : studio.exportHwp()` 호출 후 `Uint8Array` 반환.
  - `onDirtyChange(cb)`: `rhwp`의 변경 이벤트 구독(특정 `rhwp` 버전에서 `onChange`가 미노출일 경우, 입력/키보드/명령 후크 + 주기적 변경 감지 폴백 포함).
  - `print()`: `studio.print?.()` 또는 iframe `contentWindow.print()` 호출.
  - `unmount()`: 인스턴스 파괴 및 iframe DOM 제거, 이벤트 리스너 해제.

#### [NEW] `src/state/tabManager.ts`
- 멀티 탭 상태 + **하이브리드 LRU 캐시 (`MAX_ACTIVE_IFRAMES = 5`)** 구현:
  - `openFiles(paths)`: 이미 열린 `filePath`면 해당 탭 활성화; 신규면 탭 생성 후 `read_file_bytes` → `RhwpAdapter.mount` → `loadFile` → `add_recent_file`.
  - `createBlankTab()`: `create_blank_document('hwpx')` 호출 → `"제목 없음 N.hwpx"` 탭 생성(`filePath: null`, `isDirty: false`).
  - `enforceLruLimit()`:
    - 현재 마운트된(`lifecycle === 'active' | 'background'`) 탭 수가 `5`를 초과하면, **`!tab.isDirty && tab.id !== activeTabId`**인 탭 중 `lastAccessedAt`이 가장 오래된 탭의 `adapter.unmount()` 실행 후 `lifecycle = 'suspended'`로 전환.
    - Dirty 탭은 절대 언로드하지 않음.
  - `activateTab(tabId)`: `suspended` 상태면 로컬 파일에서 재마운트·재로드; `background`면 `display: block` 전환(즉시 표시).
  - `saveTab(tabId, saveAs)`: `filePath === null || saveAs`면 `save_file_dialog` 호출 → `adapter.exportFile` → `write_file_atomic` → `isDirty = false` → 업데이트 대기 상태 재평가(`UpdateController.onDirtyStateChanged`).
  - `closeTab(tabId)` / `confirmAppClose()`: Dirty 탭이 있으면 네이티브 확인 다이얼로그(`저장` / `저장 안 함` / `취소`) 표시.
  - `createReloadSnapshot()` / `restoreFromSnapshot(newBundleUrl)`: 런타임 번들 교체 시 모든 열려 있던 Clean 탭의 경로·활성 탭 ID를 보존했다가 새 번들로 안전하게 재마운트.

#### [NEW] `src/components/TabBar.ts`, `WelcomeView.ts`, `StatusBar.ts`, `SettingsModal.ts`, `src/styles/main.css`
- **TabBar**: 높이 `34px`, 파일명 + Dirty 인디케이터(`•`) + 닫기(`×`) + `+` 새 문서 버튼 + 가로 스크롤/툴팁.
- **WelcomeView**: 열린 탭이 0개일 때 표시. 로고, `[파일 열기]`, `[새 문서]`, 드래그 앤 드롭 존(Tauri `onDragDropEvent` 연동), 최근 파일 10건 목록.
- **StatusBar**: 높이 `24px`, 파일 경로·포맷·저장 상태 및 우측 `Engine: rhwp vX.Y.Z` 버튼(클릭 시 설정 모달 엔진 탭 오픈).
- **SettingsModal**: 3개 탭(엔진 업데이트 설정 / 엔진 상태·수동 체크·롤백·초기화 / 번들 한글 폰트 목록·최근 파일 비우기) + About/오픈소스 라이선스 모달.

#### [NEW] `src/main.ts`
- `get_bootstrap_info` 호출 → UI 초기화 → `native-menu-action`, `os-open-files`, `bundle-update-status`, `onCloseRequested`, 전역 단축키(`Ctrl+N/O/S/Shift+S/P/W/Tab/1-9/,`) 바인딩 → `initialFiles`가 있으면 즉시 탭으로 오픈.

---

### Component 5: 런타임 번들 자동 업데이터 & 롤백 시스템 (Phase 2)

#### [NEW] `src-tauri/src/bundle_updater.rs`
- 핵심 상수 및 구조:
  - `MANIFEST_URL`: `option_env!("OPEN_HWP_MANIFEST_URL")` 우선, 미지정 시 기본값 `https://github.com/<GITHUB_OWNER>/open_hwp/releases/download/bundle-latest/bundle-manifest.json` (GitHub 저장소 생성 후 소유자 ID로 갱신; 플레이스홀더 상태에서는 오프라인과 동일하게 안전하게 스킵).
  - 허용 호스트 화이트리스트: `["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com", "api.github.com"]` (HTTPS 강제, 비허용 리다이렉트 거부; 단, 로컬 E2E 테스트용 `OPEN_HWP_ALLOW_LOCALHOST_MANIFEST=1` 디버그 플래그는 `#[cfg(debug_assertions)]`에서만 허용).
- 실행 파이프라인 (`run_update_check(app, manual)`):
  1. `update_lock` 획득(중복 실행 방지) → `bundle-update-status: Checking` 발행.
  2. 5초 타임아웃으로 `bundle-manifest.json` GET. 오프라인/타임아웃이고 `!manual`이면 조용히 `Idle` 복귀.
  3. `semver::Version` 비교:
     - `latest.version <= activeVersion` 이거나 `blockedVersions`에 포함 → `Idle` 반환.
     - `latest.minShellVersion > shellVersion` → `ShellUpgradeRequired` 발행 후 종료.
  4. `Downloading` 발행 → 스트리밍 다운로드(`staging/<ver>.tar.gz`), 5% 단위로 진행률 이벤트 발행 + 동시 SHA-256 해시 계산.
  5. `Verifying` 발행 → 계산된 SHA-256과 `manifest.latest.sha256` 대소문자 무시 일치 검증. 불일치 시 임시 파일 삭제 및 `Failed` 발행.
  6. `Staging` 발행 → `.tar.gz` 압축 해제 시 **Zip Slip 방어**:
     - 모든 tar 엔트리 검사: 절대경로(`is_absolute()`), `Component::ParentDir`(`..`), 심볼릭/하드링크 거부.
     - 필수 파일(`index.html`, `bundle-meta.json`, 최소 1개 `*.wasm`) 존재 검증.
  7. `staging/<ver>` → `releases/<ver>` 이동 후 `current.json` 원자적 갱신(`activeVersion = new`, `previousVersion = old`) + 구버전 정리(활성 + 직전 1개 외 모두 삭제).
  8. 프론트엔드에 `ReadyToApply { version, releaseNotes }` 이벤트 발행.
- 롤백 커맨드 (`rollback_bundle`):
  - `failedVersion`을 `blockedVersions`에 추가.
  - `previousVersion` 디렉토리가 유효하면 복원, 아니면 `builtin-bundle`로 폴백.
  - `active_bundle_dir` `RwLock` 즉시 교체 + `current.json` 원자적 저장 + 새 `bundleUrl` 반환.

#### [NEW] `src/state/updateController.ts` & `src/components/UpdateBanner.ts`
- `docs/PLAN.md` 3.1~3.2절의 상태 머신 및 배너 UX 100% 구현:
  - `ReadyToApply` 수신 시 `tabManager.hasDirtyTabs()` 확인:
    - **`true` (Dirty 탭 존재)**: `WaitingDirty` 상태 유지 (`[모두 저장 후 적용]` / `[다음 실행 시 적용]`). 사용자가 모든 Dirty 탭을 저장하거나 닫으면 자동으로 `CountdownApply` 전환.
    - **`false` (모든 탭 Clean)**: `CountdownApply` 진입 → 5초 카운트다운 표시(`[지금 적용]` / `[나중에]`).
  - 5초 만료 또는 `[지금 적용]` 클릭 시:
    1. `const snapshot = tabManager.createReloadSnapshot()`
    2. `const { bundleUrl, bundleVersion } = await invoke('switch_to_staged_bundle', { version })`
    3. `await tabManager.reloadWithBundle(bundleUrl, 5000)` (5초 `ready` 헬스체크)
    4. 성공 시 `Applied` 상태 + 상태바 버전 갱신 + 선택적 OS 알림(`tauri-plugin-notification`) + 5초 후 배너 자동 숨김.
    5. 실패(타임아웃/WASM 에러) 시 `const fb = await invoke('rollback_bundle', { failedVersion: version })` → `tabManager.reloadWithBundle(fb.bundleUrl, 5000)` → `RolledBack` 경고 배너 + OS 알림.

---

### Component 6: Linux / Windows OS 통합 및 GitHub Actions CI/CD (Phase 3)

#### [NEW] `src-tauri/linux/open-hwp.xml` & `src-tauri/linux/postinst.sh`
- Freedesktop MIME 정의(`application/x-hwp` → `*.hwp`, `application/vnd.hancom.hwpx` → `*.hwpx`) 및 `.deb`/`.rpm` 설치 후 `update-mime-database`, `update-desktop-database`, `gtk-update-icon-cache` 실행.

#### [NEW] `src-tauri/windows/hooks.nsh`
- NSIS 설치 시 `.hwp` / `.hwpx` 확장자에 `doc-hwp.ico` / `doc-hwpx.ico` 기본 아이콘 레지스트리 등록 및 제거 시 정리.

#### [NEW] `tests/smoke/bundle-smoke.spec.ts`
- Playwright 스모크 테스트:
  1. 생성된 번들을 로컬 HTTP 서버로 서빙
  2. `ready` 핸드셰이크 5초 이내 통과 확인
  3. 샘플 `.hwpx`(`blank.hwpx`) 및 테스트 `.hwp` 파일 로드 후 렌더링 오류 없음 확인
  4. `exportHwpx()` / `exportHwp()` 바이트 길이 > 0 확인

#### [NEW] `.github/workflows/publish-bundle.yml`
- `schedule: '0 */6 * * *'` + `workflow_dispatch`.
- `${{ github.repository }}` 동적 컨텍스트를 사용해 저장소 소유자 하드코딩 제거.
- `@rhwp/editor` 및 `edwardkim/rhwp` `gh-pages` 최신 커밋/버전 확인 → 기존 `bundle-latest` 매니페스트와 비교해 변경 시에만 실행.
- `node scripts/build-rhwp-bundle.mjs --archive dist-bundle` → Playwright 스모크 테스트 실행 → 통과 시 GitHub Releases(`bundle-v<ver>` 및 `bundle-latest` 태그에 `.tar.gz` + `bundle-manifest.json` 업로드).

#### [NEW] `.github/workflows/release-app.yml`
- `v*.*.*` 태그 푸시 시 트리거.
- 빌드 시 `OPEN_HWP_MANIFEST_URL="https://github.com/${{ github.repository }}/releases/download/bundle-latest/bundle-manifest.json"` 자동 주입.
- 매트릭스:
  - `ubuntu-22.04`: `prepare:all` → `tauri-apps/tauri-action` → `.AppImage`, `.deb`, `.rpm` 업로드
  - `windows-latest`: `prepare:all` → `tauri-apps/tauri-action` → NSIS `.exe`, `.msi`, 포터블 `.zip` 업로드

---

### Component 7: Phase 4 고도화 (후속 이터레이션)

- **세션 자동 복원**: 앱 종료 시 Clean 탭 경로 목록을 `session.json`에 저장하고 재실행 시 자동 복원(설정 토글).
- **OS 다크 모드 동기화**: `prefers-color-scheme` 및 Tauri `window.theme()` 변경 감지해 셸 CSS 변수 동기화.
- **Desktop Shell 자체 업데이트**: `tauri-plugin-updater` 연동하여 `ShellUpgradeRequired` 발생 시 앱 본체 원클릭 업데이트 지원.

---

## 5. 검증 계획 (Verification Plan)

### 5.1 자동화 테스트 (Automated Tests)

구현 에이전트는 각 단계 완료 시 아래 자동화 검증을 모두 통과해야 합니다.

1. **Rust 백엔드 단위 테스트 (`src-tauri/`)**
   ```bash
   cd /home/andrew/git/open_hwp/src-tauri
   cargo fmt --check
   cargo clippy --all-targets -- -D warnings
   cargo test
   ```
   - 필수 포함 단위 테스트 목록:
     - `local_server`: 정상 세션 토큰 200 응답, 잘못된 토큰 403 거부, `../` 경로 탈출 차단, `.wasm` MIME 헤더 및 `Cache-Control: no-store` 검증
     - `bundle_updater`: SHA-256 일치/불일치 검증, Zip Slip(`../evil.txt`, 심볼릭 링크) 거부, `minShellVersion` 호환성 체크, `current.json` 원자적 저장/롤백/`blockedVersions` 동작, 구버전 자동 정리(2개 초과 시 삭제)
     - `file_ops`: `write_file_atomic` 덮어쓰기 무결성, `blank.hwpx` ZIP 구조 유효성

2. **프론트엔드 타입·단위 테스트 (`src/`)**
   ```bash
   cd /home/andrew/git/open_hwp
   npm run build
   npm test
   ```
   - 필수 포함 Vitest 테스트 목록:
     - `TabManager`: 중복 경로 재활성화, 7개 탭 오픈 시 LRU 5탭 유지 및 오래된 Clean 탭 절전(`suspended`), **Dirty 탭 6개 이상 시 절전 방지** 검증
     - `UpdateController`: Clean 5초 카운트다운 → 리로드 성공(`Applied`), `[나중에]` 취소, Dirty 존재 시 `WaitingDirty` 유지 후 저장 완료 시 전환, 5초 `ready` 타임아웃 시 `rollback_bundle` 호출(`RolledBack`)

3. **번들 스모크 테스트 (Playwright)**
   ```bash
   cd /home/andrew/git/open_hwp
   npm run prepare:all
   npx playwright test tests/smoke/bundle-smoke.spec.ts
   ```

4. **데스크톱 앱 패키징 빌드 검증 (Linux 로컬)**
   ```bash
   cd /home/andrew/git/open_hwp
   npm run tauri:build
   ```
   - `.AppImage`, `.deb` 산출물 생성 및 패키지 크기(목표 35~50MB 범위) 확인.

### 5.2 수동 검증 시나리오 (Manual Verification)

[`docs/PLAN.md`](PLAN.md) 섹션 7.2의 QA 체크리스트를 따라 최종 검증합니다.

1. **TC-01 (파일 연결 & 싱글 인스턴스)**: Linux(`.deb` 설치 후) 및 Windows(NSIS 설치 후) 파일 관리자에서 `.hwp` 더블클릭 → 두 번째 `.hwpx` 더블클릭 시 단일 창에 2개 탭으로 열리고 두 번째 탭 활성화 확인.
2. **TC-02 (멀티 탭 LRU)**: 문서 7개 오픈(2개 수정 후 미저장) → 탭 전환 시 미저장 2개는 내용 보존, 오래된 Clean 탭은 재클릭 시 정상 재로드 확인.
3. **TC-03 & TC-04 (런타임 자동 업데이트 & Dirty 보호)**: 디버그 로컬 테스트 매니페스트 URL(`OPEN_HWP_MANIFEST_URL`)로 새 버전 배포 시뮬레이션 → Clean 상태에서 알림·진행률·5초 카운트다운·자동 리로드·탭 복원 확인 / Dirty 상태에서 강제 리로드 없이 대기 후 저장 시 적용 확인.
4. **TC-05 (무결성 & 자동 롤백)**: SHA-256 변조 번들 차단 확인 + `ready` 미응답 손상 번들 주입 시 5초 내 직전 정상 버전 자동 롤백 및 `blockedVersions` 기록 확인.
5. **TC-06 (오프라인 동작)**: 네트워크 인터페이스 차단 후 앱 실행 → 오류 팝업 없이 2초 내 실행 및 열기/편집/저장 정상 동작 확인.
6. **TC-07 (한글 폰트 폴백)**: 시스템 한글 폰트가 없는 최소 Linux 환경/컨테이너에서 HWP 열람 시 번들 WOFF2 폰트로 깨짐 없이 렌더링 확인.
7. **TC-08 (아이콘 검증)**: Linux 앱 런처·패널·파일 관리자 및 Windows 작업표시줄·시작메뉴·탐색기에서 앱 아이콘 및 `.hwp`/`.hwpx` 문서 아이콘 표시 확인.
