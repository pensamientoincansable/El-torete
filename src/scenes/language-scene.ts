import type { I18n } from '../core/i18n';
import type { Locale } from '../core/types';

const languages: Array<{ locale: Locale; flag: string; labelKey: string }> = [
  { locale: 'es', flag: '🇪🇸', labelKey: 'language.spanish' },
  { locale: 'fr', flag: '🇫🇷', labelKey: 'language.french' },
  { locale: 'en', flag: '🇬🇧', labelKey: 'language.english' },
  { locale: 'pt', flag: '🇵🇹', labelKey: 'language.portuguese' },
];

export function mountLanguageScene(
  root: HTMLElement,
  i18n: I18n,
  onChoose: (locale: Locale) => void,
): void {
  let selected: Locale | null = null;
  root.innerHTML = `
    <section class="landing landing--language">
      <div class="city-backdrop" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="landing__noise" aria-hidden="true"></div>
      <div class="language-card">
        <div class="brand-mark"><span>BB</span><small>1985</small></div>
        <p class="eyebrow" data-language-subtitle>${i18n.t('language.subtitle')}</p>
        <h1 data-language-title>${i18n.t('language.title')}</h1>
        <p class="language-card__prompt" data-language-prompt>${i18n.t('language.prompt')}</p>
        <div class="language-grid">
          ${languages
            .map(
              ({ locale, flag, labelKey }) => `
                <button class="language-option" type="button" data-locale="${locale}" aria-pressed="false">
                  <span class="language-option__flag" aria-hidden="true">${flag}</span>
                  <span>${i18n.t(labelKey)}</span>
                  <span class="language-option__check" aria-hidden="true">✓</span>
                </button>`,
            )
            .join('')}
        </div>
        <button class="button button--primary language-continue" type="button" data-continue disabled>
          ${i18n.t('language.continue')} <span aria-hidden="true">↗</span>
        </button>
      </div>
    </section>`;

  const continueButton = root.querySelector<HTMLButtonElement>('[data-continue]');
  root.querySelectorAll<HTMLButtonElement>('[data-locale]').forEach((button) => {
    button.addEventListener('click', () => {
      const locale = button.dataset.locale as Locale;
      selected = locale;
      i18n.setLocale(locale);
      root.querySelectorAll('[data-locale]').forEach((option) => {
        option.classList.toggle('is-selected', option === button);
        option.setAttribute('aria-pressed', String(option === button));
      });
      const title = root.querySelector<HTMLElement>('[data-language-title]');
      const subtitle = root.querySelector<HTMLElement>('[data-language-subtitle]');
      const prompt = root.querySelector<HTMLElement>('[data-language-prompt]');
      if (title) title.textContent = i18n.t('language.title');
      if (subtitle) subtitle.textContent = i18n.t('language.subtitle');
      if (prompt) prompt.textContent = i18n.t('language.prompt');
      if (continueButton) {
        continueButton.disabled = false;
        continueButton.innerHTML = `${i18n.t('language.continue')} <span aria-hidden="true">↗</span>`;
      }
    });
  });

  continueButton?.addEventListener('click', () => {
    if (selected) onChoose(selected);
  });
}
