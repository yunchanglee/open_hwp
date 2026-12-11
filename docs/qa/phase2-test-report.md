# Phase 2 QA 및 디자인 가이드 검증 보고서

- **검증 일시**: 2026-12-11
- **검증 대상**: Phase 2 (런타임 번들 자동 업데이터 & 롤백 시스템 — Component 5)
- **검증 수행**: QA Auditor 서브에이전트 (`qa-auditor`)
- **최종 판정**: **PASS (Approved — 발견된 Critical 1건, Major 5건, Minor 4건 모두 해결 및 재검증 완료)**

---

## 1. 최종 재검증 테스트 실행 결과 (수정 후)

| 검증 항목 | 명령어 | 결과 | 비고 |
| :--- | :--- | :---: | :--- |
| Rust 포맷 검사 | `cargo fmt --check` | PASS | 포맷 위반 없음 |
| Rust 정적 분석 | `cargo clippy --offline --all-targets -- -D warnings` | PASS | 경고 **0건** |
| Rust 단위·통합 테스트 | `cargo test --offline` | PASS (11/11) | 실제 `TcpListener` 기반 HTTP 업데이트 파이프라인 통합 테스트 포함 |
| 프론트엔드 빌드 | `npm run build` | PASS | `tsc --noEmit` + `vite build` 통과 |
| 프론트엔드 단위 테스트 | `npm test` | PASS (12/12) | `tabManager.test.ts`(5) + `updateController.test.ts`(7) |
| Playwright E2E | `npx playwright test tests/e2e/phase1.spec.ts tests/e2e/phase2.spec.ts` | PASS (8/8) | Phase 1(4) + Phase 2(4) 전수 통과 |

---

## 2. 발견 및 조치 완료 내역

### 2.1 Critical

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P2-C01** | `src-tauri/src/bundle_updater.rs`, `src-tauri/src/state.rs`, `src/main.ts` | 재실행으로 연기된 손상 번들 부팅 시 자동 `rollback_bundle` 경로 부재 | `pending_version`/`needs_health_check` 분리, 부팅 시 `verifyStartupBundle` 5초 헬스체크 실패 시 자동 `rollback_bundle` 및 성공 시 `mark_bundle_verified` 적용 | RESOLVED |

### 2.2 Major

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P2-M01** | `src-tauri/src/bundle_updater.rs`, `src-tauri/src/state.rs` | `channel`(`stable`/`beta`) 설정 미반영 | `effective_manifest_url(channel)` 및 `stable` 채널 비-stable 매니페스트 스킵 구현 | RESOLVED |
| **P2-M02** | `src-tauri/src/bundle_updater.rs` | 에러 경로에서 `Failed`/`Idle` 이벤트 미발행으로 배너 고착 가능 | `run_update_check_inner` 분리로 모든 오류 경로에서 상태 이벤트 발행 보장 | RESOLVED |
| **P2-M03** | `src-tauri/src/bundle_updater.rs`, `src-tauri/src/state.rs` | `[나중에]` 후 재체크 시 재다운로드 및 `previous_version` 덮어쓰기 위험 | `pending_version` 분리 및 이미 스테이징된 버전 재사용 | RESOLVED |
| **P2-M04** | `src/state/updateController.ts` | `CountdownApply`/`WaitingDirty` 중 `Checking`/`Idle` 수신 시 상태 훼손 | 진행 중 상태 가드 추가 | RESOLVED |
| **P2-M05** | `src-tauri/src/bundle_updater.rs`, `tests/e2e/phase2.spec.ts` | HTTP 통합 테스트 및 Phase 2 주요 E2E 시나리오 누락 | Rust `TcpListener` 통합 테스트 및 E2E(`live-dot.pending`, `[나중에]`, 5초 카운트다운 만료, 0탭 롤백/초기화, `Failed`, `needsHealthCheck` 롤백) 추가 통과 | RESOLVED |

### 2.3 Minor

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P2-N01** | `src-tauri/src/state.rs` | `builtin` 폴백 시 유효하지 않은 `previous_version` 잔존 | `builtin` 폴백 시 `previous_version: None` 반환 | RESOLVED |
| **P2-N02** | `src/state/updateController.ts`, `src-tauri/src/bundle_updater.rs` | 수동 롤백 차단 미전달 및 `[나중에]` 후 앰버 도트 소멸 | 수동 롤백 시 다운로드 버전 전달, `deferredVersion` 상태 유지 | RESOLVED |
| **P2-N03** | `src-tauri/src/bundle_updater.rs` | Zip Bomb 상한, `staging/` 정리, `version` 검증, 설정 변경 즉시 반영 미구현 | 150MB/2000엔트리 상한, `staging/` 정리, `validate_version_segment`, `settings_notify` 구현 | RESOLVED |
| **P2-N04** | `src/components/UpdateBanner.ts`, `SettingsModal.ts`, `tabManager.ts`, `main.css` | 인디터미네이트 애니메이션, `aria-hidden`, HTML 이스케이프, 버전 선반영 미흡 | 인디터미네이트 애니메이션, `aria-hidden`, `escapeHtml`, `reloadWithBundle` 버전 선반영 적용 | RESOLVED |
