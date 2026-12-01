import i18next from 'i18next';
import type { ErrorParams } from '@notes/shared';

/*
 * Language helpers shared by the note types and the web app. The web app sets up i18next (texts in
 * apps/web/src/locales); React components use react-i18next's useTranslation.
 */

/**
 * Locale for dates and numbers: the UI language, in the regional form the browser asks for if any
 * ("en" with a Canadian browser → "en-CA"). Undefined (the system's locale) before i18next is set up.
 */
export function formatLocale(): string | undefined {
  const language: string | undefined = i18next.language;
  if (!language) return undefined;
  const wanted = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
  return wanted.find((l) => l === language || l.startsWith(`${language}-`)) ?? language;
}

/**
 * The text of a server error in the user's language (`errors.<code>`), or `fallback` (the server's
 * English message) when there is none.
 */
export function translateError(info: { code: string; params?: ErrorParams } | undefined, fallback = ''): string {
  if (!info) return fallback;
  const { reasonCode, ...params } = info.params ?? {};
  const values =
    typeof reasonCode === 'string'
      ? // The reason is an error of its own.
        { ...params, reason: translateError({ code: reasonCode, params }, String(params.reason ?? '')) }
      : params;
  // `replace` keeps the values apart from i18next's own options; `count` picks the plural form.
  const options = { replace: values, ...(typeof params.count === 'number' && { count: params.count }) };
  const key = `errors.${info.code}`;
  return i18next.exists(key, options) ? i18next.t(key, options) : fallback;
}
