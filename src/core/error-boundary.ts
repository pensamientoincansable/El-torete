import type { I18n } from './i18n';
import { logger } from './logger';

export class ErrorBoundary {
  private readonly root: HTMLElement;
  private readonly i18n: I18n;
  private shown = false;

  private readonly onError = (event: ErrorEvent): void => {
    logger.error('Uncaught application error.', event.error ?? event.message);
    this.show();
  };

  private readonly onRejection = (event: PromiseRejectionEvent): void => {
    logger.error('Unhandled promise rejection.', event.reason);
    this.show();
  };

  constructor(root: HTMLElement, i18n: I18n) {
    this.root = root;
    this.i18n = i18n;
    window.addEventListener('error', this.onError);
    window.addEventListener('unhandledrejection', this.onRejection);
  }

  private show(): void {
    if (this.shown) return;
    this.shown = true;
    this.root.innerHTML = `
      <section class="fatal-error" role="alertdialog" aria-modal="true">
        <div class="fatal-error__card">
          <span class="eyebrow">BB / 1985</span>
          <h1>${this.i18n.t('errors.title')}</h1>
          <p>${this.i18n.t('errors.body')}</p>
          <button class="button button--primary" data-reload>${this.i18n.t('errors.reload')}</button>
        </div>
      </section>`;
    this.root.querySelector('[data-reload]')?.addEventListener('click', () => location.reload());
  }
}
