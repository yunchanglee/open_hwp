# Phase 4 (Component 7) & 전체 최종 QA · 디자인 가이드 검증 보고서

- **검증 일시**: 2026-12-11
- **검증 대상**: Phase 4 고도화(세션 복원 · OS 다크 모드 동기화 · Desktop Shell 자체 업데이트) 및 Phase 1~4 전체 회귀·`docs/DESIGN_GUIDE.md` 준수 여부
- **검증 수행**: QA Auditor 서브에이전트 (`qa-auditor`)
- **최종 판정**: **PASS (Approved — 발견된 Critical 2건, Major 6건, Minor 5건 모두 해결 및 재검증 완료)**

---

## 1. 최종 테스트 및 정적 분석 실행 결과 (수정 후)

| 검증 항목 | 명령어 | 결과 | 비고 |
| :--- | :--- | :---: | :--- |
| Rust 포맷 검사 | `cargo fmt --manifest-path src-tauri/Cargo.toml --check` | PASS | 위반 없음 |
| Rust 정적 분석 | `cargo clippy --manifest-path src-tauri/Cargo.toml --offline --all-targets -- -D warnings` | PASS | 경고 **0건** |
| Rust 단위·통합 테스트 | `cargo test --manifest-path src-tauri/Cargo.toml --offline` | PASS (**14/14**) | `BypassSandbox` 기준 (HTTP 통합·세션·셸 업데이터 보안·역직렬화 하위 호환 포함) |
| 프론트엔드 빌드 | `npm run build` (`tsc --noEmit && vite build`) | PASS | `dist/assets/index-BP7LWkLU.css`, `dist/assets/index-2qa1vxGp.js`, `dist/theme-boot.js` |
| 프론트엔드 단위 테스트 | `npm test` (`vitest run`) | PASS (**15/15**) | `tabManager.test.ts`(5) + `updateController.test.ts`(7) + `phase4.test.ts`(3) |
| Playwright E2E & Smoke | `npx playwright test` | PASS (**14/14**) | `phase1.spec.ts`(4) + `phase2.spec.ts`(4) + `phase4.spec.ts`(5) + `bundle-smoke.spec.ts`(1) |

---

## 2. 발견 및 조치 내역

### 2.1 Critical

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P4-C01** | `src-tauri/tauri.conf.json`, `.github/workflows/release-app.yml` | `bundle.createUpdaterArtifacts: true` 및 CI 서명 키(`TAURI_SIGNING_PRIVATE_KEY`) 전달 누락으로 릴리즈 시 `.sig`/`latest.json` 미생성 | `tauri.conf.json`에 `"createUpdaterArtifacts": true` 활성화 및 `release-app.yml`에 `TAURI_SIGNING_PRIVATE_KEY`/`PASSWORD` 및 `includeUpdaterJson: true` 추가 | RESOLVED |
| **P4-C02** | `src/main.ts`, `src/components/UpdateBanner.ts` | Shell 자체 업데이트 실행 전 미저장(`isDirty`) 탭 보호 부재 및 `shell-ready` 배너 재시작 액션 누락 | `confirmDirtyBeforeShellInstall()`(`UnsavedModal`) 선행 가드, Rust `restart_app` 커맨드 및 `shell-ready` `[지금 재시작]` 버튼(`banner-restart-app`) 추가 | RESOLVED |

### 2.2 Major

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P4-M01** | `src-tauri/src/shell_updater.rs`, `.github/workflows/release-app.yml` | Shell 업데이터 URL과 `OPEN_HWP_MANIFEST_URL` 동적 주입 불일치 | `shell_updater.rs`에 `option_env!("OPEN_HWP_SHELL_UPDATER_URL")` / `OPEN_HWP_SHELL_RELEASES_URL` 지원 추가 및 `release-app.yml`에서 `${{ github.repository }}` 기반 3종 URL 일괄 주입 | RESOLVED |
| **P4-M02** | `src/main.ts` | 파일 인자(`initialFiles`) 실행 시 기존 `session.json` 복원 분기 생략 후 덮어쓰기 발생 | `restoreSession !== false` 시 기존 세션을 먼저 복원한 뒤 `initialFiles`를 추가 오픈·활성화하도록 순서 수정(E2E 4로 검증) | RESOLVED |
| **P4-M03** | `src-tauri/src/shell_updater.rs`, `src/main.ts`, `src/types/ipc.ts` | Shell 업데이트 확인 실패 시 오프라인에서도 브라우저가 자동 오픈되고 `shell-update-status`가 번들 카운트다운과 충돌 | `ShellUpdateInfo.checkFailed` 구분으로 실패 시 브라우저 미오픈 및 `banner-danger` 표시, 번들 `CountdownApply`/`Reloading` 중 이벤트 보호(E2E 4로 검증) | RESOLVED |
| **P4-M04** | `public/theme-boot.js`, `index.html`, `src/state/themeManager.ts` | 비동기 `get_bootstrap_info` 완료 전 초기 라이트 배경 FOUC 발생 | `public/theme-boot.js`(CSP `'self'`)를 `<head>`에서 동기 로드해 `open-hwp:theme-mode` 캐시 및 `prefers-color-scheme` 기반 첫 페인트 즉시 다크 테마 적용 | RESOLVED |
| **P4-M05** | `src/styles/tokens.css`, `src/styles/main.css`, `docs/DESIGN_GUIDE.md` | 다크 모드 `--oh-text-muted`(`#64748b`) 명도 대비(3.07:1) 및 라이트 `.b-btn-amber`/`.chip-hwpx` 소형 텍스트 대비 미달 | 다크 모드 `--oh-text-muted: #94a3b8`(5.71:1+), `--oh-text-secondary: #cbd5e1` 상향 및 라이트 `.b-btn-amber`(`#b45309`, 5.02:1)·`.chip-hwpx`(`#0f766e`, 5.47:1) 토큰 도입 | RESOLVED |
| **P4-M06** | `src/styles/main.css`, `src/components/UnsavedModal.ts`, `SettingsModal.ts` | `SettingsModal` 오픈 상태에서 Shell 업데이트 설치 시 `UnsavedModal`이 동일 `z-index: 100` 뒤로 가려지고 `Esc` 시 두 모달이 동시 반응 | `[data-testid="unsaved-modal-backdrop"]` `z-index: 120` 및 `prompt()` 최상단 DOM 이동, `Escape` 단독 닫기 가드 구현(E2E 5 검증 통과) | RESOLVED |

### 2.3 Minor

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P4-N01** | `src-tauri/src/state.rs`, `src-tauri/src/shell_updater.rs`, `src/components/UpdateBanner.ts`, `SettingsModal.ts` | Shell 업데이터 동시 실행 락 및 UI 버튼 중복 클릭 방지 부재 | `AppState.shell_update_lock` (`tokio::sync::Mutex`) 추가 및 `shellBusy`/`disabled` 상태 제어 적용 | RESOLVED |
| **P4-N02** | `src/state/sessionHelper.ts` | 손상/권한 오류 탭(`lifecycle === 'error'`)이 `session.json`에 잔존 가능 | `buildCleanSessionSnapshot`에서 `tab.lifecycle === 'error'` 필터링 추가(단위 테스트 검증) | RESOLVED |
| **P4-N03** | `src/components/SettingsModal.ts`, `src/main.ts` | 설정 저장 실패 안내 미비 및 이벤트/테마 리스너 정리 누락 | `saveSettingsSafely()` 에러 안내 추가 및 `unlistenFns` 일괄 해제 구현 | RESOLVED |
| **P4-N04** | `docs/DESIGN_GUIDE.md` | Phase 4 추가 컨트롤·배너 버튼·WCAG AA 개선 토큰 문서 동기화 필요 | `ShellUpgradeRequired`, `SettingsModal`, 2.2절 요약 표 및 7절 라이트/다크 토큰 표 전체 동기화 | RESOLVED |
| **P4-N05** | `src/main.ts`, `docs/qa/phase4-test-report.md` | `native-menu-action` 리스너 unlisten 등록 일관성 확보 및 보고서 최종 판정 반영 | `unlistenFns.push(...)` 등록 및 보고서 최종 수치(Playwright 14/14)·판정 갱신 | RESOLVED |
