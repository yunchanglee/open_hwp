export type UpdateBannerViewState =
  | { kind: 'hidden' }
  | { kind: 'downloading'; version: string; progress: number }
  | { kind: 'verifying'; version: string }
  | { kind: 'countdown'; version: string; secondsLeft: number }
  | { kind: 'waiting-dirty'; version: string }
  | { kind: 'applied'; version: string; releaseNotes?: string }
  | { kind: 'rolled-back'; failedVersion: string; restoredVersion: string }
  | { kind: 'shell-upgrade'; version: string; releasePageUrl: string }
  | { kind: 'shell-updating'; version: string; progress?: number; statusText: string }
  | { kind: 'shell-ready'; version: string }
  | { kind: 'failed'; message: string };

export interface UpdateBannerCallbacks {
  onApplyNow(): void;
  onDismissLater(): void;
  onSaveAllAndApply(): void;
  onShowReleaseNotes(version: string, releaseNotes?: string): void;
  onInstallShellUpdate?(): void | Promise<void>;
  onRestartApp?(): void | Promise<void>;
  onOpenDownloadPage(url: string): void;
  onCloseBanner(): void;
}

export class UpdateBanner {
  private slotEl: HTMLElement;
  private bannerEl: HTMLElement;
  private leftEl: HTMLElement;
  private actionsEl: HTMLElement;
  private callbacks: UpdateBannerCallbacks;
  private currentState: UpdateBannerViewState = { kind: 'hidden' };

  constructor(slotContainer: HTMLElement, callbacks: UpdateBannerCallbacks) {
    this.slotEl = slotContainer;
    this.callbacks = callbacks;
    this.slotEl.className = 'update-banner-slot';
    this.slotEl.innerHTML = `
      <div class="update-banner" role="status" aria-live="polite" data-testid="update-banner">
        <div class="banner-left" data-testid="update-banner-left"></div>
        <div class="banner-actions" data-testid="update-banner-actions"></div>
      </div>
    `;
    this.bannerEl = this.slotEl.querySelector('[data-testid="update-banner"]') as HTMLElement;
    this.leftEl = this.slotEl.querySelector('[data-testid="update-banner-left"]') as HTMLElement;
    this.actionsEl = this.slotEl.querySelector('[data-testid="update-banner-actions"]') as HTMLElement;
  }

  render(state: UpdateBannerViewState): void {
    this.currentState = state;
    if (state.kind === 'hidden') {
      this.slotEl.classList.remove('visible');
      this.bannerEl.setAttribute('aria-hidden', 'true');
      this.bannerEl.className = 'update-banner';
      this.leftEl.innerHTML = '';
      this.actionsEl.innerHTML = '';
      return;
    }

    this.slotEl.classList.add('visible');
    this.bannerEl.removeAttribute('aria-hidden');
    const isAlert = state.kind === 'rolled-back' || state.kind === 'failed';
    this.bannerEl.setAttribute('role', isAlert ? 'alert' : 'status');
    this.bannerEl.setAttribute('aria-live', isAlert ? 'assertive' : 'polite');

    switch (state.kind) {
      case 'downloading': {
        const pct = Math.max(0, Math.min(100, Math.round(state.progress)));
        this.bannerEl.className = 'update-banner banner-info';
        this.leftEl.innerHTML = `
          <span>🔄 <strong>rhwp v${escapeHtml(state.version)}</strong> 업데이트를 자동으로 다운로드하고 있습니다... (${pct}%)</span>
          <div class="banner-progress"><div class="banner-progress-fill" style="width:${pct}%"></div></div>
        `;
        this.actionsEl.innerHTML = '';
        break;
      }
      case 'verifying':
        this.bannerEl.className = 'update-banner banner-info';
        this.leftEl.innerHTML = `
          <span>🛡️ <strong>rhwp v${escapeHtml(state.version)}</strong> 무결성 검증 및 설치 준비 중...</span>
          <div class="banner-progress banner-progress-indeterminate"><div class="banner-progress-fill"></div></div>
        `;
        this.actionsEl.innerHTML = '';
        break;
      case 'countdown':
        this.bannerEl.className = 'update-banner banner-countdown';
        this.leftEl.innerHTML = `
          <span class="countdown-pill" data-testid="banner-countdown-pill">${state.secondsLeft}s</span>
          <span><strong>rhwp v${escapeHtml(state.version)}</strong> 업데이트 준비 완료 — ${state.secondsLeft}초 후 자동으로 적용되며 열린 탭이 복원됩니다.</span>
        `;
        this.actionsEl.innerHTML = `
          <button type="button" class="b-btn b-btn-primary" data-testid="banner-apply-now">지금 적용</button>
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-later">나중에</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-apply-now"]')
          ?.addEventListener('click', () => this.callbacks.onApplyNow());
        this.actionsEl
          .querySelector('[data-testid="banner-later"]')
          ?.addEventListener('click', () => this.callbacks.onDismissLater());
        break;
      case 'waiting-dirty':
        this.bannerEl.className = 'update-banner banner-warning';
        this.leftEl.innerHTML = `
          <span>📦 <strong>rhwp v${escapeHtml(state.version)}</strong> 업데이트 준비 완료 — 미저장 문서를 저장하면 적용됩니다.</span>
        `;
        this.actionsEl.innerHTML = `
          <button type="button" class="b-btn b-btn-amber" data-testid="banner-save-apply">모두 저장 후 적용</button>
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-next-launch">다음 실행 시 적용</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-save-apply"]')
          ?.addEventListener('click', () => this.callbacks.onSaveAllAndApply());
        this.actionsEl
          .querySelector('[data-testid="banner-next-launch"]')
          ?.addEventListener('click', () => this.callbacks.onDismissLater());
        break;
      case 'applied':
        this.bannerEl.className = 'update-banner banner-success';
        this.leftEl.innerHTML = `
          <span>✅ <strong>rhwp v${escapeHtml(state.version)}</strong> 업데이트가 적용되었습니다.</span>
        `;
        this.actionsEl.innerHTML = `
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-release-notes">변경 내용</button>
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-close">닫기</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-release-notes"]')
          ?.addEventListener('click', () =>
            this.callbacks.onShowReleaseNotes(state.version, state.releaseNotes)
          );
        this.actionsEl
          .querySelector('[data-testid="banner-close"]')
          ?.addEventListener('click', () => this.callbacks.onCloseBanner());
        break;
      case 'rolled-back':
        this.bannerEl.className = 'update-banner banner-danger';
        this.leftEl.innerHTML = `
          <span>⚠️ 새 엔진(v${escapeHtml(state.failedVersion)}) 로딩에 실패하여 이전 정상 버전(<strong>v${escapeHtml(state.restoredVersion)}</strong>)으로 자동 복구되었습니다.</span>
        `;
        this.actionsEl.innerHTML = `
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-close">닫기</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-close"]')
          ?.addEventListener('click', () => this.callbacks.onCloseBanner());
        break;
      case 'shell-upgrade':
        this.bannerEl.className = 'update-banner banner-warning';
        this.leftEl.innerHTML = `
          <span>⬆️ <strong>rhwp v${escapeHtml(state.version)}</strong> 적용을 위해 Open HWP 앱 본체 업데이트가 필요합니다.</span>
        `;
        this.actionsEl.innerHTML = `
          ${this.callbacks.onInstallShellUpdate ? '<button type="button" class="b-btn b-btn-amber" data-testid="banner-install-shell">업데이트 확인·설치</button>' : ''}
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-download-page">다운로드 페이지</button>
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-close">닫기</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-install-shell"]')
          ?.addEventListener('click', (ev) => {
            const btn = ev.currentTarget as HTMLButtonElement;
            btn.disabled = true;
            Promise.resolve(this.callbacks.onInstallShellUpdate?.()).finally(() => {
              if (btn.isConnected) btn.disabled = false;
            });
          });
        this.actionsEl
          .querySelector('[data-testid="banner-download-page"]')
          ?.addEventListener('click', () => this.callbacks.onOpenDownloadPage(state.releasePageUrl));
        this.actionsEl
          .querySelector('[data-testid="banner-close"]')
          ?.addEventListener('click', () => this.callbacks.onCloseBanner());
        break;
      case 'shell-updating': {
        this.bannerEl.className = 'update-banner banner-info';
        const hasPct = typeof state.progress === 'number';
        const pct = hasPct ? Math.max(0, Math.min(100, Math.round(state.progress!))) : 0;
        this.leftEl.innerHTML = `
          <span>⬇️ <strong>Open HWP${state.version ? ` v${escapeHtml(state.version)}` : ''}</strong> ${escapeHtml(state.statusText)}${hasPct ? ` (${pct}%)` : ''}</span>
          <div class="banner-progress ${hasPct ? '' : 'banner-progress-indeterminate'}"><div class="banner-progress-fill"${hasPct ? ` style="width:${pct}%"` : ''}></div></div>
        `;
        this.actionsEl.innerHTML = '';
        break;
      }
      case 'shell-ready':
        this.bannerEl.className = 'update-banner banner-success';
        this.leftEl.innerHTML = `
          <span>✅ <strong>Open HWP v${escapeHtml(state.version)}</strong> 설치가 완료되었습니다. 앱을 재시작해 적용하세요.</span>
        `;
        this.actionsEl.innerHTML = `
          ${this.callbacks.onRestartApp ? '<button type="button" class="b-btn b-btn-primary" data-testid="banner-restart-app">지금 재시작</button>' : ''}
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-close">닫기</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-restart-app"]')
          ?.addEventListener('click', () => void this.callbacks.onRestartApp?.());
        this.actionsEl
          .querySelector('[data-testid="banner-close"]')
          ?.addEventListener('click', () => this.callbacks.onCloseBanner());
        break;
      case 'failed':
        this.bannerEl.className = 'update-banner banner-danger';
        this.leftEl.innerHTML = `<span>⚠️ 업데이트 실패: ${escapeHtml(state.message)}</span>`;
        this.actionsEl.innerHTML = `
          <button type="button" class="b-btn b-btn-ghost" data-testid="banner-close">닫기</button>
        `;
        this.actionsEl
          .querySelector('[data-testid="banner-close"]')
          ?.addEventListener('click', () => this.callbacks.onCloseBanner());
        break;
    }
  }

  getState(): UpdateBannerViewState {
    return this.currentState;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
