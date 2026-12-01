import type { I18n } from '../core/i18n';
import type { GameSave, Locale } from '../core/types';

export interface SlotsSceneCallbacks {
  onBack: () => void;
  onChooseSlot: (slot: number, save: GameSave | null) => void;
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
): void {
  const locale: Locale = i18n.getLocale();
  const formatPlaytime = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  };

  root.innerHTML = `
    <section class="slots-screen">
      <div class="slots-header">
        <button class="icon-button" type="button" aria-label="${i18n.t('slots.back')}" data-slots-back>←</button>
        <div><p class="eyebrow">BB / ${i18n.t('ui.archiveStamp')}</p><h1>${i18n.t('slots.title')}</h1></div>
        <span class="slots-counter">03 <small>/ 03</small></span>
      </div>
      <div class="slots-grid">
        ${saves
          .map((save, index) => {
            const number = index + 1;
            const isActive = activeSave?.slot === number;
            const date = save?.updatedAt
              ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
                  save.updatedAt,
                )
              : '';
            return `
              <article class="save-slot ${save ? 'save-slot--filled' : 'save-slot--empty'} ${isActive ? 'is-active' : ''}">
                <div class="save-slot__header"><span class="save-slot__index">${String(number).padStart(2, '0')}</span><span class="save-slot__status"><i></i>${save ? i18n.t('slots.lastSaved', { date }) : i18n.t('slots.empty')}</span></div>
                <div class="save-slot__body">
                  <span class="save-slot__chapter">${save ? i18n.t('slots.chapter', { number: save.chapter }) : i18n.t('slots.empty')}</span>
                  <h2>${save ? i18n.t('mission.' + Math.min(save.chapter, 5) + '.title') : i18n.t('slots.slot', { number })}</h2>
                  ${save ? `<p>${i18n.t('slots.money', { amount: save.money.toLocaleString(locale) })} <span>·</span> ${i18n.t('slots.playtime', { time: formatPlaytime(save.playTimeSeconds) })}</p>` : `<p>${i18n.t('menu.startHelp')}</p>`}
                </div>
                <div class="save-slot__actions">
                  <button class="button ${save ? 'button--primary' : 'button--ghost'}" type="button" data-slot="${number}">${save ? i18n.t('slots.load') : i18n.t('slots.start')}</button>
                  ${activeSave ? `<button class="button button--ghost button--compact" type="button" data-save-slot="${number}">${i18n.t('slots.save')}</button>` : ''}
                </div>
                ${isActive ? `<span class="slot-active-tag">${i18n.t('slots.active')}</span>` : ''}
              </article>`;
          })
          .join('')}
      </div>
      <div class="slots-bottom">
        <article class="quick-save-card">
          <div><span class="eyebrow">BB / QUICK</span><h2>${i18n.t('slots.quick')}</h2><p>${quickSave ? i18n.t('slots.chapter', { number: quickSave.chapter }) : i18n.t('slots.empty')}</p></div>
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
      <footer class="slots-footer"><span>${i18n.t('slots.select')}</span><button class="button button--primary" type="button" data-slots-back>${i18n.t('slots.back')} <span aria-hidden="true">↗</span></button></footer>
    </section>`;

  root.querySelectorAll<HTMLButtonElement>('[data-slots-back]').forEach((button) => {
    button.addEventListener('click', callbacks.onBack);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((button) => {
    button.addEventListener('click', () => {
      const slot = Number(button.dataset.slot);
      callbacks.onChooseSlot(slot, saves[slot - 1] ?? null);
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
}
