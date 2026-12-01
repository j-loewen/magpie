import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

/**
 * UI translations. English (locales/en.json) is the reference; to add a language, copy it to
 * locales/<code>.json, translate the values and list it in RESOURCES and LANGUAGE_NAMES.
 * Texts missing in a language are shown in English.
 */
export const RESOURCES = { en: { translation: en } } as const;
/** Each language's name in that language, as offered in Settings. */
export const LANGUAGE_NAMES: Record<keyof typeof RESOURCES, string> = { en: 'English' };

const supported = Object.keys(RESOURCES);

/** "auto" (or a language we don't have) → the first of the browser's languages we have, else English. */
export function resolveLanguage(pref: string | undefined): string {
  if (pref && supported.includes(pref)) return pref;
  for (const wanted of navigator.languages) {
    // "pt-BR" → a "pt-BR" translation, else "pt".
    const match = [wanted, wanted.split('-')[0]!].find((l) => supported.includes(l));
    if (match) return match;
  }
  return 'en';
}

void i18n.use(initReactI18next).init({
  resources: RESOURCES,
  lng: resolveLanguage('auto'),
  fallbackLng: 'en',
  // React escapes texts itself.
  interpolation: { escapeValue: false },
});

export default i18n;
