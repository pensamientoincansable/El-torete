import type { I18n } from '../core/i18n';
import { SLOTS_PER_CHARACTER } from '../core/save';
import { PLAYABLE_CHARACTERS, type GameSave, type PlayableCharacter } from '../core/types';
import { bindClick } from '../ui/menus';
import portraitMadrilenoUrl from '../assets/personajes/optimized/portrait-madrileno.jpg?url';
import portraitMadrilenaUrl from '../assets/personajes/optimized/portrait-madrilena.jpg?url';

export interface MenuSceneCallbacks {
  onStart: () => void;
  onNewGame: (character: PlayableCharacter) => void;
  onSlots: () => void;
  onSettings: () => void;
  onCredits: () => void;
}

const PORTRAITS: Record<PlayableCharacter, string> = {
  madrileno: portraitMadrilenoUrl,
  madrilena: portraitMadrilenaUrl,
};

export function mountMenuScene(
  root: HTMLElement,
  i18n: I18n,
  hasSave: boolean,
  callbacks: MenuSceneCallbacks,
  slotCounts: Record<PlayableCharacter, number> = { madrileno: 0, madrilena: 0 },
): void {
  let selectedCharacter: PlayableCharacter = 'madrileno';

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
      <div class="credits-layer character-layer" data-character-layer hidden>
        <div class="dialog-card dialog-card--character" role="dialog" aria-modal="true" aria-labelledby="character-title">
          <div class="character-picker__header">
            <div>
              <span class="eyebrow">BB / 1985</span>
              <h2 id="character-title">${i18n.t('character.chooseTitle')}</h2>
            </div>
            <button class="icon-button" type="button" aria-label="${i18n.t('character.cancel')}" data-character-close>×</button>
          </div>
          <p class="character-picker__subtitle">${i18n.t('character.chooseSubtitle')}</p>
          <div class="character-grid" role="radiogroup" aria-label="${i18n.t('character.chooseTitle')}">
            ${PLAYABLE_CHARACTERS.map((id) => {
              const count = slotCounts[id] ?? 0;
              const isSelected = id === selectedCharacter;
              return `
                <button
                  class="character-card ${isSelected ? 'is-selected' : ''}"
                  type="button"
                  role="radio"
                  aria-checked="${isSelected ? 'true' : 'false'}"
                  data-pick-character="${id}"
                >
                  <span class="character-card__portrait">
                    <img src="${PORTRAITS[id]}" alt="${i18n.t('character.' + id)}" width="320" height="400" />
                    <span class="character-card__slots">${i18n.t('character.slotsCount', { used: count, total: SLOTS_PER_CHARACTER })}</span>
                  </span>
                  <span class="character-card__info">
                    <span class="character-card__name">${i18n.t('character.' + id)}</span>
                    <span class="character-card__desc">${i18n.t('character.' + id + '.desc')}</span>
                  </span>
                </button>`;
            }).join('')}
          </div>
          <p class="character-picker__note">${i18n.t('character.singleNote')}</p>
          <div class="character-picker__actions">
            <button class="button button--ghost" type="button" data-character-close>${i18n.t('character.cancel')}</button>
            <button class="button button--primary" type="button" data-character-confirm>
              <span data-character-confirm-label>${i18n.t('character.playAs', { name: i18n.t('character.madrileno') })}</span>
              <span class="button__arrow" aria-hidden="true">↗</span>
            </button>
          </div>
        </div>
      </div>
    </section>`;

  const characterLayer = root.querySelector<HTMLElement>('[data-character-layer]');
  const confirmLabel = root.querySelector<HTMLElement>('[data-character-confirm-label]');
  const cards = root.querySelectorAll<HTMLButtonElement>('[data-pick-character]');

  const updateSelection = (character: PlayableCharacter): void => {
    selectedCharacter = character;
    cards.forEach((card) => {
      const active = card.dataset.pickCharacter === character;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    if (confirmLabel) {
      confirmLabel.textContent = i18n.t('character.playAs', {
        name: i18n.t(`character.${character}`),
      });
    }
  };

  const onPickerKey = (event: KeyboardEvent): void => {
    if (!characterLayer || characterLayer.hidden || !root.isConnected) {
      window.removeEventListener('keydown', onPickerKey);
      return;
    }
    if (event.key === 'Escape') {
      closePicker();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      updateSelection(selectedCharacter === 'madrileno' ? 'madrilena' : 'madrileno');
    }
  };

  const closePicker = (): void => {
    if (characterLayer) characterLayer.hidden = true;
    window.removeEventListener('keydown', onPickerKey);
  };

  const openPicker = (): void => {
    if (!characterLayer) return;
    characterLayer.hidden = false;
    window.addEventListener('keydown', onPickerKey);
    root.querySelector<HTMLButtonElement>('[data-pick-character].is-selected')?.focus();
  };

  bindClick(root, '[data-menu-start]', () => {
    if (hasSave) callbacks.onStart();
    else openPicker();
  });
  root.querySelector('[data-menu-new]')?.addEventListener('click', openPicker);
  root.querySelector('[data-menu-slots]')?.addEventListener('click', callbacks.onSlots);
  root.querySelector('[data-menu-settings]')?.addEventListener('click', callbacks.onSettings);

  cards.forEach((card) => {
    card.addEventListener('click', () => {
      const pick = card.dataset.pickCharacter;
      if (pick === 'madrileno' || pick === 'madrilena') updateSelection(pick);
    });
    card.addEventListener('dblclick', () => {
      const pick = card.dataset.pickCharacter;
      if (pick === 'madrileno' || pick === 'madrilena') {
        selectedCharacter = pick;
        closePicker();
        callbacks.onNewGame(selectedCharacter);
      }
    });
  });

  root.querySelectorAll('[data-character-close]').forEach((button) => {
    button.addEventListener('click', closePicker);
  });
  characterLayer?.addEventListener('click', (event) => {
    if (event.target === characterLayer) closePicker();
  });
  root.querySelector('[data-character-confirm]')?.addEventListener('click', () => {
    closePicker();
    callbacks.onNewGame(selectedCharacter);
  });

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
