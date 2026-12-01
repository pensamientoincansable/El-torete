import type { I18n } from '../core/i18n';
import type { GameSave } from '../core/types';
import { bindClick } from '../ui/menus';

export interface MenuSceneCallbacks {
  onStart: () => void;
  onNewGame: () => void;
  onSlots: () => void;
  onSettings: () => void;
  onCredits: () => void;
}

export function mountMenuScene(
  root: HTMLElement,
  i18n: I18n,
  hasSave: boolean,
  callbacks: MenuSceneCallbacks,
): void {
  root.innerHTML = `
    <section class="landing landing--menu">
      <div class="city-backdrop" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="landing__noise" aria-hidden="true"></div>
      <header class="menu-topbar">
        <div class="brand-mark brand-mark--small"><span>BB</span><small>1985</small></div>
        <div class="menu-topbar__right">
          <span class="signal-tag"><i></i>${i18n.t('menu.subtitle')}</span>
          <span class="menu-year">${i18n.t('menu.year')}</span>
        </div>
      </header>
      <main class="menu-layout">
        <section class="menu-hero">
          <p class="eyebrow menu-hero__eyebrow">${i18n.t('menu.kicker')}</p>
          <h1 class="menu-title">${i18n.t('menu.title')}<span class="menu-title__stamp">${i18n.t('menu.year')}</span></h1>
          <p class="menu-tagline">${i18n.t('menu.tagline')}</p>
          <p class="menu-description">${i18n.t('menu.startHelp')}</p>
          <div class="menu-actions">
            <button class="button button--primary menu-primary" type="button" data-menu-start>
              ${hasSave ? i18n.t('menu.continue') : i18n.t('menu.start')}
              <span class="button__arrow" aria-hidden="true">↗</span>
            </button>
            <button class="button button--ghost" type="button" data-menu-new>${i18n.t('menu.newGame')}</button>
          </div>
          <p class="menu-controls-hint"><span class="key-chip">W</span><span class="key-chip">A</span><span class="key-chip">S</span><span class="key-chip">D</span> ${i18n.t('menu.controlsHint')}</p>
        </section>
        <aside class="menu-sidecard">
          <div class="menu-sidecard__top"><span class="menu-sidecard__number">01—05</span><span class="status-dot"></span></div>
          <div class="sidecard-art" aria-hidden="true"><div class="sidecard-art__moon"></div><div class="sidecar"></div><div class="sidecard-art__road"></div></div>
          <p class="eyebrow">${i18n.t('game.location')}</p>
          <h2>${i18n.t('mission.1.title')}</h2>
          <p>${i18n.t('menu.continueHelp')}</p>
          <div class="sidecard-stats"><span><b>05</b><small>${i18n.t('game.chapter').replace('{number}', '01')}</small></span><span><b>∞</b><small>${i18n.t('menu.subtitle')}</small></span></div>
        </aside>
      </main>
      <footer class="menu-footer">
        <span>${i18n.t('menu.footer')}</span>
        <nav class="menu-footer__nav" aria-label="${i18n.t('menu.settings')}">
          <button type="button" data-menu-slots>${i18n.t('menu.slots')}</button>
          <button type="button" data-menu-settings>${i18n.t('menu.settings')}</button>
          <button type="button" data-menu-credits>${i18n.t('credits.title')}</button>
        </nav>
      </footer>
      <div class="credits-layer" data-credits-layer hidden>
        <div class="dialog-card dialog-card--credits" role="dialog" aria-modal="true" aria-labelledby="credits-title">
          <span class="eyebrow">BB / 1985</span><h2 id="credits-title">${i18n.t('credits.title')}</h2>
          <p>${i18n.t('credits.body')}</p><button class="button button--primary" type="button" data-credits-close>${i18n.t('credits.close')}</button>
        </div>
      </div>
    </section>`;

  bindClick(root, '[data-menu-start]', callbacks.onStart);
  root.querySelector('[data-menu-new]')?.addEventListener('click', callbacks.onNewGame);
  root.querySelector('[data-menu-slots]')?.addEventListener('click', callbacks.onSlots);
  root.querySelector('[data-menu-settings]')?.addEventListener('click', callbacks.onSettings);
  const credits = root.querySelector<HTMLElement>('[data-credits-layer]');
  root.querySelector('[data-menu-credits]')?.addEventListener('click', () => {
    if (credits) credits.hidden = false;
  });
  root.querySelector('[data-credits-close]')?.addEventListener('click', () => {
    if (credits) credits.hidden = true;
  });
}

export function slotChapterLabel(i18n: I18n, save: GameSave | null): string {
  return save ? i18n.t('slots.chapter', { number: save.chapter }) : i18n.t('slots.empty');
}
