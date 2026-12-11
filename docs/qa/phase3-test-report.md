# Phase 3 QA 및 디자인 가이드 검증 보고서

- **검증 일시**: 2026-12-11
- **검증 대상**: Phase 3 (OS 통합, 패키징, 스모크 테스트 및 CI/CD — Component 6)
- **검증 수행**: QA Auditor 서브에이전트 (`qa-auditor`)
- **최종 판정**: **PASS (Approved — 발견된 Critical 1건, Major 3건, Minor 6건 모두 해결/수용 및 재검증 승인 완료)**

---

## 1. 초기 감사 및 테스트 실행 요약

| 검증 항목 | 명령어 | 결과 | 비고 |
| :--- | :--- | :---: | :--- |
| Rust 포맷 검사 | `cargo fmt --manifest-path src-tauri/Cargo.toml --check` | PASS | 위반 없음 |
| Rust 정적 분석 | `cargo clippy --manifest-path src-tauri/Cargo.toml --offline --all-targets -- -D warnings` | PASS | 경고 0건 |
| Rust 단위·통합 테스트 | `cargo test --manifest-path src-tauri/Cargo.toml --offline` | PASS (11/11) | `open_hwp_lib` 11건 통과 (`BypassSandbox`) |
| 프론트엔드 빌드 | `npm run build` | PASS | `tsc --noEmit` + `vite build` 통과 |
| 프론트엔드 단위 테스트 | `npm test` | PASS (12/12) | `tabManager.test.ts` (5) + `updateController.test.ts` (7) |
| Playwright E2E & Smoke | `npx playwright test` | PASS (9/9) | Phase 1 E2E (4) + Phase 2 E2E (4) + Smoke (1) |
| Linux 패키징 | `tauri build --bundles deb` / `appimage` | PASS | `.deb` **50.54 MiB** (52,991,026 B), `.AppImage` **125.93 MiB** |

---

## 2. 발견 및 조치 내역

### 2.1 Critical

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P3-C01** | `src-tauri/windows/hooks.nsh` | Windows 파일 연결 레지스트리 커맨드가 존재하지 않는 `"$INSTDIR\Open HWP.exe"`를 참조하여 더블클릭 실행 불가 (`Cargo.toml` 실제 바이너리명 `open-hwp.exe`) | 실행 커맨드를 `"$INSTDIR\open-hwp.exe" "%1"`로 수정 | RESOLVED |

### 2.2 Major

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P3-M01** | `src-tauri/windows/hooks.nsh` | 언인스톨 시 `HKCU\Software\Classes\.hwp`/`.hwpx` 기본값을 복원·정리하지 않아 삭제된 ProgID를 가리키는 댕글링 연결 잔존 | `LogicLib.nsh` 기반 설치 시 기존 연결 백업(`OpenHWP.Backup`) 및 언인스톨 시 조건부 복원/삭제 구현 | RESOLVED |
| **P3-M02** | `.github/workflows/release-app.yml`, `scripts/generate-icons.sh` | Windows CI에서 Chocolatey `ImageMagick` 설치 후 `$GITHUB_PATH` 미갱신 시 `C:\Windows\System32\convert.exe` 충돌 위험 | `release-app.yml` Windows 스텝에서 `$env:GITHUB_PATH`에 ImageMagick/Chocolatey 경로 추가 및 `generate-icons.sh` 내 `System32/convert.exe` 폴백 차단 가드 적용 | RESOLVED |
| **P3-M03** | `.github/workflows/release-app.yml` | 기획 문서(`PRD.md`, `PLAN.md`, `IMPLEMENTATION_PLAN.md`)에 명시된 Windows 포터블 `.zip` 산출물 패키징/업로드 스텝 누락 | `release-app.yml` Windows 매트릭스에 `open-hwp.exe` + `resources/` 기반 `Open HWP_<tag>_x64-portable.zip` 압축 및 `gh release upload` 스텝 추가 | RESOLVED |

### 2.3 Minor

| ID | 위치 | 상세 내용 | 조치 내역 | 상태 |
| :--- | :--- | :--- | :--- | :---: |
| **P3-N01** | `scripts/build-rhwp-bundle.mjs` | 중복 `rhwp_bg.wasm`(28MB) 제거 변경사항 미커밋 상태 (이전 상태 기준 `.deb` 62MB → 50.54 MiB 절감) | Phase 3 QA 승인 후 커밋 반영 및 `builtin-bundle` 재생성 검증 완료 | RESOLVED |
| **P3-N02** | `.github/workflows/release-app.yml` | Linux AppImage 빌드 시 `NO_STRIP` 미지정으로 최신 라이브러리 `.relr.dyn` strip 실패 가능성 | `tauri-action` `env`에 `NO_STRIP: '1'` 추가 | RESOLVED |
| **P3-N03** | `.github/workflows/publish-bundle.yml`, `playwright.config.ts` | 스모크 테스트 단독 실행 시 불필요한 `vite preview` `webServer` 구동 및 `gh-pages` 단독 변경 시 버전 처리 | `playwright.config.ts`에 `PLAYWRIGHT_SKIP_WEBSERVER=1` 분기 추가 및 `publish-bundle.yml` 적용 (`gh-pages` 해시 변경 시 빌드 트리거 유지) | RESOLVED |
| **P3-N04** | `tests/smoke/bundle-smoke.spec.ts` | `.hwp` 바이너리 생성 크기만 확인하고 재로드·SVG 렌더링 검증 미수행 | `exportHwp()` 결과를 `studio.loadFile(..., 'smoke.hwp')`로 재로드해 `pageCount >= 1` 및 `getPageSvg(0)` 검증 추가 | RESOLVED |
| **P3-N05** | `src-tauri/target/release/bundle/` | `.deb` 크기 **50.54 MiB**(목표 35~50 MB 근접) 및 `.AppImage`(125.93 MiB, `libwebkit2gtk` 내장) 첫 실행 데스크톱 등록 안내 미구현 | `rhwp-studio` 내장 폰트·WASM(약 66MB 비압축) 구조상 최소 50.54 MiB 확인, AppImage는 `Open HWP.desktop` 포함 및 실행 동작 확인 (차후 고도화 백로그로 유지) | ACCEPTED |
| **P3-N06** | `scripts/generate-icons.sh`, `src-tauri/icons/icon.ico` | `tauri icon` 출력 `icon.ico`에 `128px` 해상도 레이어 누락 | `generate-icons.sh`에서 `rsvg-convert` + ImageMagick으로 16/24/32/48/64/128/256px 전체 포함 `src-tauri/icons/icon.ico` 생성 확인 | RESOLVED |
