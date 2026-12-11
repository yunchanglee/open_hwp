# Phase 1 QA 및 디자인 가이드 검증 보고서

- **검증 일시**: 2026-12-11
- **검증 대상**: Phase 1 (실사용 중심 MVP — Component 0~4)
- **검증 수행**: QA Auditor 서브에이전트 (`qa-auditor`)
- **최종 판정**: **PASS (Approved — 발견된 Critical 3건, Major 5건, Minor 5건 모두 해결 및 재검증 완료)**

---

## 1. 최종 재검증 테스트 실행 결과 (수정 후)

| 검증 항목 | 명령어 | 결과 | 비고 |
| :--- | :--- | :---: | :--- |
| Rust 포맷 검사 | `cargo fmt --check` | PASS | 포맷 위반 없음 |
| Rust 정적 분석 | `cargo clippy --offline --all-targets -- -D warnings` | PASS | 경고 **0건** |
| Rust 단위 테스트 | `cargo test --offline` | PASS (5/5) | `local_server`, `file_ops` 통과 |
| 프론트엔드 빌드 | `npm run build` | PASS | `tsc --noEmit` + `vite build` 통과 |
| 프론트엔드 단위 테스트 | `npm test` | PASS (5/5) | `tests/unit/tabManager.test.ts` 통과 |
| Playwright E2E | `npx playwright test tests/e2e/phase1.spec.ts` | PASS (4/4) | 디자인 가이드·실제 `rhwp` WASM·단축키·UnsavedModal·LRU 전수 통과 |

---

## 2. 발견 및 조치 완료 내역

### 2.1 Critical

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P1-C01** | `src-tauri/capabilities/default.json` | `core:window:allow-destroy`, `core:window:allow-set-title` 권한 누락으로 실제 앱 종료·창 제목 변경 불가 | `default.json`에 두 권한 추가 및 확인 | RESOLVED |
| **P1-C02** | `src/adapter/rhwpAdapter.ts`, `scripts/build-rhwp-bundle.mjs` | `chrome: { menu: false }` 시 `#studio-header` 전체가 숨겨져 `#icon-toolbar`, `#style-bar`가 사라지는 문제 | 부트스트랩 CSS에서 `#menu-bar`만 숨기고 `#studio-header`는 유지하도록 수정 후 `prepare:bundle` 재빌드, E2E 검증 | RESOLVED |
| **P1-C03** | `tests/e2e/phase1.spec.ts` | `UnsavedModal`, `WelcomeView` 복귀, 중복 열기, `rhwp` 툴바 노출, iframe 포커스 단축키, 최근 파일 클릭, 읽기 오류 UI E2E 누락 | 4개 종합 E2E 스위트로 확장하고 전수 통과 확인 | RESOLVED |

### 2.2 Major

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P1-M01** | `src/main.ts`, `src-tauri/src/menu.rs`, `scripts/build-rhwp-bundle.mjs` | iframe 포커스 상태에서 `Ctrl+1~9` 등 셸 단축키 미전달 및 `편집(E)` 메뉴 연동 보완 | iframe `keydown` → `open-hwp:shortcut` 브리지, `menu.rs` `edit:*`/`view:tab-1..9` 및 `RhwpAdapter.executeCommand` 구현 | RESOLVED |
| **P1-M02** | `src/components/UnsavedModal.ts`, `src/components/InfoModal.ts` | 포커스 트랩/복원 누락 및 다중 탭 닫기 버튼 라벨 분기 오류 | `src/utils/modalFocus.ts` 공통 유틸로 포커스 트랩·복원 적용 및 `isAppQuit` vs `tabs.length > 1` 라벨 분기 수정 | RESOLVED |
| **P1-M03** | `src/components/SettingsModal.ts` | 탭 전환 시 포커스 유실, 상태 메시지 잔존, 알림 방식 라디오 UI 규격 불일치 | 탭 전환 포커스 유지, 콜백 반환값 기반 상태 메시지 갱신, 라디오 그룹 UI 적용 | RESOLVED |
| **P1-M04** | `src/state/tabManager.ts`, `src/adapter/rhwpAdapter.ts`, `src/main.ts` | `saveTab` 실패 시 예외 처리 누락, `setVersionLabel` 미연결, 드롭 하이라이트 가드 누락 | `saveTab` 오류 메시지 전달 및 `false` 반환, `setVersionLabel` 연결, `tabs.length === 0` 가드 추가 | RESOLVED |
| **P1-M05** | `src-tauri/src/file_ops.rs` | `create_blank_document_impl` 포맷 검증 누락 | `hwp`/`hwpx` 유효성 검증 추가 | RESOLVED |

### 2.3 Minor

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P1-N01** | `src/components/TabBar.ts`, `src/styles/main.css` | 탭 `ArrowLeft`/`ArrowRight` 탐색 미지원 및 `+` 버튼 스크롤 고정 미흡 | 화살표 키 탐색 추가 및 `.tab-list` 독립 스크롤 분리 | RESOLVED |
| **P1-N02** | `src/components/StatusBar.ts` | 긴 경로 중앙 축약 미적용 | `truncateMiddle` 적용 | RESOLVED |
| **P1-N03** | `src/components/WelcomeView.ts`, `src/styles/main.css` | 최근 파일 행 높이 조정(`38px` 기준) | 패딩 축소(`4px 12px`)로 컴팩트 높이 맞춤 | RESOLVED |
| **P1-N04** | `scripts/prepare-fonts.mjs` | `@fontsource` WOFF2 `unicode-range` 미명시 | 한글/라틴 `unicode-range` 명시 | RESOLVED |
| **P1-N05** | `src-tauri/Cargo.toml` | Phase 1 미사용 의존성으로 clippy 경고 발생 | Phase 1 범위 정리로 clippy 경고 0건 달성 (Phase 2에서 업데이터 크레이트 재추가 예정) | RESOLVED |
