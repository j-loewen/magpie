import i18next from 'i18next';
import {
  IconFile,
  IconFileText,
  IconFileTypePdf,
  IconFileZip,
  IconMovie,
  IconMusic,
  IconPhoto,
  IconTable,
  type Icon,
} from '@tabler/icons-react';
import { formatLocale } from '../i18n';

/** "820 KB", "4.2 MB" (like the web app's fileSize). */
export function formatBytes(bytes: number): string {
  const mb = bytes >= 1024 * 1024;
  const value = mb ? bytes / 1024 / 1024 : bytes && Math.max(1, bytes / 1024);
  const digits = mb ? 1 : 0;
  const n = new Intl.NumberFormat(formatLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  return mb ? i18next.t('common.megabytes', { n }) : i18next.t('common.kilobytes', { n });
}

/** An icon for a kind of file. */
export function fileIcon(mime: string): Icon {
  if (mime.startsWith('image/')) return IconPhoto;
  if (mime.startsWith('audio/')) return IconMusic;
  if (mime.startsWith('video/')) return IconMovie;
  if (mime === 'application/pdf') return IconFileTypePdf;
  if (mime.startsWith('text/') || mime.includes('wordprocessing') || mime.includes('opendocument.text') || mime === 'application/msword') {
    return IconFileText;
  }
  if (mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv') return IconTable;
  if (/zip|x-7z|gzip|x-tar|compressed/.test(mime)) return IconFileZip;
  return IconFile;
}
