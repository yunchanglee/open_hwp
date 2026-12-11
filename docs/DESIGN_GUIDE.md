# DESIGN GUIDE: Open HWP 디자인 시스템 및 UI/UX 가이드

- **문서 버전**: v1.0
- **작성일**: 2026-12-11
- **기준 문서**: [`docs/PRD.md`](PRD.md) · [`docs/PLAN.md`](PLAN.md) · [`docs/IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md)
- **인터랙티브 디자인 시안**: [`docs/design-mockup.html`](design-mockup.html) (브라우저에서 열어 전체 화면·업데이트 배너·모달·아이콘·다크모드 확인 가능)
- **마스터 아이콘 에셋**: [`assets/icons/icon.svg`](../assets/icons/icon.svg), [`assets/icons/doc-hwp.svg`](../assets/icons/doc-hwp.svg), [`assets/icons/doc-hwpx.svg`](../assets/icons/doc-hwpx.svg)

---

## 1. 디자인 철학 및 원칙 (Design Principles)

**컨셉**: *"Quiet Precision for Korean Documents"* — 문서가 주인공이고, 데스크톱 셸은 조용하고 정교하게 뒤로 물러난다.

1. **Zero Visual Clutter (셸 최소화)**: `rhwp-studio` 자체가 문서 편집 툴바를 보유하므로, 셸 크롬(TabBar `34px`, StatusBar `24px`)은 극도로 얇고 중립적인 톤을 유지하여 문서 작업 면적을 극대화합니다.
2. **Native Harmony (OS 조화)**: Linux(GTK/Adwaita/KDE)와 Windows 11(Fluent) 양쪽의 OS 네이티브 메뉴바·타이틀바와 이질감 없이 어우러지는 중립 슬레이트(Slate) 표면을 사용합니다.
3. **Calm & Trustworthy Updates (비침습적 업데이트 피드백)**: 런타임 번들 업데이트는 팝업으로 작업을 방해하지 않고, 조건부 슬림 배너(`36px`)와 명확한 상태 컬러·카운트다운으로 투명하게 안내합니다. 미저장(Dirty) 문서는 시각적으로 즉시 인지되게 강조합니다.
4. **Legibility at Every Scale (소형 해상도·고DPI 가독성)**: 16px 작업표시줄 아이콘부터 4K 150% 스케일링까지 모든 요소가 4px 격자와 WCAG AA(4.5:1 이상) 대비를 준수합니다.

---

## 2. 브랜드 아이덴티티 및 컬러 시스템 (Color Tokens)

### 2.1 브랜드 코어 컬러
- **Primary Ink Blue (`#0F4C81`)**: 신뢰감 있는 공공·비즈니스 문서 아이덴티티의 주 색상 (기본 액션, 활성 탭 인디케이터, HWP 포맷 뱃지)
- **Accent Live Teal (`#14B8A6`)**: 오픈소스·경량·실시간 런타임 엔진 업데이트를 상징하는 보조 포인트 색상 (브랜드 그라데이션, HWPX 포맷 뱃지, 엔진 정상 상태 점)
- **Brand Gradient**: `linear-gradient(135deg, #0F4C81 0%, #0D7490 55%, #14B8A6 100%)`

### 2.2 시맨틱 컬러 토큰 (Light / Dark Mode)

| 토큰명 | Light Mode | Dark Mode (Phase 4) | 용도 |
| :--- | :--- | :--- | :--- |
| `--oh-bg-app` | `#F1F5F9` | `#0F172A` | 앱 셸 외곽 배경 (탭 바 스트립, 캔버스 배경) |
| `--oh-bg-surface` | `#FFFFFF` | `#1E293B` | 활성 탭, 카드, 모달 표면 |
| `--oh-bg-surface-subtle` | `#F8FAFC` | `#162032` | 상태바, 호버 표면, 비활성 입력 영역 |
| `--oh-bg-hover` | `#E2E8F0` | `#334155` | 버튼·탭 호버 배경 |
| `--oh-border` | `#E2E8F0` | `#334155` | 기본 1px 구분선 (탭 바, 상태바, 카드 테두리) |
| `--oh-border-strong` | `#CBD5E1` | `#475569` | 입력 필드, 버튼 테두리 |
| `--oh-text-primary` | `#0F172A` | `#F8FAFC` | 기본 본문, 활성 탭 파일명, 모달 제목 |
| `--oh-text-secondary` | `#475569` | `#CBD5E1` | 비활성 탭, 상태바 정보, 보조 설명 |
| `--oh-text-muted` | `#64748B` | `#94A3B8` | 경로, 타임스탬프, 단축키 힌트 |
| `--oh-brand` | `#0F4C81` | `#38BDF8` | Primary 버튼, 활성 탭 상단 바, 포커스 링 |
| `--oh-brand-hover` | `#0B3B66` | `#0EA5E9` | Primary 버튼 호버 |
| `--oh-accent` | `#0D9488` | `#2DD4BF` | HWPX 뱃지, 엔진 정상 도트 |
| `--oh-dirty` | `#D97706` | `#FBBF24` | 미저장 변경 표시 점(`•`), Dirty 배지 |
| `--oh-info-bg` / `-text` | `#EFF6FF` / `#1D4ED8` | `#172554` / `#93C5FD` | 업데이트 다운로드/검증 배너 |
| `--oh-success-bg` / `-text` | `#ECFDF5` / `#047857` | `#064E3B` / `#6EE7B7` | 업데이트 적용 완료 배너 |
| `--oh-warning-bg` / `-text` | `#FFFBEB` / `#B45309` | `#451A03` / `#FCD34D` | 미저장 Dirty 대기 / 셸 업그레이드 안내 배너 |
| `--oh-danger-bg` / `-text` | `#FEF2F2` / `#B91C1C` | `#450A0A` / `#FCA5A5` | 자동 롤백 경고 / 오류 배너, 위험 버튼 |

---

## 3. 타이포그래피 · 간격 · 라운드 · 모션

### 3.1 UI 폰트 스택
- **UI 기본**: `'Noto Sans KR', 'Segoe UI', 'Malgun Gothic', 'Ubuntu', 'Cantarell', system-ui, -apple-system, sans-serif`
- **경로 / 버전 / 단축키 (Monospace)**: `'NanumGothicCoding', 'JetBrains Mono', 'Cascadia Code', ui-monospace, monospace`
- **문서 폴백 폰트 (번들 내장, OFL 1.1)**: `Noto Sans KR` (고딕 폴백), `NanumMyeongjo` (명조 폴백), `NanumGothicCoding` (고정폭 폴백)

### 3.2 타이포그래피 스케일

| 역할 | 크기 / 행간 | 굵기 | 용도 |
| :--- | :--- | :---: | :--- |
| **Display (Welcome Title)** | `24px / 32px` | `700` | Welcome View 앱 타이틀 |
| **Modal Heading** | `16px / 24px` | `600` | 설정/확인/About 모달 제목 |
| **Section Label** | `13px / 20px` | `600` | 설정 항목 그룹, 최근 파일 섹션 헤더 |
| **Body / Control** | `13px / 18px` | `400~500` | 버튼, 탭 레이블, 배너 메시지, 모달 폼 |
| **Caption / StatusBar** | `11.5px / 16px` | `400~500` | 상태바, 경로, 타임스탬프, 단축키 힌트 |
| **Micro Badge** | `10px / 14px` | `700` | `HWP` / `HWPX` / `절전` / `v0.13.0` 배지 |

### 3.3 간격, 모서리, 엘리베이션, 모션
- **간격 격자 (4px Base)**: `4px` (`--sp-1`), `8px` (`--sp-2`), `12px` (`--sp-3`), `16px` (`--sp-4`), `24px` (`--sp-6`), `32px` (`--sp-8`)
- **Radius**: 버튼/입력 `6px`, 탭 상단 `6px 6px 0 0`, 배지/필 `9999px`, 카드 `10px`, 모달 `12px`
- **Shadow**: 모달 `0 20px 48px rgba(15, 23, 42, 0.20)`, 드롭존/카드 `0 1px 3px rgba(15, 23, 42, 0.06)`
- **Motion**:
  - 호버/포커스: `120ms ease`
  - 업데이트 배너 슬라이드 인/아웃: `200ms cubic-bezier(0.16, 1, 0.3, 1)`
  - 모달 진입: `160ms ease-out` (opacity + `scale(0.98) -> scale(1)`)
  - `prefers-reduced-motion: reduce` 시 모든 트랜지션 `0ms`로 비활성화

---

## 4. 앱 아이콘 및 문서 아이콘 가이드

### 4.1 앱 아이콘 (`assets/icons/icon.svg`)
- **구조**: 1024×1024 캔버스 내 48px 안전 여백(928×928, `rx="224"`) 블루→틸 스퀘어클 + 우측 상단이 접힌 흰색 문서 시트 + 기하학 한글 **`ㅎ`** 모티프 + 중앙 틸 포인트 도트(실시간 런타임 엔진 상징).
- **소형 크기(16px / 24px) 검증 기준**: 외곽선과 `ㅎ` 모티프의 획 두께를 44~50px(약 5%) 이상으로 확보하여 Windows 작업표시줄 및 Linux 패널의 16px 아이콘에서도 흐려지지 않도록 설계.

### 4.2 문서 확장자 아이콘 (`doc-hwp.svg`, `doc-hwpx.svg`)
- **구분 전략**: 공통 접힌 문서 시트 위에 고대비 포맷 필 배지를 하단에 배치.
  - **`.hwp`**: Ink Blue 그라데이션(`#0F4C81 → #1D6FA5`) + 흰색 `HWP` 텍스트
  - **`.hwpx`**: Live Teal 그라데이션(`#0D7490 → #14B8A6`) + 흰색 `HWPX` 텍스트
- **플랫폼 변환 출력물**:
  - Windows: `icon.ico` (16, 24, 32, 48, 64, 128, 256px), `doc-hwp.ico`, `doc-hwpx.ico`
  - Linux: `32x32.png`, `128x128.png`, `256x256.png`, `512x512.png`, `icon.svg`, MIME `application-x-hwp.svg`, `application-vnd.hancom.hwpx.svg`

---

## 5. 화면 및 컴포넌트 상세 스펙

### 5.1 전체 창 프레임 그리드

```css
.app-shell {
  display: grid;
  grid-template-rows: 34px auto 1fr 24px; /* TabBar | UpdateBanner(0 or 36px) | Viewport | StatusBar */
  height: 100vh;
  width: 100vw;
  overflow: hidden;
  background: var(--oh-bg-app);
}
```
> OS 네이티브 메뉴바(`파일 / 편집 / 보기 / 엔진 / 도움말`)는 Tauri v2 윈도우 프레임에 네이티브 렌더링되므로 WebView 내부에 중복 메뉴바를 그리지 않습니다.

---

### 5.2 슬림 탭 바 (`TabBar`, 높이 `34px`)
- **배경**: `--oh-bg-app`, 하단 보더 `1px solid var(--oh-border)`, 좌우 패딩 `6px`, 탭 간격 `2px`.
- **개별 탭 규격**:
  - 너비: `min-width: 120px`, `max-width: 220px`, `height: 30px`, 상단 마진 `4px` (`border-radius: 6px 6px 0 0`).
  - 내부 구성: `[포맷 점(6px) 또는 아이콘]` + `[파일명 ellipsis]` + `[Dirty 점(7px) OR 닫기 ×(18×18px)]`.
  - **상태별 스타일**:
    - **Active**: 배경 `--oh-bg-surface`, 텍스트 `--oh-text-primary` (`600`), 상단 2px 인디케이터(`--oh-brand`), 하단 보더 덮음(`margin-bottom: -1px`).
    - **Inactive**: 배경 `transparent`, 텍스트 `--oh-text-secondary` (`400`), 호버 시 `--oh-bg-hover`.
    - **Dirty (`isDirty === true`)**: 우측에 `--oh-dirty` 원형 점(`7px`)을 상시 표시; 탭 호버 시 닫기(`×`) 버튼으로 전환.
    - **Suspended (LRU 절전)**: 텍스트 불투명도 `0.62`, 파일명 앞 아이콘을 점선/절전 표시로 렌더링하고 툴팁에 `"메모리 절약 중 · 클릭 시 즉시 복원"` 표시.
- **새 문서 버튼 (`+`)**: `26×26px`, 원형/라운드 `6px`, 탭 목록 우측 고정.

---

### 5.3 조건부 업데이트 알림 배너 (`UpdateBanner`, 높이 `0px` ↔ `36px`)
- **표시 규칙**: `Idle` / `Checking` 상태에서는 DOM 높이 `0px` (완전 숨김). 업데이트 이벤트 발생 시에만 `36px` 슬림 바로 슬라이드 전개.
- **레이아웃**: 좌측 `[상태 아이콘 + 메시지 + (선택) 인라인 프로그레스바(120×5px)]`, 우측 `[액션 버튼 1~2개]`.
- **상태별 시각 규격**:

| 상태 | 배경 / 텍스트 / 하단 보더 | 주요 시각 요소 | 버튼 구성 |
| :--- | :--- | :--- | :--- |
| **`Downloading`** | Info (`#EFF6FF` / `#1D4ED8`) | 회전 아이콘 + 퍼센트 텍스트 + 120px 프로그레스 트랙 | 없음 |
| **`Verifying` / `Staging`** | Info (`#EFF6FF` / `#1D4ED8`) | 검증 방패 아이콘 + 인디터미네이트 프로그레스 | 없음 |
| **`CountdownApply`** | Info-Brand (`#ECFEFF` / `#0E7490`) | 5초 카운트다운 숫자 필(`5s`) + 안내 문구 | `[지금 적용]` (Primary) · `[나중에]` (Ghost) |
| **`WaitingDirty`** | Warning (`#FFFBEB` / `#B45309`) | 미저장 경고 아이콘 + `"미저장 문서를 저장하면 적용됩니다"` | `[모두 저장 후 적용]` (Amber) · `[다음 실행 시 적용]` (Ghost) |
| **`Applied`** | Success (`#ECFDF5` / `#047857`) | 체크 아이콘 + 완료 문구 (5초 후 자동 닫힘) | `[변경 내용]` (Link) · `[×]` |
| **`RolledBack`** | Danger (`#FEF2F2` / `#B91C1C`) | 롤백 경고 아이콘 + 복구된 버전 명시 | `[닫기]` |
| **`ShellUpgradeRequired`** | Warning (`#FFFBEB` / `#B45309`) | 업그레이드 안내 아이콘 | `[업데이트 확인·설치]` (Amber) · `[다운로드 페이지]` (Ghost) · `[닫기]` |

---

### 5.4 빈 상태 (`WelcomeView`)
열린 탭이 0개일 때 Viewport 전체에 표시됩니다.
- **중앙 컨테이너**: 최대 너비 `620px`, 세로 중앙 정렬, 내부 여백 `32px`.
- **히어로 영역**:
  - `64×64px` 앱 로고(`icon.svg`) + `Open HWP` 타이틀(`24px/700`) + `Engine: rhwp v0.13.0` 틸 필 배지.
  - 서브카피: `"로컬에서 빠르고 안전하게 HWP · HWPX 문서를 열람하고 편집하세요."`
- **주요 액션 바**:
  - Primary 버튼 (`--oh-brand`): `파일 열기` + `Ctrl+O` 키캡
  - Secondary 버튼 (`--oh-bg-surface`, 1px 보더): `새 문서 만들기` + `Ctrl+N` 키캡
- **드래그 앤 드롭 존**:
  - 높이 `88px`, `1.5px dashed var(--oh-border-strong)`, 라운드 `10px`.
  - Drag-Over 시 보더 `--oh-brand`, 배경 `--oh-info-bg`로 즉시 하이라이트.
- **최근 연 파일 목록**:
  - 최대 10건, 행 높이 `38px`, 좌측 `[HWP/HWPX 미니 뱃지 + 파일명 + 축약 경로]`, 우측 `[마지막 열람 시각]`.
  - 삭제되었거나 이동된 파일은 `opacity: 0.48`, 취소선 또는 `"파일 없음"` 라벨 표시.

---

### 5.5 하단 상태바 (`StatusBar`, 높이 `24px`)
- **배경**: `--oh-bg-surface-subtle`, 상단 보더 `1px solid var(--oh-border)`, 폰트 `11.5px`, 좌우 패딩 `10px`.
- **좌측 그룹**:
  - 파일 전체 경로(길면 중앙 축약) + 구분자 + 포맷 배지(`HWP` 블루 / `HWPX` 틸) + 저장 상태(`저장됨` 중립 / `• 수정됨` `--oh-dirty`).
- **우측 그룹**:
  - 멀티 탭 메모리 요약(탭 2개 이상 시 `활성 3/5 · 절전 1`)
  - **엔진 버전 버튼**: `[● Engine: rhwp v0.13.0]` — 정상 시 틸 도트, 업데이트 대기 시 앰버 도트, 클릭 시 설정 모달의 **엔진 상태 및 복구** 탭으로 즉시 이동.

---

### 5.6 모달 규격 (`SettingsModal`, `UnsavedModal`, `AboutModal`)
- **Backdrop**: `rgba(15, 23, 42, 0.45)`, `backdrop-filter: blur(2px)`.
- **SettingsModal (`680×480px`, `border-radius: 12px`)**:
  - 좌측 사이드바 (`180px`, `--oh-bg-surface-subtle`): `엔진 업데이트`, `엔진 상태 및 복구`, `글꼴 및 일반` 3개 메뉴.
  - 우측 콘텐츠 (`1fr`, 패딩 `24px`):
    - **엔진 업데이트**: 자동 업데이트 토글 스위치(`40×22px`), 확인 주기 드롭다운, 알림 방식 라디오, 업데이트 채널(`Stable`/`Beta`).
    - **엔진 상태 및 복구**: 2×2 정보 그리드(Shell 버전 / 활성 `rhwp` 버전 / 직전 정상 버전 / 마지막 확인 시각) + 액션 버튼 그룹(`[지금 업데이트 확인]`, `[앱 본체 업데이트 확인]`/`[앱 업데이트 설치]`, `[이전 버전으로 롤백]`, 위험 톤 `[내장 번들로 초기화]`).
    - **글꼴 및 일반**: `화면 테마`(시스템 설정 따름/라이트/다크), `이전 세션 탭 자동 복원` 토글, 번들된 오픈소스 한글 폰트 목록(`Noto Sans KR`, `NanumMyeongjo`, `NanumGothicCoding` + `OFL 1.1` 배지), `[최근 파일 목록 비우기]`.
- **UnsavedModal (`420px`)**:
  - 미저장 파일명(또는 복수 파일 리스트) 강조 + 하단 버튼 순서: 좌측 `[저장 안 함]` (Danger-Ghost), 우측 `[취소]` (Secondary) + `[저장]` (Primary).

---

## 6. 접근성 (A11y) 및 크로스플랫폼 체크리스트

- **키보드 탐색**: 모든 탭, 배너 버튼, 설정 폼 컨트롤에 `:focus-visible { outline: 2px solid var(--oh-brand); outline-offset: 2px; }` 적용. 모달 오픈 시 포커스 트랩 및 `Esc` 닫기 필수.
- **ARIA 속성**:
  - TabBar: `role="tablist"`, 각 탭 `role="tab"`, `aria-selected`, 닫기 버튼 `aria-label="[파일명] 탭 닫기"`.
  - UpdateBanner: `role="status"`, `aria-live="polite"` (롤백 오류는 `role="alert"`, `aria-live="assertive"`).
  - SettingsModal: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`.
- **DPI / OS 스케일링**: 모든 크기 단위는 `px`/`rem` 일관 사용, 아이콘은 SVG 벡터로 렌더링해 Windows 125%/150%/200% 및 Linux Wayland Fractional Scaling에서 흐림 방지.

---

## 7. 구현 에이전트용 CSS 디자인 토큰 (`src/styles/tokens.css`)

구현 에이전트는 아래 토큰을 `src/styles/tokens.css`에 그대로 배치하고 모든 컴포넌트 스타일에서 이 변수를 참조합니다.

```css
:root {
  color-scheme: light;
  /* Brand */
  --oh-brand: #0f4c81;
  --oh-brand-hover: #0b3b66;
  --oh-accent: #0d9488;
  --oh-accent-bright: #14b8a6;
  --oh-on-brand: #ffffff;
  --oh-on-accent: #ffffff;
  --oh-on-dirty: #ffffff;
  --oh-gradient: linear-gradient(135deg, #0f4c81 0%, #0d7490 55%, #14b8a6 100%);

  /* Surfaces & Borders (Light) */
  --oh-bg-app: #f1f5f9;
  --oh-bg-surface: #ffffff;
  --oh-bg-surface-subtle: #f8fafc;
  --oh-bg-hover: #e2e8f0;
  --oh-border: #e2e8f0;
  --oh-border-strong: #cbd5e1;

  /* Typography Colors */
  --oh-text-primary: #0f172a;
  --oh-text-secondary: #475569;
  --oh-text-muted: #64748b;

  /* Semantic Status */
  --oh-dirty: #d97706;
  --oh-dirty-btn: #b45309;
  --oh-chip-hwpx-bg: #0f766e;
  --oh-info-bg: #eff6ff;
  --oh-info-text: #1d4ed8;
  --oh-info-border: #bfdbfe;
  --oh-countdown-bg: #ecfeff;
  --oh-countdown-text: #0e7490;
  --oh-countdown-border: #a5f3fc;
  --oh-success-bg: #ecfdf5;
  --oh-success-text: #047857;
  --oh-success-border: #a7f3d0;
  --oh-warning-bg: #fffbeb;
  --oh-warning-text: #b45309;
  --oh-warning-border: #fde68a;
  --oh-danger-bg: #fef2f2;
  --oh-danger-text: #b91c1c;
  --oh-danger-border: #fecaca;

  /* Fonts */
  --oh-font-ui: 'Noto Sans KR', 'Segoe UI', 'Malgun Gothic', 'Ubuntu', 'Cantarell', system-ui, -apple-system, sans-serif;
  --oh-font-mono: 'NanumGothicCoding', 'JetBrains Mono', 'Cascadia Code', ui-monospace, monospace;

  /* Layout Dimensions */
  --oh-tabbar-height: 34px;
  --oh-banner-height: 36px;
  --oh-statusbar-height: 24px;

  /* Radii & Shadows */
  --oh-radius-sm: 4px;
  --oh-radius-md: 6px;
  --oh-radius-lg: 10px;
  --oh-radius-xl: 12px;
  --oh-shadow-modal: 0 20px 48px rgba(15, 23, 42, 0.22);
}

[data-theme='dark'] {
  color-scheme: dark;
  --oh-brand: #38bdf8;
  --oh-brand-hover: #0ea5e9;
  --oh-accent: #2dd4bf;
  --oh-on-brand: #0f172a;
  --oh-on-accent: #0f172a;
  --oh-on-dirty: #0f172a;

  --oh-bg-app: #0f172a;
  --oh-bg-surface: #1e293b;
  --oh-bg-surface-subtle: #162032;
  --oh-bg-hover: #334155;
  --oh-border: #334155;
  --oh-border-strong: #475569;

  --oh-text-primary: #f8fafc;
  --oh-text-secondary: #cbd5e1;
  --oh-text-muted: #94a3b8;

  --oh-dirty: #fbbf24;
  --oh-dirty-btn: #fbbf24;
  --oh-chip-hwpx-bg: #2dd4bf;
  --oh-info-bg: #172554;
  --oh-info-text: #93c5fd;
  --oh-info-border: #1e40af;
  --oh-countdown-bg: #083344;
  --oh-countdown-text: #67e8f9;
  --oh-countdown-border: #155e75;
  --oh-success-bg: #064e3b;
  --oh-success-text: #6ee7b7;
  --oh-success-border: #065f46;
  --oh-warning-bg: #451a03;
  --oh-warning-text: #fcd34d;
  --oh-warning-border: #92400e;
  --oh-danger-bg: #450a0a;
  --oh-danger-text: #fca5a5;
  --oh-danger-border: #991b1b;

  --oh-shadow-modal: 0 24px 56px rgba(0, 0, 0, 0.55);
}
```
