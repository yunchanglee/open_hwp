import logoUrl from '../assets/logo.svg';
import type { BootstrapInfo } from '../types/ipc';
import { attachModalFocusTrap } from '../utils/modalFocus';

export class InfoModal {
  private backdropEl: HTMLElement;
  private detachTrap: (() => void) | null = null;
  private previousFocusEl: HTMLElement | null = null;

  constructor() {
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'modal-backdrop hidden';
    this.backdropEl.dataset.testid = 'info-modal-backdrop';
    document.body.appendChild(this.backdropEl);

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl) this.close();
    });
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !this.backdropEl.classList.contains('hidden')) {
        ev.preventDefault();
        this.close();
      }
    });
  }

  openAbout(info: BootstrapInfo): void {
    this.previousFocusEl = document.activeElement as HTMLElement | null;
    this.backdropEl.innerHTML = `
      <div class="modal-card about-modal" role="dialog" aria-modal="true" aria-labelledby="info-modal-title">
        <div class="about-hero">
          <img src="${logoUrl}" alt="Open HWP" width="56" height="56" />
          <div>
            <h3 id="info-modal-title" style="font-size:18px;font-weight:700;">Open HWP</h3>
            <p style="font-size:12.5px;color:var(--oh-text-secondary);margin-top:2px;">
              로컬 WASM 기반 크로스플랫폼 HWP · HWPX 뷰어 &amp; 에디터
            </p>
          </div>
        </div>
        <div class="info-grid">
          <div class="info-box">
            <div class="info-box-k">Desktop Shell</div>
            <div class="info-box-v">v${info.shellVersion} (Tauri v2)</div>
          </div>
          <div class="info-box">
            <div class="info-box-k">활성 rhwp 엔진</div>
            <div class="info-box-v">v${info.bundleVersion} (${info.bundleSource})</div>
          </div>
        </div>
        <p style="font-size:13px;color:var(--oh-text-muted);line-height:1.55;">
          모든 문서는 외부 서버로 전송되지 않고 로컬 PC 내부에서만 처리됩니다.
        </p>
        <p data-testid="about-copyright" style="font-size:13px;font-weight:500;color:var(--oh-text-secondary);">
          Copyright. 2026 (주)키텍 Co., Ltd.
        </p>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary" data-testid="info-close-btn">닫기</button>
        </div>
      </div>
    `;
    this.showAndBind();
  }

  openLicenses(): void {
    this.previousFocusEl = document.activeElement as HTMLElement | null;
    this.backdropEl.innerHTML = `
      <div class="modal-card about-modal" style="width:560px;" role="dialog" aria-modal="true" aria-labelledby="info-modal-title">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 id="info-modal-title" style="font-size:16px;font-weight:600;">오픈소스 라이선스</h3>
          <button type="button" class="modal-close-x" data-testid="info-close-btn" aria-label="닫기">✕</button>
        </div>
        <pre class="license-pre">1. Open HWP Desktop Shell
   Copyright. 2026 (주)키텍 Co., Ltd.
   License: MIT License

2. edwardkim/rhwp (@rhwp/editor · rhwp-studio)
   Copyright (c) Edward Kim
   License: MIT License
   Repository: https://github.com/edwardkim/rhwp

3. Tauri v2 Framework
   License: Apache-2.0 OR MIT

4. Bundled Korean Fallback Fonts (SIL Open Font License 1.1)
   - Noto Sans KR (Google / Adobe, OFL 1.1)
   - NanumMyeongjo (NAVER Corporation, OFL 1.1)
   - NanumGothicCoding (NAVER Corporation, OFL 1.1)</pre>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary" data-testid="info-ok-btn">확인</button>
        </div>
      </div>
    `;
    this.showAndBind();
  }

  openReleaseNotes(version: string, releaseNotes?: string): void {
    this.previousFocusEl = document.activeElement as HTMLElement | null;
    const notesText = releaseNotes?.trim() || '변경 내역이 제공되지 않았습니다.';
    this.backdropEl.innerHTML = `
      <div class="modal-card about-modal" style="width:520px;" role="dialog" aria-modal="true" aria-labelledby="info-modal-title">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 id="info-modal-title" style="font-size:16px;font-weight:600;">rhwp v${version} 업데이트 변경 내용</h3>
          <button type="button" class="modal-close-x" data-testid="info-close-btn" aria-label="닫기">✕</button>
        </div>
        <pre class="license-pre">${notesText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary" data-testid="info-ok-btn">확인</button>
        </div>
      </div>
    `;
    this.showAndBind();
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

  private showAndBind(): void {
    this.backdropEl.classList.remove('hidden');
    const dialog = this.backdropEl.querySelector('[role="dialog"]') as HTMLElement;
    this.detachTrap?.();
    this.detachTrap = attachModalFocusTrap(dialog);

    const closeBtn = this.backdropEl.querySelector('[data-testid="info-close-btn"]') as HTMLElement | null;
    const okBtn = this.backdropEl.querySelector('[data-testid="info-ok-btn"]') as HTMLElement | null;
    closeBtn?.addEventListener('click', () => this.close());
    okBtn?.addEventListener('click', () => this.close());
    (okBtn || closeBtn)?.focus();
  }
}
