import i18next from 'i18next';
import en from '../../web/src/locales/en.json';

// The web app's texts, for note type code that shows text (e.g. link facts).
await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
