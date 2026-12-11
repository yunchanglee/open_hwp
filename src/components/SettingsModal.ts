import type { AppSettings, BootstrapInfo, ShellUpdateInfo } from '../types/ipc';
import { attachModalFocusTrap } from '../utils/modalFocus';

export type SettingsTabKey = 'update' | 'status' | 'fonts';

export interface SettingsModalCallbacks {
  onSaveSettings(settings: AppSettings): Promise<void>;
  onCheckUpdate(): Promise<string | void>;
  onCheckShellUpdate?(): Promise<ShellUpdateInfo>;
  onInstallShellUpdate?(): Promise<string | void>;
  onRollback(): Promise<string | void>;
  onResetBuiltin(): Promise<string | void>;
  onClearRecent(): Promise<void>;
}

export class SettingsModal {
  private backdropEl: HTMLElement;
  private callbacks: SettingsModalCallbacks;
  private activeTab: SettingsTabKey = 'update';
  private settings!: AppSettings;
  private info!: BootstrapInfo;
  private statusActionMsg = '';
  private availableShellVersion: string | null = null;
  private shellBusy = false;
  private detachTrap: (() => void) | null = null;
  private previousFocusEl: HTMLElement | null = null;

  constructor(callbacks: SettingsModalCallbacks) {
    this.callbacks = callbacks;
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'modal-backdrop hidden';
    this.backdropEl.dataset.testid = 'settings-modal-backdrop';
    document.body.appendChild(this.backdropEl);

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl) this.close();
    });

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && this.isOpen()) {
        const unsavedOpen = document.querySelector(
          '[data-testid="unsaved-modal-backdrop"]:not(.hidden)'
        );
        if (unsavedOpen) return;
        ev.preventDefault();
        this.close();
      }
    });
  }

  isOpen(): boolean {
    return !this.backdropEl.classList.contains('hidden');
  }

  open(info: BootstrapInfo, settings: AppSettings, initialTab: SettingsTabKey = 'update'): void {
    this.previousFocusEl = document.activeElement as HTMLElement | null;
    this.info = info;
    this.settings = {
      ...settings,
      themeMode: settings.themeMode || 'system',
      restoreSession: settings.restoreSession ?? true,
    };
    this.activeTab = initialTab;
    this.statusActionMsg = '';
    this.availableShellVersion = null;
    this.render(true);
    this.backdropEl.classList.remove('hidden');
    const firstBtn = this.backdropEl.querySelector('.snav-btn.active') as HTMLElement | null;
    firstBtn?.focus();
  }

  updateBootstrapInfo(info: BootstrapInfo): void {
    this.info = info;
    if (this.isOpen()) this.render(false);
  }

  close(): void {
    this.detachTrap?.();
    this.detachTrap = null;
    this.backdropEl.classList.add('hidden');
    if (this.previousFocusEl && this.previousFocusEl.isConnected) {
      this.previousFocusEl.focus();
    }
    this.previousFocusEl = null;
  }

  private render(preserveNavFocus = false): void {
    this.backdropEl.innerHTML = `
      <div class="modal-card settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
        <nav class="settings-nav" aria-label="설정 카테고리">
          <div class="settings-nav-header">
            <span id="settings-modal-title" class="settings-nav-title">설정</span>
          </div>
          <button type="button" class="snav-btn ${this.activeTab === 'update' ? 'active' : ''}" data-stab="update">엔진 업데이트</button>
          <button type="button" class="snav-btn ${this.activeTab === 'status' ? 'active' : ''}" data-stab="status">엔진 상태 및 복구</button>
          <button type="button" class="snav-btn ${this.activeTab === 'fonts' ? 'active' : ''}" data-stab="fonts">글꼴 및 일반</button>
        </nav>
        <div class="settings-body">
          <div class="settings-header-row">
            <h3>${this.tabTitle()}</h3>
            <button type="button" class="modal-close-x" data-testid="settings-close-btn" aria-label="설정 닫기">✕</button>
          </div>
          <div class="settings-panel-content">${this.renderTabBody()}</div>
        </div>
      </div>
    `;

    this.backdropEl.querySelectorAll('.snav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.stab as SettingsTabKey;
        this.activeTab = tab;
        this.statusActionMsg = '';
        this.render(true);
      });
    });

    this.backdropEl
      .querySelector('[data-testid="settings-close-btn"]')
      ?.addEventListener('click', () => this.close());

    this.bindTabHandlers();

    const dialog = this.backdropEl.querySelector('[role="dialog"]') as HTMLElement;
    this.detachTrap?.();
    this.detachTrap = attachModalFocusTrap(dialog);

    if (preserveNavFocus) {
      const activeNavBtn = this.backdropEl.querySelector('.snav-btn.active') as HTMLElement | null;
      activeNavBtn?.focus();
    }
  }

  private tabTitle(): string {
    switch (this.activeTab) {
      case 'update':
        return '런타임 번들 자동 업데이트';
      case 'status':
        return '엔진 상태 및 복구';
      case 'fonts':
        return '번들 한글 폰트 및 일반';
    }
  }

  private renderTabBody(): string {
    if (this.activeTab === 'update') {
      return `
        <div class="setting-row">
          <div>
            <div class="setting-label">rhwp 엔진 자동 업데이트</div>
            <div class="setting-desc">새 번들 감지 시 알림을 표시하고 백그라운드에서 자동 적용합니다.</div>
          </div>
          <button type="button" role="switch" class="toggle-switch" data-testid="setting-auto-update" aria-checked="${this.settings.autoUpdate}" aria-label="자동 업데이트 활성화"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">백그라운드 확인 주기</div>
            <div class="setting-desc">앱 시작 시 비동기 확인 외 추가 주기</div>
          </div>
          <select class="ctrl-select" data-testid="setting-interval">
            <option value="6" ${this.settings.checkIntervalHours === 6 ? 'selected' : ''}>6시간마다 (권장)</option>
            <option value="12" ${this.settings.checkIntervalHours === 12 ? 'selected' : ''}>12시간마다</option>
            <option value="24" ${this.settings.checkIntervalHours === 24 ? 'selected' : ''}>24시간마다</option>
            <option value="0" ${this.settings.checkIntervalHours === 0 ? 'selected' : ''}>앱 시작 시에만</option>
          </select>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">업데이트 알림 방식</div>
            <div class="setting-desc">앱 상단 배너 외 OS 네이티브 알림 발송 여부</div>
          </div>
          <div class="radio-group" role="radiogroup" aria-label="업데이트 알림 방식" data-testid="setting-notify-mode">
            <label class="radio-opt">
              <input type="radio" name="oh-notify-mode" value="banner_and_os" ${this.settings.notifyMode === 'banner_and_os' ? 'checked' : ''} />
              <span>배너 + OS 알림</span>
            </label>
            <label class="radio-opt">
              <input type="radio" name="oh-notify-mode" value="banner_only" ${this.settings.notifyMode === 'banner_only' ? 'checked' : ''} />
              <span>배너만</span>
            </label>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">업데이트 채널</div>
            <div class="setting-desc">GitHub Releases 번들 배포 트랙</div>
          </div>
          <select class="ctrl-select" data-testid="setting-channel">
            <option value="stable" ${this.settings.channel === 'stable' ? 'selected' : ''}>Stable (안정판)</option>
            <option value="beta" ${this.settings.channel === 'beta' ? 'selected' : ''}>Beta (미리보기)</option>
          </select>
        </div>
      `;
    }

    if (this.activeTab === 'status') {
      const prevVer = this.info.previousVersion ? `v${escapeHtml(this.info.previousVersion)}` : '없음';
      const lastChecked = this.info.lastCheckedAt ? escapeHtml(this.info.lastCheckedAt) : '아직 확인 안 됨';
      const canRollback = Boolean(this.info.previousVersion);
      return `
        <div class="info-grid">
          <div class="info-box">
            <div class="info-box-k">Desktop Shell 버전</div>
            <div class="info-box-v">v${this.info.shellVersion} (Tauri v2)</div>
          </div>
          <div class="info-box">
            <div class="info-box-k">활성 rhwp 번들</div>
            <div class="info-box-v">v${this.info.bundleVersion} (${this.info.bundleSource})</div>
          </div>
          <div class="info-box">
            <div class="info-box-k">직전 정상 버전 (롤백용)</div>
            <div class="info-box-v">${prevVer}</div>
          </div>
          <div class="info-box">
            <div class="info-box-k">마지막 업데이트 확인</div>
            <div class="info-box-v">${lastChecked}</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" data-testid="btn-check-update">지금 업데이트 확인</button>
          <button type="button" class="btn btn-secondary" data-testid="btn-check-shell-update" ${this.shellBusy ? 'disabled' : ''}>앱 본체 업데이트 확인</button>
          ${this.availableShellVersion ? `<button type="button" class="btn btn-primary" data-testid="btn-install-shell-update" ${this.shellBusy ? 'disabled' : ''}>앱 업데이트 설치 (v${escapeHtml(this.availableShellVersion)})</button>` : ''}
          <button type="button" class="btn btn-secondary" data-testid="btn-rollback" ${canRollback ? '' : 'disabled'}>이전 버전으로 롤백</button>
          <button type="button" class="btn btn-danger-outline" data-testid="btn-reset-builtin">내장 번들로 초기화</button>
        </div>
        ${this.statusActionMsg ? `<p data-testid="settings-status-msg" style="margin-top:10px;font-size:12.5px;color:var(--oh-text-secondary);">${escapeHtml(this.statusActionMsg)}</p>` : ''}
      `;
    }

    const themeMode = this.settings.themeMode || 'system';
    const restoreSession = this.settings.restoreSession ?? true;
    return `
      <div class="setting-row">
        <div>
          <div class="setting-label">화면 테마</div>
          <div class="setting-desc">OS 다크 모드 설정과 동기화하거나 수동으로 선택합니다.</div>
        </div>
        <select class="ctrl-select" data-testid="setting-theme-mode">
          <option value="system" ${themeMode === 'system' ? 'selected' : ''}>시스템 설정 따름</option>
          <option value="light" ${themeMode === 'light' ? 'selected' : ''}>라이트 모드</option>
          <option value="dark" ${themeMode === 'dark' ? 'selected' : ''}>다크 모드</option>
        </select>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">이전 세션 탭 자동 복원</div>
          <div class="setting-desc">앱을 다시 시작할 때 마지막으로 열려 있던 저장된 문서 탭을 복원합니다.</div>
        </div>
        <button type="button" role="switch" class="toggle-switch" data-testid="setting-restore-session" aria-checked="${restoreSession}" aria-label="이전 세션 탭 자동 복원"></button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Noto Sans KR (Regular / Bold · WOFF2)</div>
          <div class="setting-desc">맑은 고딕 · 함초롬돋움 · 돋움 · 굴림 폴백 · SIL OFL 1.1</div>
        </div>
        <span class="engine-pill">내장됨</span>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">NanumMyeongjo (Regular / Bold · WOFF2)</div>
          <div class="setting-desc">바탕 · 함초롬바탕 · 궁서 폴백 · SIL OFL 1.1</div>
        </div>
        <span class="engine-pill">내장됨</span>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">NanumGothicCoding (Regular · WOFF2)</div>
          <div class="setting-desc">고정폭(돋움체·굴림체·바탕체) 폴백 · SIL OFL 1.1</div>
        </div>
        <span class="engine-pill">내장됨</span>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">최근 연 파일 목록</div>
          <div class="setting-desc">Welcome View 및 파일 메뉴의 기록을 모두 지웁니다.</div>
        </div>
        <button type="button" class="btn btn-secondary" data-testid="btn-clear-recent">기록 비우기</button>
      </div>
    `;
  }

  private async saveSettingsSafely(): Promise<void> {
    try {
      await this.callbacks.onSaveSettings(this.settings);
    } catch (err) {
      this.statusActionMsg = `설정 저장 실패: ${err instanceof Error ? err.message : String(err)}`;
      this.render(false);
    }
  }

  private bindTabHandlers(): void {
    if (this.activeTab === 'update') {
      const toggle = this.backdropEl.querySelector('[data-testid="setting-auto-update"]') as HTMLButtonElement | null;
      const intervalSel = this.backdropEl.querySelector('[data-testid="setting-interval"]') as HTMLSelectElement | null;
      const notifyRadios = this.backdropEl.querySelectorAll<HTMLInputElement>('input[name="oh-notify-mode"]');
      const channelSel = this.backdropEl.querySelector('[data-testid="setting-channel"]') as HTMLSelectElement | null;

      toggle?.addEventListener('click', async () => {
        this.settings.autoUpdate = !this.settings.autoUpdate;
        toggle.setAttribute('aria-checked', String(this.settings.autoUpdate));
        await this.saveSettingsSafely();
      });
      intervalSel?.addEventListener('change', async () => {
        this.settings.checkIntervalHours = Number(intervalSel.value);
        await this.saveSettingsSafely();
      });
      notifyRadios.forEach((radio) => {
        radio.addEventListener('change', async () => {
          if (!radio.checked) return;
          this.settings.notifyMode = radio.value;
          await this.saveSettingsSafely();
        });
      });
      channelSel?.addEventListener('change', async () => {
        this.settings.channel = channelSel.value;
        await this.saveSettingsSafely();
      });
    } else if (this.activeTab === 'status') {
      this.backdropEl.querySelector('[data-testid="btn-check-update"]')?.addEventListener('click', async () => {
        this.statusActionMsg = '업데이트를 확인하는 중...';
        this.render(false);
        const msg = await this.callbacks.onCheckUpdate();
        this.statusActionMsg = typeof msg === 'string' ? msg : '';
        this.render(false);
      });
      this.backdropEl.querySelector('[data-testid="btn-check-shell-update"]')?.addEventListener('click', async () => {
        if (!this.callbacks.onCheckShellUpdate || this.shellBusy) return;
        this.shellBusy = true;
        this.statusActionMsg = '앱 본체 업데이트를 확인하는 중...';
        this.render(false);
        try {
          const res = await this.callbacks.onCheckShellUpdate();
          this.availableShellVersion = res.available && res.version ? res.version : null;
          this.statusActionMsg = res.message;
        } catch (err) {
          this.availableShellVersion = null;
          this.statusActionMsg = err instanceof Error ? err.message : String(err);
        } finally {
          this.shellBusy = false;
        }
        this.render(false);
      });
      this.backdropEl.querySelector('[data-testid="btn-install-shell-update"]')?.addEventListener('click', async () => {
        if (!this.callbacks.onInstallShellUpdate || this.shellBusy) return;
        this.shellBusy = true;
        this.statusActionMsg = '앱 본체 업데이트를 다운로드 및 설치하는 중...';
        this.render(false);
        try {
          const msg = await this.callbacks.onInstallShellUpdate();
          if (typeof msg === 'string' && msg.includes('완료')) {
            this.availableShellVersion = null;
          }
          this.statusActionMsg = typeof msg === 'string' ? msg : '';
        } finally {
          this.shellBusy = false;
        }
        this.render(false);
      });
      this.backdropEl.querySelector('[data-testid="btn-rollback"]')?.addEventListener('click', async () => {
        const msg = await this.callbacks.onRollback();
        this.statusActionMsg = typeof msg === 'string' ? msg : '';
        this.render(false);
      });
      this.backdropEl.querySelector('[data-testid="btn-reset-builtin"]')?.addEventListener('click', async () => {
        const msg = await this.callbacks.onResetBuiltin();
        this.statusActionMsg = typeof msg === 'string' ? msg : '';
        this.render(false);
      });
    } else if (this.activeTab === 'fonts') {
      const themeSel = this.backdropEl.querySelector('[data-testid="setting-theme-mode"]') as HTMLSelectElement | null;
      const restoreToggle = this.backdropEl.querySelector('[data-testid="setting-restore-session"]') as HTMLButtonElement | null;

      themeSel?.addEventListener('change', async () => {
        this.settings.themeMode = themeSel.value;
        await this.saveSettingsSafely();
      });
      restoreToggle?.addEventListener('click', async () => {
        this.settings.restoreSession = !(this.settings.restoreSession ?? true);
        restoreToggle.setAttribute('aria-checked', String(this.settings.restoreSession));
        await this.saveSettingsSafely();
      });
      this.backdropEl.querySelector('[data-testid="btn-clear-recent"]')?.addEventListener('click', async () => {
        await this.callbacks.onClearRecent();
      });
    }
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
