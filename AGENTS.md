# AGENTS.md — Open HWP 프로젝트 가이드

이 파일은 `open_hwp` 저장소에서 작업하는 AI 에이전트 및 개발자를 위한 핵심 컨텍스트와 작업 규칙을 정의합니다.

---

## 1. 핵심 기준 문서 (Source of Truth)

- **PRD (제품 요구사항 문서)**: [`docs/PRD.md`](docs/PRD.md)
  - 프로젝트의 목표, 아키텍처, 기능/비기능 요구사항, 아이콘 규격, 번들 업데이트 정책, 마일스톤, 완료 기준이 정의되어 있습니다.
  - 새로운 기능을 설계·구현하거나 구조를 변경하기 전에 반드시 `docs/PRD.md`를 먼저 읽고 요구사항을 준수해야 합니다.
  - 요구사항이나 아키텍처 결정 사항이 변경될 경우 `docs/PRD.md`도 함께 최신화합니다.
- **PLAN (상세 기능 및 기술 기획서)**: [`docs/PLAN.md`](docs/PLAN.md)
  - `docs/PRD.md`를 기반으로 확정된 의사결정(ADR), 화면/UX 레이아웃(네이티브 메뉴바 + 멀티 탭 + 하이브리드 LRU 캐시), 런타임 업데이트 상태 머신, Tauri IPC 계약, 데이터 모델, 아이콘·한글 폰트 번들링 설계, GitHub Actions CI/CD, WBS 및 QA 검증 시나리오가 정의되어 있습니다.
  - 실제 구현·API 설계·UI 구성·테스트 작성 시 반드시 `docs/PLAN.md`의 명세와 계약을 준수하며, 설계 변경 시 `docs/PRD.md`와 함께 동기화합니다.
- **IMPLEMENTATION_PLAN (상세 구현 계획서)**: [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md)
  - Phase 0(개발 환경 사전 준비 및 Git 초기화)부터 Phase 1~4까지의 컴포넌트별 파일 생성 명세, `Cargo.toml`/`package.json`/`tauri.conf.json` 설정, `rhwp` 번들·아이콘·한글 폰트 빌드 스크립트, Rust/TypeScript 모듈 구현 계약, CI/CD, 자동화/수동 검증 절차가 정의되어 있습니다.
  - 실제 코드 구현을 담당하는 에이전트는 `docs/IMPLEMENTATION_PLAN.md`의 순서(Component 0 → 6)와 검증 기준을 따라 작업을 진행합니다.
- **DESIGN_GUIDE (디자인 시스템 및 UI/UX 가이드)**: [`docs/DESIGN_GUIDE.md`](docs/DESIGN_GUIDE.md)
  - 브랜드 컬러 팔레트(`#0F4C81` Ink Blue / `#14B8A6` Live Teal), Light/Dark CSS 디자인 토큰(`--oh-*`), 타이포그래피·간격·모션, 앱/문서 마스터 아이콘(`assets/icons/icon.svg`, `doc-hwp.svg`, `doc-hwpx.svg`), 컴포넌트별 픽셀 스펙(TabBar `34px`, UpdateBanner `36px` 7종 상태, WelcomeView, StatusBar `24px`, Settings/Unsaved 모달) 및 접근성 기준이 정의되어 있습니다.
  - 인터랙티브 시각 시안은 [`docs/design-mockup.html`](docs/design-mockup.html)에 있으며, 프론트엔드 UI 및 아이콘 구현 시 반드시 `docs/DESIGN_GUIDE.md`의 토큰과 규격을 준수합니다.

---

## 2. 프로젝트 개요

- **제품명**: Open HWP (`open_hwp`)
- **목적**: 오픈소스 [`edwardkim/rhwp`](https://github.com/edwardkim/rhwp) (Rust + WASM, MIT License)를 기반으로 Linux와 Windows에서 실행 가능한 경량 HWP/HWPX 데스크톱 뷰어·에디터 앱 구축
- **핵심 전략**: **앱 재빌드 없는 런타임 번들 자동 업데이트 구조**
  - 데스크톱 셸(Tauri v2)과 `rhwp` 엔진·에디터 번들(HTML/JS/WASM)을 분리
  - `rhwp` 신규 버전 배포 시 사용자에게 알림을 표시하고 백그라운드에서 자동 다운로드·검증·적용

---

## 3. 지원 플랫폼 및 기술 스택

- **지원 OS**:
  - **Linux**: Ubuntu 22.04+, Debian, Fedora 등 (`.AppImage`, `.deb`, `.rpm`, X11/Wayland)
  - **Windows**: Windows 10 (1809+) / Windows 11 (NSIS `.exe`, `.msi`, 포터블)
- **확정 스택**:
  - **Desktop Shell**: Tauri v2 (Rust 백엔드 + Vite / TypeScript 프론트엔드, 앱 ID `com.openhwp.app`)
  - **Engine Bundle**: `@rhwp/editor` / `rhwp-studio` 정적 번들 (GitHub Releases 자동 퍼블리싱)
  - **한글 폰트 폴백**: 오픈소스 한글 폰트(Noto Sans KR / 나눔 계열, WOFF2, OFL) 기본 번들링

---

## 4. 아키텍처 및 구현 불변 원칙

1. **Shell과 Runtime Bundle의 엄격한 분리**
   - `rhwp` 내부 소스 코드를 직접 포크·수정하지 않습니다.
   - 데스크톱 전용 기능(파일 I/O, 확장자 연결, 메뉴, 상태바, 업데이트 알림)은 모두 Shell 레이어에 구현합니다.
2. **단일 어댑터 격리 (`RhwpAdapter`)**
   - Shell과 `rhwp` 번들 간 통신은 단일 어댑터(`src/adapter/rhwpAdapter.ts`)로만 캡슐화하여 `rhwp` API 변경 시 수정 범위를 최소화합니다.
3. **안전한 런타임 자동 업데이트 (FR-01)**
   - 새 번들 감지 시 사용자에게 비침습적 알림(배너/토스트 및 선택적 OS 알림)을 표시하고 자동으로 업데이트를 진행합니다.
   - 다운로드는 HTTPS 전용 + `bundle-manifest.json`의 `sha256` 무결성 검증 + `minShellVersion` 호환성 체크 + Zip Slip 방어를 필수로 수행합니다.
   - `staging/` 격리 후 원자적 교체(`current.json`)를 수행하며, 모든 탭이 Clean 상태면 5초 카운트다운 배너(`[지금 적용]`/`[나중에]`) 후 자동 리로드 및 열린 탭을 복원합니다.
   - 새 번들 `ready` 헬스체크(5초) 실패 시 이전 정상 버전(`previousVersion`) 또는 내장 번들(`builtin-bundle/`)로 자동 롤백하고 실패 버전을 `blockedVersions`에 기록합니다.
   - **미저장 문서 보호**: 편집 중인 미저장 변경 사항(`isDirty`)이 있는 탭이 1개라도 있으면 절대로 강제 리로드하지 않습니다.
4. **멀티 탭 및 하이브리드 LRU 메모리 관리**
   - MVP부터 단일 창 멀티 탭(OS 네이티브 메뉴바 + 슬림 탭 바 + Welcome View)을 지원합니다.
   - 최근 활성 탭 최대 5개의 `rhwp` iframe을 유지하고 초과된 Clean 탭만 절전 후 재로드하며, 미저장 Dirty 탭은 절대 언로드하지 않습니다.
5. **로컬 보안 및 오프라인 동작**
   - 사용자의 HWP/HWPX 문서 내용은 절대 외부 서버로 전송하지 않습니다(100% 로컬 처리).
   - 로컬 번들 서빙 서버는 `127.0.0.1` 루프백 바인딩 및 세션 토큰 검증을 적용합니다.
   - 오프라인/폐쇄망 환경에서도 내장 또는 로컬 캐시 번들로 오류 없이 실행되어야 합니다.
6. **크로스플랫폼 앱 아이콘 및 OS 통합**
   - 마스터 벡터(`assets/icons/icon.svg`, 블루/틸 모던 미니멀 문서 + 한글 모티프)를 기준으로 Linux(PNG/SVG/Freedesktop `.desktop`/MIME)와 Windows(멀티 해상도 `.ico`/문서 아이콘) 아이콘을 일괄 생성·관리합니다.
   - `.hwp`, `.hwpx` 파일 확장자 연결(`tauri-plugin-single-instance`) 및 오픈소스 한글 폰트 기본 번들링을 적용합니다.

