import es from '../data/translations/es.json';
import fr from '../data/translations/fr.json';
import en from '../data/translations/en.json';
import pt from '../data/translations/pt.json';
import type { Locale } from './types';

const dictionaries: Record<Locale, Record<string, string>> = {
  es,
  fr,
  en,
  pt,
};

export class I18n {
  private locale: Locale;

  constructor(locale: Locale = 'es') {
    this.locale = locale;
  }

  setLocale(locale: Locale): void {
    this.locale = locale;
    document.documentElement.lang = locale;
  }

  getLocale(): Locale {
    return this.locale;
  }

  t(key: string, values: Record<string, string | number> = {}): string {
    const template = dictionaries[this.locale][key] ?? dictionaries.es[key] ?? key;
    return template.replace(/\{([^}]+)\}/g, (_match, name: string) =>
      String(values[name] ?? `{${name}}`),
    );
  }
}
