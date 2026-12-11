# PLAN: Open HWP 상세 기능 및 기술 기획서

- **문서 버전**: v1.0
- **작성일**: 2026-12-11
- **기준 PRD**: [`docs/PRD.md`](PRD.md)
- **대상 프로젝트**: `open_hwp` (`com.openhwp.app`)
- **핵심 엔진**: [edwardkim/rhwp](https://github.com/edwardkim/rhwp) (Rust + WebAssembly, MIT License)

---

## 1. 문서 개요 및 확정 의사결정 (ADR Summary)

본 문서는 [`docs/PRD.md`](PRD.md)의 요구사항을 실제 구현 가능한 수준으로 구체화한 **Open HWP 상세 기능·기술 기획서**입니다.

| 영역 | 확정 결정 사항 |
| :--- | :--- |
| **앱 식별자 / 제품명** | `Open HWP` / 패키지명 `open-hwp` / 앱 ID `com.openhwp.app` |
| **데스크톱 셸 스택** | **Tauri v2** (Rust 백엔드 + Vite / TypeScript 프론트엔드) |
| **엔진 번들 배포 소스** | **GitHub Releases 자동 퍼블리싱** (GitHub Actions가 `@rhwp/editor` 신규 버전 감지 → 스모크 테스트 → `.tar.gz` + `bundle-manifest.json` 자동 게시) |
| **멀티 문서 UX (MVP)** | **앱 내 멀티 탭 기본 지원** (단일 창 내 여러 `.hwp`/`.hwpx` 동시 열람·편집) |
| **멀티 탭 WASM 관리** | **하이브리드 LRU 캐시** (최근 활성 탭 최대 5개 iframe 유지, 초과된 Clean 탭만 절전 후 재로드; 미저장 Dirty 탭은 절대 언로드 금지) |
| **상단 창 레이아웃** | **OS 네이티브 메뉴바** + 슬림 탭 바 + 조건부 업데이트 알림 배너 + 하단 상태바 |
| **업데이트 자동 적용** | 모든 탭이 Clean 상태이면 **5초 카운트다운 알림 배너(`[지금 적용]`/`[나중에]`) 후 자동 리로드 + 열린 탭 복원**, 미저장 Dirty 탭이 1개라도 있으면 강제 리로드 없이 대기 |
| **앱/문서 아이콘** | 마스터 SVG(`assets/icons/icon.svg`, 블루/틸 모던 미니멀 문서 + 한글 모티프) 직접 제작 및 Linux/Windows 앱·문서 아이콘 일괄 생성 스크립트 구성 |
| **Linux 한글 폰트** | **오픈소스 한글 폰트(Noto Sans KR / 나눔 계열) 기본 번들링** (설치 크기 목표: ~35~50MB, 최소 Linux 환경에서도 균일한 렌더링 보장) |
| **MVP(Phase 1) 범위** | 멀티 탭 + 파일 열기/편집/저장/인쇄 + **새 빈 문서 생성** + **최근 연 파일 목록** + 미저장 닫기 보호 + 앱/문서 아이콘 + 확장자 연결 |

---

## 2. 화면 구조 및 UX 상세 기획

### 2.1 전체 창 레이아웃

```text
+-------------------------------------------------------------------------+
| [OS 네이티브 메뉴바]  파일(F)  편집(E)  보기(V)  엔진(R)  도움말(H)      |
+-------------------------------------------------------------------------+
| [탭 바] [📄 보고서.hwp *  x] [📄 공문.hwpx  x] [+]                      |
+-------------------------------------------------------------------------+
| [조건부 업데이트 배너 — 업데이트 감지/진행/대기 시에만 표시]              |
|  🔄 rhwp v0.13.0 업데이트 준비 완료 · 5초 후 자동 적용   [지금 적용][나중에] |
+-------------------------------------------------------------------------+
|                                                                         |
|                    rhwp Runtime Bundle Viewport                         |
|           (활성 탭의 iframe / 빈 상태 시 Welcome View 표시)              |
|                                                                         |
+-------------------------------------------------------------------------+
| [상태바] /home/user/보고서.hwp  |  HWP  |  수정됨  |  Engine: rhwp v0.13.0 |
+-------------------------------------------------------------------------+
```

- **네이티브 메뉴바**: Linux(GTK)와 Windows(Win32) 네이티브 메뉴를 사용하여 Wayland/X11 창 제어 호환성 문제를 원천 방지합니다.
- **슬림 탭 바**: 높이 `34px`. 각 탭에는 파일명, 미저장 표시 점(`•` 또는 `*`), 닫기(`×`) 버튼, 툴팁(전체 파일 경로)을 표시하고 우측에 새 문서(`+`) 버튼을 배치합니다.
- **조건부 업데이트 배너**: 평상시 숨김(높이 `0`). 업데이트 이벤트 발생 시에만 부드럽게 슬라이드 표시되어 작업 공간을 침해하지 않습니다.
- **하단 상태바**: 높이 `24px`. 좌측에 현재 파일 경로·포맷·저장 상태, 우측에 현재 실행 중인 `rhwp` 엔진 버전(클릭 시 엔진/업데이트 설정 오픈)을 표시합니다.

### 2.2 네이티브 메뉴 구조 및 단축키

| 메뉴 | 항목 | 단축키 | 동작 |
| :--- | :--- | :--- | :--- |
| **파일(F)** | 새 문서 | `Ctrl+N` | 빈 HWPX(또는 HWP) 문서를 새 탭으로 생성 |
| | 열기... | `Ctrl+O` | OS 파일 다이얼로그(`.hwp`, `.hwpx` 필터) → 새 탭 열기 (이미 열린 경로면 해당 탭 활성화) |
| | 최근 연 파일 ▸ | — | 최근 최대 10개 파일 서브메뉴 + `목록 비우기` |
| | 저장 | `Ctrl+S` | 원본 경로에 원자적 덮어쓰기 (신규 문서면 `다른 이름으로 저장` 호출) |
| | 다른 이름으로 저장... | `Ctrl+Shift+S` | 경로·포맷(`.hwp`/`.hwpx`) 선택 저장 |
| | 인쇄 / PDF 저장... | `Ctrl+P` | 현재 활성 탭 `rhwp` 인쇄 호출 |
| | 탭 닫기 | `Ctrl+W` | 현재 탭 닫기 (Dirty 시 저장 확인 다이얼로그) |
| | 종료 | `Ctrl+Q` | 전체 탭 Dirty 검사 후 종료 |
| **편집(E)** | 실행 취소 / 다시 실행 / 복사 / 붙여넣기 등 | 표준 단축키 | 활성 `rhwp` 에디터로 포커스 및 이벤트 전달 |
| **보기(V)** | 다음 탭 / 이전 탭 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | 탭 순환 전환 |
| | 탭 바로가기 (1~9) | `Ctrl+1` ~ `Ctrl+9` | 해당 순서 탭 활성화 |
| | 확대 / 축소 / 기본 크기 | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 에디터 뷰 배율 조정 |
| **엔진(R)** | rhwp 엔진 업데이트 확인 | — | 수동 매니페스트 체크 즉시 실행 |
| | 설정... | `Ctrl+,` | 설정 모달 오픈 (자동 업데이트, 채널, 롤백, 폰트 정보) |
| **도움말(H)** | 오픈소스 라이선스 | — | `rhwp`(MIT), 번들 폰트(OFL), Tauri 라이선스 표시 |
| | Open HWP 정보 | — | Shell 버전, 활성 `rhwp` 번들 버전, 앱 아이콘 표시 |

### 2.3 빈 상태 (Welcome View)
열린 탭이 0개일 때 에디터 뷰포트 영역에 표시합니다.
- 중앙 상단: Open HWP 로고 아이콘 + `Open HWP` 타이틀 + 현재 엔진 버전 배지
- 주요 액션 버튼: `[파일 열기 (Ctrl+O)]`, `[새 문서 만들기 (Ctrl+N)]`
- 드래그 앤 드롭 안내 영역: `.hwp / .hwpx 파일을 여기에 끌어다 놓으세요`
- 하단: **최근 연 파일 목록** (최대 10건, 파일명·경로·마지막 열람 시각 표시, 존재하지 않는 파일은 비활성 처리 및 제거 옵션)

### 2.4 멀티 탭 및 하이브리드 LRU 캐시 정책
- **중복 열기 방지**: 이미 탭으로 열려 있는 파일 경로를 다시 열면(더블클릭, CLI 인자, `Ctrl+O`) 새 탭을 중복 생성하지 않고 기존 탭을 활성화합니다.
- **하이브리드 LRU 메모리 관리**:
  - 동시 마운트되는 활성 `rhwp` iframe 상한을 기본 **5개**로 제한합니다(`MAX_ACTIVE_IFRAMES = 5`).
  - 6번째 탭을 열면 가장 오래 사용되지 않은 탭 중 **`isDirty === false`(미저장 변경 없음)**인 탭의 iframe만 언로드(`status: 'suspended'`)하여 WASM 메모리를 회수합니다.
  - **`isDirty === true`인 탭은 절대 언로드하지 않습니다.** (미저장 탭이 5개를 초과하면 LRU 해제를 유예하고 메모리 경고 로그만 기록)
  - 절전(`suspended`) 탭을 사용자가 다시 클릭하면 로컬 경로에서 바이트를 읽어 즉시 재마운트합니다.
- **미저장 보호 다이얼로그**:
  - 단일 탭 닫기 시: `"[파일명]의 변경 내용을 저장하시겠습니까?"` → `[저장]` / `[저장 안 함]` / `[취소]`
  - 앱 종료 시 미저장 탭이 여러 개면 미저장 탭 목록을 표시하고 `[모두 저장 후 종료]` / `[저장하지 않고 종료]` / `[취소]` 제공.

### 2.5 설정 모달 (`Ctrl+,`)
1. **엔진 업데이트 탭**:
   - 자동 업데이트 활성화 토글 (기본 `ON`)
   - 백그라운드 확인 주기 (`6시간` / `12시간` / `24시간` / `시작 시에만`)
   - 업데이트 알림 방식 (`앱 내 배너 + OS 알림` / `앱 내 배너만`)
   - 업데이트 채널 (`Stable` / `Beta`)
2. **엔진 상태 및 복구 탭**:
   - 현재 Shell 버전, 활성 `rhwp` 번들 버전, 설치 소스(`downloaded` / `builtin`), 마지막 체크 시각
   - `[지금 업데이트 확인]`, `[이전 버전(vX.Y.Z)으로 롤백]`, `[내장 번들로 초기화]`
3. **글꼴 및 일반 탭**:
   - 번들된 오픈소스 한글 폰트 목록 및 폴백 매핑 상태 확인
   - 최근 연 파일 목록 초기화 버튼

---

## 3. 런타임 번들 자동 업데이트 상세 설계

### 3.1 업데이트 상태 머신

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Checking: 앱 시작(비동기) / 6시간 타이머 / 수동 체크
    Checking --> Idle: 최신 버전임 OR 오프라인(조용히 무시)
    Checking --> ShellUpgradeRequired: minShellVersion > 현재 Shell
    Checking --> Downloading: 새 호환 번들 감지 (알림 배너 표시)
    Downloading --> Verifying: 다운로드 완료
    Downloading --> Failed: 네트워크 오류
    Verifying --> Staging: SHA-256 일치 & 아카이브 유효
    Verifying --> Failed: 해시 불일치 / 필수 파일 누락
    Staging --> WaitingDirty: current.json 원자적 전환 완료 (Dirty 탭 존재)
    Staging --> CountdownApply: current.json 원자적 전환 완료 (모든 탭 Clean)
    WaitingDirty --> CountdownApply: 모든 Dirty 탭 저장/닫힘
    WaitingDirty --> Idle: 사용자가 [나중에] 선택 (다음 실행 시 자동 적용)
    CountdownApply --> Reloading: 5초 만료 OR [지금 적용] 클릭
    CountdownApply --> Idle: 사용자가 [나중에] 클릭 (다음 실행 시 자동 적용)
    Reloading --> HealthCheck: 활성 탭 iframe 새 번들 URL 로드
    HealthCheck --> Applied: 5초 이내 ready 핸드셰이크 성공
    HealthCheck --> RolledBack: 5초 타임아웃 OR WASM 초기화 오류
    Applied --> Idle: 5초 후 배너 자동 닫힘
    RolledBack --> Idle: previousVersion/builtin 복구 및 경고 알림
    Failed --> Idle: 오류 알림 표시 (기존 버전 유지)
```

### 3.2 알림 배너 상태별 UX 명세

| 상태 | 배너 메시지 | 버튼 / 액션 | OS 알림 |
| :--- | :--- | :--- | :---: |
| `Downloading` | `rhwp v0.13.0 업데이트를 자동으로 다운로드하고 있습니다... (64%)` + 프로그레스바 | 없음 (백그라운드 진행) | X |
| `Verifying`/`Staging` | `rhwp v0.13.0 무결성 검증 및 설치 준비 중...` | 없음 | X |
| `CountdownApply` | `rhwp v0.13.0 업데이트 준비 완료 — 5초 후 자동으로 적용됩니다.` | `[지금 적용]` `[나중에]` | O (백그라운드 시) |
| `WaitingDirty` | `rhwp v0.13.0 업데이트 준비 완료 — 미저장 문서를 저장하면 적용됩니다.` | `[모두 저장 후 적용]` `[다음 실행 시 적용]` | O |
| `Applied` | `rhwp v0.13.0 업데이트가 적용되었습니다.` | `[변경 내용]` `[닫기]` (5초 자동 닫힘) | O |
| `RolledBack` | `새 엔진(v0.13.0) 로딩에 실패하여 이전 버전(v0.12.0)으로 자동 복구되었습니다.` | `[닫기]` | O |
| `ShellUpgradeRequired` | `rhwp v1.0.0 적용을 위해 Open HWP 앱 본체 업데이트가 필요합니다.` | `[다운로드 페이지]` `[닫기]` | X |

### 3.3 멀티 탭 리로드 및 상태 복원 절차
1. 리로드 직전 현재 열려 있던 탭 목록 스냅샷 생성: `[{ id, filePath, isActive, scrollRatio }]`
2. Rust 로컬 서버의 활성 루트 디렉토리를 새 버전 경로(`releases/<new_version>/`)로 원자적 전환하고 새 `bundleBaseUrl` 반환
3. 활성 탭(및 LRU 캐시 대상 탭)의 `RhwpAdapter`를 언마운트한 뒤 새 `bundleBaseUrl`로 재마운트
4. **헬스체크 (5초 타임아웃)**:
   - 새 번들 마운트 후 `ready` 핸드셰이크 성공 시 스냅샷의 파일들을 재로드하고 이전 활성 탭 복원
   - 5초 내 `ready` 미수신 또는 `error` 발생 시:
     - Rust `rollback_bundle` 호출 → `current.json`을 `previousVersion`(없으면 `builtin`)으로 복원 및 실패한 버전을 `blockedVersions`에 기록(무한 재시도 루프 방지)
     - 이전 번들로 탭 즉시 재마운트 및 `RolledBack` 경고 표시

### 3.4 보안 및 디스크 정합성 규칙
- **HTTPS 강제**: `bundle-manifest.json`과 `downloadUrl`은 HTTPS 스킴만 허용하며 허용 도메인(`github.com`, `objects.githubusercontent.com`, `api.github.com`) 외 리다이렉트 차단.
- **무결성 검증**: 다운로드 완료 후 스트리밍 SHA-256 계산 값이 매니페스트 `sha256`과 100% 일치해야만 압축 해제.
- **경로 탈출 방지 (Zip Slip 방어)**: `.tar.gz` 압축 해제 시 모든 엔트리 경로를 정규화하여 `staging/` 외부 경로(`..`, 절대경로, 심볼릭 링크) 포함 시 즉시 거부.
- **원자적 교체**: `staging/<ver>` → `releases/<ver>` 이동 후 `current.json.tmp` 작성 → `fsync` → `current.json`으로 `rename`.
- **구버전 정리**: 활성 버전 1개 + 직전 정상 버전 1개만 보존하고 나머지 `releases/*` 및 잔여 `staging/*` 자동 삭제.

---

## 4. 기술 아키텍처 및 인터페이스 계약

### 4.1 로컬 루프백 번들 서빙 서버 (`local_server.rs`)
- **바인딩**: `127.0.0.1:0` (OS 할당 임시 포트, 외부 네트워크 인터페이스 바인딩 금지)
- **인증**: 앱 실행 시 CSPRNG 32바이트 세션 토큰 생성 → URL 경로 프리픽스 `/<session_token>/bundle/...` 및 `/<session_token>/fonts/...` 검증 (미일치 시 `403 Forbidden`)
- **정적 자산 MIME 및 헤더**:
  - `.wasm` → `application/wasm`
  - `.js`/`.mjs` → `application/javascript`
  - `.woff2` → `font/woff2`
  - `Cache-Control: no-store` (번들 교체 시 WebView 구버전 캐시 잔존 방지)
- **동적 루트 스위칭**: `Arc<RwLock<PathBuf>>`로 활성 번들 경로를 보관하여 앱 재시작 없이 런타임에 서빙 루트를 즉시 전환.

### 4.2 Tauri IPC 계약

#### Commands (Frontend → Rust)

| Command | 입력 파라미터 | 반환값 | 설명 |
| :--- | :--- | :--- | :--- |
| `get_bootstrap_info` | 없음 | `{ shellVersion, bundleVersion, bundleSource, bundleUrl, fontsBaseUrl, initialFiles, settings }` | 앱 초기화 필수 데이터 일괄 조회 |
| `open_file_dialog` | 없음 | `string[]` (선택된 경로 목록) | `.hwp`/`.hwpx` 멀티 선택 OS 다이얼로그 |
| `save_file_dialog` | `{ defaultName, defaultFormat }` | `string \| null` | 저장 경로 선택 다이얼로그 |
| `read_file_bytes` | `{ path: string }` | `Vec<u8>` | 로컬 파일 바이너리 읽기 |
| `write_file_atomic` | `{ path: string, bytes: Vec<u8> }` | `void` | 임시 파일 기록 → `fsync` → `rename` 안전 저장 |
| `create_blank_document` | `{ format: 'hwpx' \| 'hwp' }` | `Vec<u8>` | 내장 최소 빈 HWPX/HWP 템플릿 바이트 반환 |
| `check_bundle_update` | `{ manual: boolean }` | `UpdateCheckResult` | 매니페스트 조회 및 자동 다운로드 트리거 |
| `switch_to_staged_bundle` | `{ version: string }` | `{ bundleUrl: string, bundleVersion: string }` | 로컬 서버 루트를 새 버전으로 전환 |
| `rollback_bundle` | `{ failedVersion?: string }` | `{ bundleUrl: string, bundleVersion: string }` | 직전 정상 버전(또는 builtin)으로 복구 |
| `reset_to_builtin_bundle` | 없음 | `{ bundleUrl: string, bundleVersion: string }` | 내장 기본 번들로 초기화 |
| `get_recent_files` / `add_recent_file` / `clear_recent_files` | 경로 등 | `RecentFileEntry[]` | 최근 파일 목록 관리 |
| `get_settings` / `save_settings` | `AppSettings` | `AppSettings` | 사용자 설정 영속화 |

#### Events (Rust → Frontend)

| Event Name | Payload | 설명 |
| :--- | :--- | :--- |
| `bundle-update-status` | `{ state, version?, progress?, releaseNotes?, error? }` | 업데이터 상태 머신 전이 실시간 통지 |
| `os-open-files` | `{ paths: string[] }` | 이미 실행 중인 인스턴스에 탐색기 더블클릭/CLI 파일 전달 (`tauri-plugin-single-instance`) |
| `native-menu-action` | `{ action: string }` | OS 네이티브 메뉴 클릭 이벤트 전달 |

### 4.3 프론트엔드 핵심 데이터 모델

```typescript
export type TabLifecycleState = 'loading' | 'active' | 'background' | 'suspended' | 'error';

export interface DocumentTab {
  id: string;
  filePath: string | null;       // null이면 아직 저장되지 않은 새 문서
  fileName: string;              // 예: "보고서.hwp" 또는 "제목 없음 1.hwpx"
  format: 'hwp' | 'hwpx';
  isDirty: boolean;
  lifecycle: TabLifecycleState;
  lastAccessedAt: number;        // LRU 절전 기준 타임스탬프
}

export interface RhwpAdapter {
  mount(
    container: HTMLElement,
    bundleUrl: string,
    options: { fontsBaseUrl: string; timeoutMs: number }
  ): Promise<void>;
  loadFile(bytes: Uint8Array, fileName: string): Promise<void>;
  exportFile(format: 'hwp' | 'hwpx'): Promise<Uint8Array>;
  print(): Promise<void>;
  setZoom(scale: number): void;
  onDirtyChange(cb: (isDirty: boolean) => void): () => void;
  getEngineVersion(): Promise<string>;
  unmount(): void;
}
```

### 4.4 영속 설정 및 메타데이터 경로

- **Linux**: `~/.local/share/open-hwp/` (번들·최근 파일), `~/.config/open-hwp/settings.json`
- **Windows**: `%LOCALAPPDATA%\open-hwp\` (번들·최근 파일·설정)

`current.json` 예시:
```json
{
  "activeVersion": "0.13.0",
  "previousVersion": "0.12.0",
  "blockedVersions": [],
  "lastCheckedAt": "2026-12-11T12:00:00Z"
}
```

---

## 5. 크로스플랫폼 에셋 · 폰트 · OS 통합 설계

### 5.1 앱 아이콘 및 문서 아이콘 설계 (FR-02)
- **디자인 방향**: 블루/틸 그라데이션(`#0F4C81` → `#14B8A6`) 둥근 스퀘어클 위에 접힌 문서 시트와 모던 기하학 한글 모티프(`ㅎ` / 문서 라인)를 조합하여 `16px` 트레이/작업표시줄에서도 또렷하게 식별되도록 설계.
- **단일 마스터 생성 파이프라인** (`scripts/generate-icons.sh`):
  - 원본: `assets/icons/icon.svg`, `assets/icons/doc-hwp.svg`, `assets/icons/doc-hwpx.svg`
  - 자동 생성 (`tauri icon` 또는 `resvg`/`imagemagick` 활용):
    - Windows: `src-tauri/icons/icon.ico` (16, 24, 32, 48, 64, 128, 256px), `src-tauri/resources/icons/doc-hwp.ico`, `doc-hwpx.ico`
    - Linux: `src-tauri/icons/{32x32,128x128,256x256,512x512}.png`, `icon.svg`, MIME 아이콘(`application-x-hwp.svg`, `application-vnd.hancom.hwpx.svg`)

### 5.2 오픈소스 한글 폰트 기본 번들링 설계 (FR-04)
- **목표**: Windows 전용 폰트(맑은 고딕, 함초롬바탕/돋움, 바탕, 굴림 등)가 없는 최소 설치 Linux 환경에서도 한글 문서 렌더링 깨짐 방지.
- **번들 폰트 구성** (SIL Open Font License 1.1, WOFF2 압축으로 용량 최적화):
  - 고딕/산세리프 폴백: `Noto Sans KR` (Regular, Bold) 또는 `NanumGothic` (Regular, Bold)
  - 명조/세리프 폴백: `NanumMyeongjo` (Regular, Bold)
  - 고정폭 폴백: `NanumGothicCoding` (Regular)
  - 예상 추가 용량: WOFF2 압축 기준 약 **12~20MB** (전체 설치 패키지 목표 **35~50MB**)
- **주입 방식**:
  - `src-tauri/resources/fonts/`에 배치하고 `local_server.rs`의 `/<token>/fonts/` 경로로 서빙
  - 번들 로드 시 셸이 생성한 `@font-face` 폴백 매핑 CSS(예: `'맑은 고딕'`, `'함초롬돋움'`, `'돋움'`, `'굴림'` → 번들 고딕, `'바탕'`, `'함초롬바탕'`, `'궁서'` → 번들 명조)를 주입하여 OS 설치 폰트가 우선 사용되고 미설치 시에만 번들 폰트로 자동 폴백되도록 구성.

### 5.3 OS 파일 확장자 연결 및 싱글 인스턴스
- **싱글 인스턴스 (`tauri-plugin-single-instance`)**:
  - 탐색기에서 두 번째 `.hwp` 파일을 더블클릭하면 새 프로세스를 띄우지 않고 기존 실행 중인 창의 `os-open-files` 이벤트로 경로를 전달해 새 탭으로 오픈.
- **Linux**:
  - `.deb`/`.rpm`: `/usr/share/applications/open-hwp.desktop` (`MimeType=application/x-hwp;application/vnd.hancom.hwpx;`) 및 `/usr/share/mime/packages/open-hwp.xml` 설치 후 post-install 스크립트로 MIME/아이콘 캐시 갱신.
  - `.AppImage`: 설정 또는 첫 실행 안내에서 `~/.local/share/applications/open-hwp.desktop` 등록 지원.
- **Windows**:
  - NSIS/MSI 설치 시 `tauri.conf.json`의 `fileAssociations` 설정 및 커스텀 NSIS 훅으로 `.hwp`, `.hwpx` 확장자와 `doc-hwp.ico`/`doc-hwpx.ico` 연결.

---

## 6. CI/CD 및 자동 번들 퍼블리싱 파이프라인

### 6.1 `publish-bundle.yml` (번들 자동 배포)
1. **트리거**: `schedule: '0 */6 * * *'` (6시간 간격) 및 `workflow_dispatch`
2. **버전 확인**: `npm view @rhwp/editor version` 조회 후 GitHub Releases 최신 `bundle-manifest.json`의 `rhwpVersion`과 비교
3. **번들 빌드**: `scripts/build-rhwp-bundle.mjs`로 정적 자산 추출·패키징(`rhwp-bundle-<ver>.tar.gz`) 및 `bundle-meta.json` 포함
4. **자동 스모크 테스트**:
   - 로컬 테스트 서버로 생성된 번들을 서빙하고 Playwright 헤드리스 브라우저에서 `ready` 핸드셰이크, 샘플 `.hwp`/`.hwpx` 로드, 바이트 재추출(`export`) 통과 여부 검증
   - 실패 시 배포 중단 및 GitHub Issue/알림 생성
5. **릴리즈 게시**: SHA-256 해시 계산 → `bundle-manifest.json` 갱신 → GitHub Releases(`bundle-latest` 및 `bundle-v<ver>`) 업로드

### 6.2 `release-app.yml` (데스크톱 셸 빌드)
- **트리거**: `v*.*.*` 태그 푸시
- **매트릭스 빌드**:
  - `ubuntu-22.04` (x64): `.AppImage`, `.deb`, `.rpm`
  - `windows-latest` (x64): NSIS `.exe`, `.msi`, 포터블 `.zip`
- **내장 번들 포함**: 빌드 시점에 최신 검증된 `rhwp` 번들과 한글 폰트, 플랫폼 아이콘을 `src-tauri/resources/`에 자동 포함

---

## 7. 단계별 개발 일정 (WBS) 및 테스트 계획

### 7.1 단계별 작업 목록

- **Phase 1: 실사용 중심 MVP**
  - [ ] Tauri v2 + Vite + TypeScript 프로젝트 초기화 및 디렉토리 구성
  - [ ] 마스터 SVG(`icon.svg`, `doc-hwp.svg`, `doc-hwpx.svg`) 디자인 및 `scripts/generate-icons.sh` 구축
  - [ ] 오픈소스 한글 폰트(WOFF2) 번들링 및 `local_server.rs` 정적/폰트 서빙 구현
  - [ ] `scripts/build-rhwp-bundle.mjs` 작성 및 `builtin-bundle/` 내장
  - [ ] `RhwpAdapter` 및 `TabManager`(멀티 탭 + 하이브리드 LRU 최대 5개) 구현
  - [ ] OS 네이티브 메뉴바, 슬림 탭 바, Welcome View(최근 파일), 상태바 구현
  - [ ] 로컬 파일 열기/원자적 저장/다른 이름으로 저장/새 빈 문서 생성/인쇄/미저장 닫기 보호 구현
  - [ ] `tauri-plugin-single-instance` 및 Linux/Windows `.hwp`/`.hwpx` 파일 확장자 연결 적용
- **Phase 2: 런타임 번들 자동 업데이터**
  - [ ] `bundle_updater.rs` 구현 (매니페스트 조회, HTTPS 검증, 스트리밍 다운로드, SHA-256, Zip Slip 방어, `staging/` → `releases/` 원자적 전환)
  - [ ] 상단 알림 배너(`UpdateBanner`) + OS 네이티브 알림 + 5초 카운트다운 자동 리로드 구현
  - [ ] 미저장 Dirty 탭 보호 및 리로드 시 열린 탭 스냅샷 자동 복원 구현
  - [ ] 5초 `ready` 헬스체크 실패 시 자동 롤백 + `blockedVersions` 기록 + 구버전 자동 정리 구현
  - [ ] 설정 모달(`Ctrl+,`) 및 수동 체크/롤백/초기화 UI 구현
- **Phase 3: CI/CD 및 자동 번들 퍼블리싱**
  - [ ] `publish-bundle.yml` + Playwright 스모크 테스트 구축
  - [ ] `release-app.yml` Linux(`.AppImage`/`.deb`/`.rpm`) + Windows(NSIS/MSI/포터블) 빌드 구축
- **Phase 4: 고도화**
  - [ ] 앱 재실행 시 이전 열려있던 탭 세션 자동 복원
  - [ ] OS 다크 모드 테마 동기화
  - [ ] Tauri Updater를 통한 Desktop Shell 자체 자동 업데이트

### 7.2 핵심 검증 시나리오 (QA Checklist)

| ID | 시나리오 | 기대 결과 |
| :--- | :--- | :--- |
| **TC-01** | Linux/Windows 탐색기에서 `.hwp` 더블클릭 후 두 번째 `.hwpx` 더블클릭 | 단일 창에 2개 탭으로 열리고 두 번째 탭이 활성화됨 |
| **TC-02** | 탭 7개 오픈(그중 2개는 Dirty) 후 탭 전환 | 최근 5개 및 Dirty 2개 유지, 오래된 Clean 탭만 절전 후 재클릭 시 정상 복원 |
| **TC-03** | 새 `rhwp` 번들 게시 → 앱 실행(모든 탭 Clean) | 알림 배너 표시 → 자동 다운로드/검증 → 5초 카운트다운 후 리로드 & 열린 탭 복원 |
| **TC-04** | 새 `rhwp` 번들 게시 → 1개 탭 편집 중(Dirty) | 강제 리로드 없이 대기 배너 유지 → 저장 완료 또는 재실행 시 새 버전 적용 |
| **TC-05** | SHA-256이 변조된 번들 또는 `ready` 미응답 손상 번들 테스트 | 변조 시 설치 차단 / 로딩 실패 시 5초 내 `previousVersion` 자동 롤백 & 경고 표시 |
| **TC-06** | 네트워크 완전 차단(오프라인) 상태에서 앱 실행 및 편집/저장 | 오류 팝업 없이 2초 이내 실행, 모든 열기/편집/저장 정상 동작 |
| **TC-07** | 한글 폰트 미설치 최소 Linux 환경에서 HWP 열기 | 번들된 오픈소스 한글 폰트로 폴백되어 글자 깨짐 없이 렌더링 |
| **TC-08** | Linux 런처·패널 및 Windows 작업표시줄·탐색기 아이콘 확인 | 앱 아이콘 및 `.hwp`/`.hwpx` 문서 아이콘이 모든 해상도에서 선명하게 표시 |
