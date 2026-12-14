import { getNoteType, noteToFile } from '@notes/note-types';
import { displayTitle, getClientNoteType } from '@notes/note-types/client';
import { downloadFile, saveBlob } from '../api';
import i18n from '../i18n';
import { hasNative, postToApp } from './shell';

/** File-system-safe name (mirrors the server's export naming). */
export function safeFileName(name: string, fallback = i18n.t('common.untitled')) {
  const cleaned = name
    .replace(/[\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 100)
    .trim();
  return cleaned || fallback;
}

/**
 * Save one note as a readable file (Markdown, text, code…), in the browser. Pass the editor's current
 * content. File notes save their file instead.
 */
export async function downloadNote(note: { type: string; title: string; content: unknown; meta?: unknown }) {
  const name = safeFileName(displayTitle(note));
  const url = getClientNoteType(note.type)?.downloadUrl?.(note.content);
  if (url) return downloadFile(url, name);
  const file = noteToFile(getNoteType(note.type), note.content, note.title);
  if (hasNative) return postToApp({ type: 'saveText', name: `${name}.${file.ext}`, text: file.text });
  const type = file.ext === 'json' ? 'application/json' : 'text/plain';
  saveBlob(new Blob([file.text], { type: `${type};charset=utf-8` }), `${name}.${file.ext}`);
}
