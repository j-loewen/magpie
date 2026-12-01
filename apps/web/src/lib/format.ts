import { formatLocale } from '@notes/note-types/client';
import i18n from '../i18n';

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** Kept, as long lists format many times; made again when the language changes. */
let relative: { locale: string | undefined; format: Intl.RelativeTimeFormat } | undefined;

/** "3 minutes ago", "yesterday", … */
export function relativeTime(iso: string): string {
  const locale = formatLocale();
  if (!relative || relative.locale !== locale) relative = { locale, format: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }) };
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format.format(Math.round(seconds / size), unit);
  }
  return i18n.t('common.justNow');
}

/** Date and time. */
export const fullDate = (iso: string) => new Date(iso).toLocaleString(formatLocale());

/** Date without the time. */
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(formatLocale());

/** "340 KB", "12.5 MB" (`digits` after the decimal point, for MB). */
export function fileSize(bytes: number, digits = 1): string {
  const mb = bytes >= 1024 * 1024;
  const value = mb ? bytes / 1024 / 1024 : bytes && Math.max(1, bytes / 1024);
  const fraction = mb ? digits : 0;
  const n = new Intl.NumberFormat(formatLocale(), { minimumFractionDigits: fraction, maximumFractionDigits: fraction }).format(value);
  return mb ? i18n.t('common.megabytes', { n }) : i18n.t('common.kilobytes', { n });
}

export const noteTitle = (title: string) => title.trim() || i18n.t('common.untitled');
