# PRD: Open HWP — 런타임 번들 자동 업데이트 기반 크로스플랫폼 HWP 데스크톱 앱

- **문서 버전**: v1.1
- **작성일**: 2026-12-11
- **상세 기획서**: [`docs/PLAN.md`](PLAN.md)
- **대상 프로젝트**: `open_hwp` (`com.openhwp.app`)
- **핵심 엔진**: [edwardkim/rhwp](https://github.com/edwardkim/rhwp) (Rust + WebAssembly 기반 오픈소스 HWP/HWPX 뷰어 & 에디터, MIT License)

---

## 1. 제품 개요 (Overview)

### 1.1 배경 및 목적
대한민국 공공·기업 환경에서 광범위하게 사용되는 `.hwp` 및 `.hwpx` 문서는 Windows 전용 유료 소프트웨어(한컴오피스) 의존도가 높아 Linux 및 멀티 OS 환경에서 접근성이 떨어집니다. 오픈소스 프로젝트 `rhwp`는 브라우저(WASM)에서 별도 오피스 설치 없이 HWP/HWPX 문서를 열람·편집·인쇄할 수 있게 해줍니다.

**Open HWP**는 `rhwp` 엔진을 기반으로 **Linux와 Windows 모두에서 네이티브 PC 앱처럼 실행**되며, **`rhwp` 새 버전이 출시되었을 때 데스크톱 앱을 재빌드·재설치하지 않고도 런타임에 번들을 자동 업데이트**하여 최신 기능을 즉시 반영하는 경량 데스크톱 애플리케이션입니다.

### 1.2 핵심 목표
1. **초고속 엔진 반영**: 앱 바이너리(Shell)와 `rhwp` 에디터 번들(Engine)을 분리하여, `rhwp` 업데이트 시 앱 재배포 없이 자동 알림 및 즉시 업데이트를 수행한다.
2. **Linux & Windows 완전 지원**: 양대 OS에서 파일 더블클릭 실행, 로컬 직접 저장(`Ctrl+S`), 인쇄/PDF 저장 등 일관된 데스크톱 경험을 제공한다.
3. **완성도 높은 OS 브랜딩**: Linux와 Windows 규격에 맞는 전용 앱 아이콘 및 문서 확장자 아이콘을 제공한다.
4. **로컬 보안 및 오프라인 동작**: 모든 문서 파싱·편집은 외부 서버 전송 없이 100% 로컬(WASM)에서 수행되며, 오프라인·폐쇄망 환경에서도 내장/캐시 번들로 정상 동작한다.

---

## 2. 대상 사용자 및 주요 시나리오

| 사용자 유형 | 주요 니즈 |
| :--- | :--- |
| **Linux 데스크톱 사용자** | 한컴오피스 없이 Ubuntu/Debian/Fedora 등에서 `.hwp`/`.hwpx` 문서를 빠르게 열람·간단 편집·PDF 변환 |
| **Windows 경량 뷰어/에디터 사용자** | 무거운 오피스 설치 없이 파일 탐색기에서 `.hwp` 파일을 더블클릭해 즉시 확인·편집·인쇄 |
| **최신 `rhwp` 기능 추종 사용자** | `rhwp`의 렌더링 개선·버그 수정·신규 포맷 지원을 수동 재설치 없이 자동 반영받고 싶음 |

---

## 3. 지원 플랫폼 및 기술 스택

### 3.1 지원 운영체제 및 배포 포맷

| 항목 | Linux | Windows |
| :--- | :--- | :--- |
| **지원 버전** | Ubuntu 22.04+, Debian 12+, Fedora 39+ 등 주요 배포판 (x64, ARM64) | Windows 10 (1809+) / Windows 11 (x64, ARM64) |
| **디스플레이/런타임** | X11 및 Wayland 지원 (WebKitGTK) | WebView2 (Windows 11 기본 내장, Win10 부트스트래퍼 포함) |
| **배포 패키지** | `.AppImage`, `.deb`, `.rpm` | NSIS 인스톨러(`.exe`), `.msi`, 포터블(`.zip`) |
| **파일 확장자 연결** | Freedesktop MIME + `.desktop` 등록 | Windows Registry (`HKCU\Software\Classes`) 등록 |

### 3.2 기술 스택 (확정)
- **데스크톱 프레임워크**: **Tauri v2** (Rust 백엔드 + TypeScript/Vite 프론트엔드 셸)
  - 경량 설치 크기(번들 한글 폰트 포함 약 35~50MB), 낮은 메모리 사용량, Linux/Windows 네이티브 번들러 내장
  - Rust 백엔드에서 파일 I/O, HTTPS 번들 다운로드, SHA-256 무결성 검증, 로컬 루프백 자산 서빙을 고성능·안전하게 처리
- **엔진/UI 번들**: `rhwp` (`@rhwp/editor` / `rhwp-studio` 정적 번들: HTML, JS, CSS, `.wasm`) — GitHub Actions를 통해 GitHub Releases로 자동 퍼블리싱
- **인터페이스 격리**: 셸과 번들 간 통신은 단일 `RhwpAdapter` 모듈을 통해서만 수행 (`rhwp` API 변경 시 수정 범위 최소화)

---

## 4. 핵심 아키텍처: 런타임 번들 업데이트 구조

### 4.1 2계층 분리 설계 (Shell vs. Runtime Bundle)

```mermaid
flowchart TB
    subgraph OS["OS Layer (Linux / Windows)"]
        FA["파일 탐색기 (.hwp/.hwpx 더블클릭)"]
        ICON["앱 아이콘 / 문서 아이콘 / 시스템 알림"]
    end

    subgraph SHELL["Desktop Shell (Tauri v2 - 저빈도 업데이트)"]
        RUST["Rust Core<br/>파일 I/O · CLI 인자 · 로컬 HTTP 서버"]
        UPD["Runtime Bundle Updater<br/>버전 체크 · 다운로드 · SHA-256 검증 · 롤백"]
        UI["Shell UI<br/>상단 업데이트 알림 배너 · 메뉴 · 상태바"]
        ADP["RhwpAdapter (IPC / postMessage 브리지)"]
    end

    subgraph BUNDLE["Runtime Bundle (동적 교체 - 고빈도 업데이트)"]
        LOCAL["로컬 번들 저장소<br/>releases/vX.Y.Z/ (HTML/JS/WASM)"]
        BUILTIN["내장 폴백 번들<br/>builtin/ (오프라인·복구용)"]
    end

    subgraph REMOTE["Update Source"]
        MAN["bundle-manifest.json + 번들 아카이브<br/>(GitHub Releases / CDN)"]
    end

    FA --> RUST
    RUST --> UI
    UI --> ADP
    ADP <-->|"http://127.0.0.1:port (토큰 인증)"| LOCAL
    RUST -.->|"폴백"| BUILTIN
    UPD <-->|"HTTPS 체크/다운로드"| MAN
    UPD -->|"원자적 교체"| LOCAL
    UPD -->|"진행 상태/알림"| UI
    UPD -->|"OS 알림 (선택)"| ICON
```

### 4.2 로컬 번들 저장소 구조

OS별 표준 앱 데이터 디렉토리를 사용하여 권한 문제(관리자 권한 불필요) 없이 번들을 갱신합니다.

- **Linux**: `~/.local/share/open-hwp/bundles/` (XDG Base Directory 준수)
- **Windows**: `%LOCALAPPDATA%\open-hwp\bundles\`

```text
bundles/
├── current.json                # 현재 활성 버전, 직전 정상 버전(롤백용), 마지막 체크 시각
├── staging/                    # 다운로드 및 압축 해제 임시 영역 (검증 완료 전까지 격리)
└── releases/
    ├── 0.12.0/                 # 직전 정상 버전 (자동 롤백용 1개 보관)
    │   ├── bundle-meta.json
    │   ├── index.html
    │   └── assets/ (js, css, *.wasm)
    └── 0.13.0/                 # 현재 활성 버전
        ├── bundle-meta.json
        ├── index.html
        └── assets/ (js, css, *.wasm)
```

> 앱 바이너리 내부 리소스(`resources/builtin-bundle/`)에는 빌드 시점의 검증된 `rhwp` 번들을 기본 포함하여, 최초 실행 시 오프라인 환경이거나 모든 다운로드 번들이 손상된 경우에도 100% 동작을 보장합니다.

### 4.3 로컬 번들 서빙 방식
- `rhwp`는 WebAssembly 스트리밍 컴파일 및 모듈 로딩(`studioUrl` iframe 포함)을 사용하므로, `file://` 프로토콜 대신 **Rust 백엔드가 기동하는 로컬 루프백 서버(`http://127.0.0.1:<랜덤 포트>`)** 또는 Tauri 커스텀 프로토콜로 활성 번들 디렉토리를 서빙합니다.
- 외부 프로세스 접근을 차단하기 위해 바인딩은 반드시 `127.0.0.1`로 제한하고, 실행 시마다 생성되는 일회성 세션 토큰으로 요청을 검증합니다.

### 4.4 업데이트 매니페스트 스키마 (`bundle-manifest.json`)

```json
{
  "schemaVersion": 1,
  "channel": "stable",
  "latest": {
    "version": "0.13.0",
    "rhwpVersion": "0.13.0",
    "releasedAt": "2026-12-11T00:00:00Z",
    "minShellVersion": "1.0.0",
    "downloadUrl": "https://github.com/<owner>/open_hwp/releases/download/bundle-v0.13.0/rhwp-bundle-0.13.0.tar.gz",
    "sha256": "<64-char-hex-digest>",
    "sizeBytes": 4823104,
    "releaseNotes": "표 렌더링 개선 및 HWPX 수식 버그 수정"
  }
}
```

---

## 5. 상세 기능 요구사항 (Functional Requirements)

### FR-01. 런타임 번들 자동 업데이트 및 사용자 알림 (최우선 핵심 기능)

#### 1) 업데이트 확인 시점
- **앱 시작 시**: 앱 UI와 문서 로딩을 차단하지 않도록 비동기 백그라운드로 버전 체크 실행 (네트워크 타임아웃 5초)
- **주기적 체크**: 앱이 장시간 열려 있는 경우 6시간 간격(설정 가능)으로 자동 체크
- **수동 체크**: 상단 메뉴 `도움말 > rhwp 엔진 업데이트 확인`을 통해 즉시 확인

#### 2) 업데이트 감지 알림 및 자동 업데이트 흐름

```mermaid
sequenceDiagram
    participant User as 사용자
    participant UI as Shell UI (알림 배너)
    participant Upd as Bundle Updater (Rust)
    participant Remote as Manifest / CDN
    participant Editor as rhwp WebView

    Upd->>Remote: GET bundle-manifest.json
    Remote-->>Upd: latest version (v0.13.0), sha256, minShellVersion
    Upd->>Upd: 현재 버전 비교 & minShellVersion 호환성 검증

    alt 새 버전 존재 & 호환 가능
        Upd->>UI: 업데이트 감지 이벤트 (v0.13.0)
        UI-->>User: 알림 표시 ("rhwp v0.13.0 업데이트를 자동으로 진행합니다")
        Upd->>Remote: 번들 아카이브 다운로드 (진행률 스트리밍)
        Upd-->>UI: 다운로드 진행률 (%) 업데이트
        Upd->>Upd: SHA-256 무결성 검증 & staging/ 압축 해제
        Upd->>Upd: 필수 파일 검증 후 current.json 원자적 전환

        alt 열린 문서 없음 OR 미저장 변경 없음
            UI-->>User: 알림 ("업데이트 완료 — 새 엔진(v0.13.0)을 적용합니다")
            Upd->>Editor: 새 번들 URL로 자동 리로드 (열려있던 문서 자동 재오픈)
            Editor-->>Upd: Ready 헬스체크 (5초 타임아웃)
            alt 헬스체크 실패
                Upd->>Upd: previousVersion으로 자동 롤백
                UI-->>User: 경고 알림 ("업데이트 적용 실패 — 이전 버전으로 복구됨")
            end
        else 편집 중인 미저장 변경 사항 존재 (Dirty State)
            UI-->>User: 배너 유지 ("v0.13.0 업데이트 준비 완료 · 저장 후 지금 적용 / 다음 실행 시 자동 적용")
        end
    else 셸 최소 버전 미달 (minShellVersion > 현재 Shell)
        UI-->>User: 안내 알림 ("새 엔진 적용을 위해 앱 본체 업데이트가 필요합니다")
    end
```

#### 3) 사용자 알림 UX 상세 규격
- **비침습적 알림 배너 / 토스트**: 편집 작업 흐름을 강제로 방해하는 팝업 대신 앱 상단 슬림 배너(또는 우측 하단 토스트)로 상태를 단계별 표시합니다.
  - **감지/다운로드 중**: `🔄 rhwp v0.13.0 업데이트 감지됨 — 자동 다운로드 중 (64%)`
  - **검증/설치 중**: `⚙️ rhwp v0.13.0 검증 및 적용 준비 중...`
  - **자동 적용 카운트다운 (모든 탭 Clean)**: `🔄 rhwp v0.13.0 업데이트 준비 완료 — 5초 후 자동으로 적용됩니다. [지금 적용] [나중에]` (카운트다운 만료 시 자동 리로드 및 열려 있던 탭 복원)
  - **자동 적용 완료**: `✅ rhwp v0.13.0 업데이트 완료` (5초 후 자동 닫힘, `변경 내용 보기` 링크 제공)
  - **미저장 문서 대기 상태 (Dirty 탭 1개 이상)**: `📦 rhwp v0.13.0 업데이트 준비 완료 — 미저장 문서를 저장하면 적용됩니다. [모두 저장 후 적용] [다음 실행 시 적용]`
- **OS 네이티브 알림(선택 옵션)**: 앱이 백그라운드에 있거나 업데이트가 완료되었을 때 Linux(libnotify) / Windows(Toast Notification) 네이티브 알림 발송 지원 (설정에서 ON/OFF 가능).

#### 4) 안전성 및 예외 처리 정책
- **데이터 손실 절대 금지**: 문서에 저장되지 않은 수정 내역(`isDirty === true`)이 있을 때는 절대로 WebView를 강제 리로드하지 않습니다.
- **원자적 전환(Atomic Switch)**: `staging/`에서 다운로드·검증·압축 해제가 모두 성공한 경우에만 `releases/<version>/`로 이동하고 `current.json`을 임시 파일 쓰기 후 `rename`으로 원자적 교체합니다.
- **자동 롤백**: 새 번들 로드 후 5초 이내에 `RhwpAdapter`의 `ready` 핸드셰이크를 받지 못하거나 WASM 초기화 에러가 발생하면 즉시 `previousVersion`(없으면 `builtin`)으로 자동 롤백하고 사용자에게 알립니다.
- **디스크 정리**: 활성 버전 + 직전 정상 버전 1개만 유지하고 더 오래된 구버전 폴더와 실패한 `staging/` 파일은 자동 삭제합니다.
- **오프라인 복원력**: 네트워크 연결 없음/방화벽 차단 시 에러 팝업을 띄우지 않고 로그만 남기며 로컬 번들로 즉시 실행합니다.

---

### FR-02. 앱 아이콘 및 OS별 에셋 규격

Linux와 Windows 양쪽에서 선명하고 일관된 시각적 정체성을 제공하기 위해 앱 아이콘 및 문서 확장자 아이콘을 전용 에셋으로 구성합니다.

#### 1) 아이콘 디자인 가이드
- **컨셉**: 문서 시트와 한글/오픈소스를 직관적으로 상징하는 미니멀 심볼 (단순 기하학 형태, 16px 소형 크기에서도 뭉개지지 않는 고대비 설계)
- **배경 대응**: Linux 다크/라이트 패널 및 Windows 작업표시줄/시작 메뉴 모두에서 식별 가능하도록 둥근 스퀘어클(Squircle) 또는 외곽 대비 처리
- **마스터 원본**: `assets/icons/icon.svg` (벡터 기반 단일 소스에서 모든 플랫폼 해상도 자동 생성 스크립트 제공)

#### 2) 플랫폼별 필수 아이콘 에셋 목록

| 대상 | 파일 / 위치 | 필수 규격 및 용도 |
| :--- | :--- | :--- |
| **공통 마스터** | `assets/icons/icon.svg` | 1024×1024 기준 벡터 원본 |
| **Windows 앱 아이콘** | `src-tauri/icons/icon.ico` | 멀티 레이어 ICO (16, 24, 32, 48, 64, 128, 256px 포함) — 실행 파일, 작업표시줄, 시작메뉴, 창 타이틀바, NSIS/MSI 인스톨러 |
| **Windows 문서 아이콘** | `assets/icons/doc-hwp.ico`, `doc-hwpx.ico` | `.hwp` / `.hwpx` 파일 연결 시 Windows 탐색기에 표시되는 파일 타입 아이콘 |
| **Linux 앱 아이콘** | `src-tauri/icons/32x32.png`, `128x128.png`, `256x256.png`, `512x512.png`, `icon.svg` | Freedesktop `hicolor` 아이콘 테마, AppImage `.DirIcon`, `.desktop` 런처(`Icon=open-hwp`) |
| **Linux MIME 아이콘** | `assets/icons/mime-hwp.svg`, `mime-hwpx.svg` | `.deb`/`.rpm` 설치 시 파일 관리자(Nautilus, Dolphin 등)의 HWP/HWPX 문서 아이콘 |
| **앱 내부 UI** | `src/assets/logo.svg` | 앱 정보(About) 다이얼로그, 시작 화면(빈 상태), 알림 배너 아이콘 |

---

### FR-03. HWP / HWPX 문서 열람 · 편집 · 저장 · 인쇄

1. **파일 열기 및 새 문서 생성**
   - 메뉴(`파일 > 열기`, `Ctrl+O`), 드래그 앤 드롭, CLI 인자(`open-hwp /path/to/file.hwp`), OS 파일 탐색기 더블클릭 지원
   - `.hwp` 및 `.hwpx` 확장자 지원
   - 새 빈 문서 생성(`Ctrl+N`) 및 최근 연 파일 목록(최대 10건, Welcome View 및 `파일 > 최근 연 파일` 메뉴) 지원
2. **멀티 탭 문서 관리 및 편집·렌더링**
   - 단일 창 내에서 여러 `.hwp`/`.hwpx` 문서를 탭으로 동시 열람·편집 (OS 네이티브 메뉴바 + 슬림 탭 바 구성)
   - **하이브리드 LRU 메모리 관리**: 최근 활성 탭 최대 5개의 `rhwp` iframe을 유지하고 초과된 미수정(Clean) 탭만 절전 후 재로드하며, 미저장(Dirty) 탭은 절대 언로드하지 않음
   - `rhwp` 엔진의 렌더링·텍스트/서식/표 편집·페이지네이션 기능을 `RhwpAdapter`를 통해 그대로 노출
3. **로컬 파일 직접 저장**
   - `Ctrl+S`: 현재 열려 있는 로컬 파일 경로에 직접 덮어쓰기 저장 (임시 파일 기록 후 교체 방식으로 쓰기 중 파일 손상 방지)
   - `Ctrl+Shift+S`: 다른 이름으로 저장 (네이티브 파일 저장 다이얼로그, `.hwp` / `.hwpx` 선택)
   - 미저장 상태에서 창 닫기 시 저장/저장 안 함/취소 확인 다이얼로그 표시
4. **인쇄 및 PDF 저장**
   - `Ctrl+P`: OS 네이티브 인쇄 대화상자 호출 및 PDF로 내보내기 지원
5. **문서 상태 표시**
   - 창 제목 표시줄: `문서명.hwp [*] — Open HWP` (`*`는 미저장 변경 표시)
   - 하단 상태바: 현재 파일 경로/형식, 페이지 정보, 현재 실행 중인 `rhwp` 번들 버전 표시 (예: `Engine: rhwp v0.13.0`)

---

### FR-04. Linux 및 Windows OS 통합 기능

1. **파일 확장자 연결 (File Association)**
   - **Windows**: 인스톨러(NSIS/MSI) 설치 시 `.hwp`, `.hwpx` 확장자를 Open HWP와 연결(선택 옵션 제공)
   - **Linux**: `.deb`/`.rpm` 설치 시 `/usr/share/applications/open-hwp.desktop` 및 `/usr/share/mime/packages/open-hwp.xml` 자동 등록 (`update-desktop-database`, `update-mime-database` 실행); AppImage는 첫 실행 시 사용자 선택으로 `~/.local/share/applications/`에 데스크톱 엔트리 등록 지원
2. **멀티 문서 / 싱글 인스턴스 처리**
   - 이미 앱이 실행 중인 상태에서 탐색기에서 다른 `.hwp`/`.hwpx` 파일을 더블클릭하면 `tauri-plugin-single-instance`를 통해 기존 창에 새 탭으로 문서를 열어 활성화 (이미 열린 파일은 해당 탭으로 포커스 이동)
3. **한글 폰트 호환성 (오픈소스 한글 폰트 기본 번들링)**
   - Windows에서는 시스템 설치 한글 폰트(맑은 고딕, 바탕, 굴림, 함초롬체 등)를 우선 활용
   - Linux 등 한글 폰트가 없는 최소 설치 환경에서도 균일한 렌더링을 보장하기 위해 **오픈소스 한글 폰트(Noto Sans KR / 나눔 계열, WOFF2 압축, OFL)**를 앱에 기본 번들링하여 로컬 서버로 서빙 및 자동 폴백 매핑 적용

---

### FR-05. 설정 및 번들 관리 기능

앱 설정 화면(`Ctrl+,`)에서 다음 항목을 제공합니다.
- **엔진(번들) 자동 업데이트**: ON(기본값) / OFF
- **업데이트 알림 방식**: 앱 내 배너 + OS 알림 / 앱 내 배너만
- **업데이트 채널**: `Stable` (기본값) / `Beta`
- **현재 엔진 정보**: Shell 버전, 활성 `rhwp` 번들 버전, 번들 경로, 마지막 확인 시각
- **수동 제어**: `[지금 업데이트 확인]`, `[이전 버전으로 롤백]`, `[내장 기본 버전으로 초기화]`

---

## 6. 비기능 요구사항 (Non-Functional Requirements)

| 분류 | 요구사항 |
| :--- | :--- |
| **성능** | 앱 콜드 스타트(빈 창 표시) 2초 이내, 일반 HWP 문서(1~5MB) 로딩 1.5초 이내, 업데이트 체크가 앱 시작 시간을 지연시키지 않을 것 |
| **보안** | 문서 데이터는 어떠한 경우에도 외부 네트워크로 전송 금지(100% 로컬 처리). 번들 다운로드는 HTTPS 전용 + SHA-256 검증 필수. 로컬 자산 서버는 `127.0.0.1` 바인딩 + 세션 토큰 검증 적용 |
| **안정성** | 번들 손상·호환성 불일치·로딩 실패 시 자동 롤백으로 앱 실행 불능 상태(Brick) 원천 차단. 오프라인 환경 100% 정상 동작 |
| **리소스** | 기본 설치 패키지 크기 35~50MB 수준(Tauri + 오픈소스 한글 WOFF2 폰트 번들 포함), 하이브리드 LRU 캐시(활성 5탭)로 메모리 사용량 제어 |
| **라이선스** | `rhwp`의 MIT 라이선스 고지 및 서드파티 오픈소스 라이선스 전문을 앱 내 `도움말 > 오픈소스 라이선스`와 배포 패키지에 포함 |

---

## 7. 인터페이스 계약 및 프로젝트 구조 설계

### 7.1 `RhwpAdapter` 인터페이스 (셸 ↔ 번들 격리 레이어)

`rhwp` 내부 API 변경 시 수정 범위를 단일 파일(`src/adapter/rhwpAdapter.ts`)로 격리합니다.

```typescript
export interface RhwpAdapter {
  /** 로컬 서빙 URL로부터 rhwp 번들을 마운트하고 ready 핸드셰이크를 수행 */
  mount(container: HTMLElement, bundleUrl: string, timeoutMs?: number): Promise<void>;
  /** HWP/HWPX 바이너리 데이터를 에디터에 로드 */
  loadFile(bytes: Uint8Array, fileName: string): Promise<void>;
  /** 현재 편집된 문서를 HWP/HWPX 바이트로 추출 */
  exportFile(format: 'hwp' | 'hwpx'): Promise<Uint8Array>;
  /** 인쇄 실행 */
  print(): Promise<void>;
  /** 문서 수정 상태(dirty) 변경 구독 */
  onDirtyChange(callback: (isDirty: boolean) => void): () => void;
  /** 번들 내부 메타 버전 조회 */
  getEngineVersion(): Promise<string>;
  /** 리소스 정리 */
  unmount(): void;
}
```

### 7.2 권장 리포지토리 구조

```text
open_hwp/
├── docs/
│   ├── PRD.md                        # 본 제품 요구사항 문서
│   └── PLAN.md                       # 상세 기능 및 기술 기획서
├── assets/
│   └── icons/                        # 마스터 SVG, 문서 타입 아이콘, 아이콘 생성 원본
├── scripts/
│   ├── generate-icons.sh             # icon.svg -> Linux/Windows 아이콘 일괄 생성
│   └── build-rhwp-bundle.mjs         # @rhwp/editor 정적 번들 + manifest.json + SHA-256 생성
├── src/                              # 프론트엔드 셸 (Vite + TypeScript)
│   ├── adapter/
│   │   └── rhwpAdapter.ts            # rhwp 번들 격리 어댑터
│   ├── components/
│   │   ├── UpdateBanner.tsx          # 업데이트 감지/진행률/적용 알림 배너
│   │   ├── StatusBar.tsx             # 문서/엔진 버전 상태바
│   │   └── SettingsModal.tsx         # 업데이트 및 롤백 설정
│   └── main.ts
├── src-tauri/                        # Rust 데스크톱 셸 (Tauri v2)
│   ├── icons/                        # Windows(.ico) / Linux(.png) 번들 아이콘
│   ├── resources/
│   │   └── builtin-bundle/           # 오프라인/복구용 기본 내장 rhwp 번들
│   └── src/
│       ├── main.rs
│       ├── bundle_updater.rs         # manifest 체크, 다운로드, SHA-256, 원자적 교체, 롤백
│       ├── local_server.rs           # 127.0.0.1 로컬 번들 서빙 서버 (토큰 검증)
│       └── file_ops.rs               # HWP/HWPX 안전 읽기/쓰기 및 CLI 인자 처리
└── .github/
    └── workflows/
        ├── release-app.yml           # Linux(AppImage/deb/rpm) + Windows(NSIS/MSI) 빌드
        └── publish-bundle.yml        # @rhwp/editor 새 버전 감지 시 번들 + manifest 자동 배포
```

---

## 8. 자동 번들 퍼블리싱 파이프라인 (운영 자동화)

사용자가 앱 재빌드 없이 `rhwp` 최신 버전을 자동 수령하려면 **번들 배포 측도 자동화**되어야 합니다.

1. **트리거**: GitHub Actions 스케줄(예: 매 6시간) 또는 수동 실행으로 npm의 `@rhwp/editor` 최신 버전을 조회
2. **변경 감지**: 현재 게시된 `bundle-manifest.json`의 `rhwpVersion`과 비교해 새 버전이 있을 때만 빌드 진행
3. **번들 생성 & 검증**: `scripts/build-rhwp-bundle.mjs`로 정적 번들(`.tar.gz`) 생성 → 헤드리스 스모크 테스트(샘플 `.hwp`/`.hwpx` 로드 및 `ready` 이벤트 검증) → SHA-256 해시 계산
4. **릴리즈 배포**: GitHub Releases에 번들 아카이브 및 최신 `bundle-manifest.json` 게시
5. **사용자 PC 자동 반영**: 실행 중인 Open HWP 앱이 매니페스트를 감지해 알림 표시 후 자동 업데이트 수행

---

## 9. 마일스톤 (Roadmap)

| 단계 | 목표 | 주요 산출물 |
| :--- | :--- | :--- |
| **Phase 1: 실사용 중심 MVP** | Linux/Windows 실행 가능한 실사용 데스크톱 앱 완성 | Tauri v2 셸, OS 네이티브 메뉴바 + 슬림 탭 바(멀티 탭 + 하이브리드 LRU 5탭), 내장 `rhwp` 번들 연동(`RhwpAdapter`), 오픈소스 한글 폰트 기본 번들링, 앱/문서 아이콘 제작 및 적용, 파일 열기/저장/새 문서/최근 파일/인쇄/미저장 보호, `.hwp`/`.hwpx` 확장자 연결 |
| **Phase 2: 런타임 업데이터** | 앱 재빌드 없는 번들 자동 업데이트 구현 | `bundle_updater.rs`(체크/다운로드/SHA-256/원자적 교체/롤백), 로컬 루프백 서버, 5초 카운트다운 알림 배너 및 OS 알림 UI, 멀티 탭 복원 및 미저장 Dirty 보호 로직, 설정/수동 롤백 UI |
| **Phase 3: CI/CD 및 배포 자동화** | 크로스플랫폼 패키징 및 번들 자동 배포 | GitHub Actions Linux(`.AppImage`, `.deb`, `.rpm`) & Windows(NSIS `.exe`, `.msi`, 포터블) 빌드, `@rhwp/editor` 자동 감지 및 Playwright 스모크 테스트 기반 번들 퍼블리싱 워크플로우 |
| **Phase 4: 고도화** | 사용성 확장 및 셸 자체 업데이트 | 앱 재실행 시 이전 열려있던 탭 세션 자동 복원, OS 다크 모드 테마 동기화, Tauri Updater를 통한 셸 자체 자동 업데이트 |

---

## 10. 주요 리스크 및 대응 방안

| 리스크 | 영향도 | 대응 방안 |
| :--- | :---: | :--- |
| **`rhwp` Major 버전업으로 브리지 API 변경** | 높음 | `bundle-manifest.json`의 `minShellVersion`으로 비호환 번들 자동 다운로드 차단 및 셸 업데이트 안내. 셸 코드는 `RhwpAdapter` 단일 파일만 수정 |
| **새 번들 자체의 버그/로딩 실패** | 높음 | `ready` 핸드셰이크 5초 타임아웃 감지 시 `previousVersion` 또는 `builtin`으로 자동 롤백, 배포 파이프라인에 샘플 HWP 스모크 테스트 필수 포함 |
| **Linux 배포판별 WebKitGTK 렌더링/인쇄 차이** | 중간 | 주요 배포판(Ubuntu, Fedora) CI 테스트 및 폰트 폴백 구성. 필요 시 Tauri 대신 Electron 셸로 교체 가능하도록 `RhwpAdapter` 계층 분리 유지 |
| **번들 다운로드 중 앱 종료/네트워크 단절** | 중간 | `staging/` 디렉토리 격리 다운로드 + `current.json` 원자적 `rename` 교체로 반쪽짜리 설치 원천 방지 |
| **보안 (변조된 번들 로드 위험)** | 높음 | HTTPS 강제 + 매니페스트 SHA-256 체크섬 검증(향후 Ed25519 서명 검증 확장 가능) |

---

## 11. 완료 기준 (Acceptance Criteria)

- [ ] Linux(`.AppImage`, `.deb`) 및 Windows(`.exe` 인스톨러)에서 설치 및 정상 실행된다.
- [ ] Linux 데스크톱 런처/패널과 Windows 작업표시줄/시작메뉴/파일 탐색기에 전용 앱 아이콘 및 문서 아이콘이 깨짐 없이 표시된다.
- [ ] 파일 탐색기에서 `.hwp`, `.hwpx` 파일 더블클릭 시 앱이 실행되어 문서를 바로 렌더링하고, `Ctrl+S`로 로컬 덮어쓰기 저장 및 `Ctrl+P`로 인쇄/PDF 출력이 가능하다.
- [ ] 새 `rhwp` 번들이 게시되면 앱 재빌드·재설치 없이 사용자에게 알림이 표시되고 백그라운드에서 자동 다운로드·검증·적용된다.
- [ ] 편집 중인 미저장 문서가 있을 때 업데이트가 강제로 문서를 닫지 않고 저장 후 적용 또는 다음 실행 시 적용을 안내한다.
- [ ] 손상된 번들 또는 비정상 로딩 발생 시 5초 이내에 이전 정상 버전으로 자동 롤백된다.
- [ ] 네트워크가 완전히 끊긴 오프라인 환경에서도 로컬/내장 번들로 지연 없이 실행된다.
