import type { I18n } from '../core/i18n';
import { characterSlotRange, normalizeCharacter, SLOTS_PER_CHARACTER } from '../core/save';
import {
  DEFAULT_CHARACTER,
  PLAYABLE_CHARACTERS,
  type GameSave,
  type Locale,
  type PlayableCharacter,
} from '../core/types';

export interface SlotsSceneCallbacks {
  onBack: () => void;
  onChooseSlot: (slot: number, save: GameSave | null, character: PlayableCharacter) => void;
  onSaveSlot: (slot: number) => void;
  onQuickLoad: () => void;
  onQuickSave: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
}

export function mountSlotsScene(
  root: HTMLElement,
  i18n: I18n,
  saves: Array<GameSave | null>,
  quickSave: GameSave | null,
  activeSave: GameSave | null,
  callbacks: SlotsSceneCallbacks,
  initialTab?: PlayableCharacter,
): void {
  const locale: Locale = i18n.getLocale();
  const activeCharacter: PlayableCharacter | null = activeSave
    ? normalizeCharacter(activeSave.character)
    : null;
  let selectedTab: PlayableCharacter =
    initialTab ??
    activeCharacter ??
    (quickSave ? normalizeCharacter(quickSave.character) : DEFAULT_CHARACTER);

  const formatPlaytime = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  };

  const formatDate = (timestamp: number): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(timestamp);

  const countFilled = (character: PlayableCharacter): number => {
    const { start, end } = characterSlotRange(character);
    let total = 0;
    for (let slot = start; slot <= end; slot += 1) {
      if (saves[slot - 1]) total += 1;
    }
    return total;
  };

  const render = (): void => {
    const { start } = characterSlotRange(selectedTab);
    const filled = countFilled(selectedTab);
    const canSaveHere = activeCharacter !== null && activeCharacter === selectedTab;
    const quickChar = quickSave ? normalizeCharacter(quickSave.character) : null;

    root.innerHTML = `
      <section class="slots-screen">
        <div class="slots-header">
          <button class="icon-button" type="button" aria-label="${i18n.t('slots.back')}" data-slots-back>←</button>
          <div><p class="eyebrow">BB / ${i18n.t('ui.archiveStamp')}</p><h1>${i18n.t('slots.title')}</h1></div>
          <span class="slots-counter">${filled} <small>/ ${SLOTS_PER_CHARACTER}</small></span>
        </div>
        <div class="slots-tabs" role="tablist" aria-label="${i18n.t('character.chooseTitle')}">
          ${PLAYABLE_CHARACTERS.map((character) => {
            const isSelected = character === selectedTab;
            return `
              <button
                class="slots-tab ${isSelected ? 'is-active' : ''}"
                type="button"
                role="tab"
                aria-selected="${isSelected ? 'true' : 'false'}"
                data-slots-tab="${character}"
              >
                <span>${i18n.t('character.' + character)}</span>
                <small>${countFilled(character)}/${SLOTS_PER_CHARACTER}</small>
              </button>`;
          }).join('')}
        </div>
        ${
          activeCharacter && !canSaveHere
            ? `<p class="slots-hint">${i18n.t('slots.otherCharacterHint', { name: i18n.t('character.' + activeCharacter), total: SLOTS_PER_CHARACTER })}</p>`
            : ''
        }
        <div class="slots-grid" role="tabpanel">
          ${Array.from({ length: SLOTS_PER_CHARACTER }, (_, index) => {
            const localNumber = index + 1;
            const globalSlot = start + index;
            const save = saves[globalSlot - 1] ?? null;
            const isActive = activeSave?.slot === globalSlot;
            const date = save?.updatedAt ? formatDate(save.updatedAt) : '';
            const saveCharacter = save ? normalizeCharacter(save.character) : null;
            return `
              <article class="save-slot ${save ? 'save-slot--filled' : 'save-slot--empty'} ${isActive ? 'is-active' : ''}">
                <div class="save-slot__header">
                  <span class="save-slot__index">${String(localNumber).padStart(2, '0')}</span>
                  <span class="save-slot__status"><i></i>${save ? i18n.t('slots.lastSaved', { date }) : i18n.t('slots.empty')}</span>
                </div>
                <div class="save-slot__body">
                  <div class="save-slot__meta">
                    <span class="save-slot__chapter">${save ? i18n.t('slots.chapter', { number: save.chapter }) : i18n.t('slots.empty')}</span>
                    ${saveCharacter ? `<span class="character-badge character-badge--${saveCharacter}">${i18n.t('character.' + saveCharacter)}</span>` : ''}
                  </div>
                  <h2>${save ? i18n.t('mission.' + Math.min(save.chapter, 5) + '.title') : i18n.t('slots.slot', { number: localNumber })}</h2>
                  ${save ? `<p>${i18n.t('slots.money', { amount: save.money.toLocaleString(locale) })} <span>·</span> ${i18n.t('slots.playtime', { time: formatPlaytime(save.playTimeSeconds) })}</p>` : `<p>${i18n.t('menu.startHelp')}</p>`}
                </div>
                <div class="save-slot__actions">
                  <button class="button ${save ? 'button--primary' : 'button--ghost'}" type="button" data-slot="${globalSlot}">${save ? i18n.t('slots.load') : i18n.t('slots.start')}</button>
                  ${canSaveHere ? `<button class="button button--ghost button--compact" type="button" data-save-slot="${globalSlot}">${i18n.t('slots.save')}</button>` : ''}
                </div>
                ${isActive ? `<span class="slot-active-tag">${i18n.t('slots.active')}</span>` : ''}
              </article>`;
          }).join('')}
        </div>
        <div class="slots-bottom">
          <article class="quick-save-card">
            <div>
              <span class="eyebrow">BB / QUICK</span>
              <h2>${i18n.t('slots.quick')}</h2>
              <p>${quickSave && quickChar ? `${i18n.t('character.' + quickChar)} · ${i18n.t('slots.chapter', { number: quickSave.chapter })}` : i18n.t('slots.empty')}</p>
            </div>
            <div class="quick-save-card__actions">
              ${quickSave ? `<button class="button button--ghost" type="button" data-quick-load>${i18n.t('slots.load')}</button>` : ''}
              ${activeSave ? `<button class="button button--primary" type="button" data-quick-save>${i18n.t('slots.save')}</button>` : ''}
            </div>
          </article>
          <div class="slots-tools">
            <button class="button button--ghost" type="button" data-export ${activeSave || quickSave ? '' : 'disabled'}>${i18n.t('slots.export')}</button>
            <button class="button button--ghost" type="button" data-import>${i18n.t('slots.import')}</button>
            <input class="visually-hidden" type="file" accept="application/json,.json" data-import-file>
          </div>
        </div>
        <footer class="slots-footer">
          <span>${i18n.t('slots.select')}</span>
          <button class="button button--primary" type="button" data-slots-back>${activeSave ? i18n.t('slots.backGame') : i18n.t('slots.back')} <span aria-hidden="true">↗</span></button>
        </footer>
      </section>`;

    root.querySelectorAll<HTMLButtonElement>('[data-slots-back]').forEach((button) => {
      button.addEventListener('click', callbacks.onBack);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-slots-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        const next = button.dataset.slotsTab;
        if (next === 'madrileno' || next === 'madrilena') {
          selectedTab = next;
          render();
        }
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((button) => {
      button.addEventListener('click', () => {
        const slot = Number(button.dataset.slot);
        callbacks.onChooseSlot(slot, saves[slot - 1] ?? null, selectedTab);
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-save-slot]').forEach((button) => {
      button.addEventListener('click', () => callbacks.onSaveSlot(Number(button.dataset.saveSlot)));
    });
    root.querySelector('[data-quick-load]')?.addEventListener('click', callbacks.onQuickLoad);
    root.querySelector('[data-quick-save]')?.addEventListener('click', callbacks.onQuickSave);
    root.querySelector('[data-export]')?.addEventListener('click', callbacks.onExport);
    const fileInput = root.querySelector<HTMLInputElement>('[data-import-file]');
    root.querySelector('[data-import]')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) callbacks.onImport(file);
    });
  };

  render();
}
