import { and, eq, inArray, ne } from 'drizzle-orm';
import { fileUrl, type FileNoteMetaDto } from '@notes/shared';
import type { FileContent } from '@notes/note-types';
import type { Db } from '../db';
import { files, type FileRow } from '../db/schema';
import { NOTE_FILE, type FileStore } from '../files/store';
import { badRequest, HttpError } from '../lib/errors';
import type { NoteTypeHooks } from '../note-hooks';
import { getNoteFor } from './access';

/*
 * File notes hold one uploaded file (POST /api/files). A file uploaded for a new note is stored
 * unattached until the note is created; saving attaches it and removes the file it replaced.
 */

const fileMissing = () => badRequest('The file is no longer available. Choose it again.', 'file_missing');

/** The stored file a note's content may refer to, as the file store knows it. */
const asContentFile = (row: FileRow) => ({ id: row.id, name: row.name ?? 'file', mime: row.mime, size: row.size });

export function fileNoteHooks(db: Db, store: FileStore): NoteTypeHooks {
  return {
    prepareContent({ viewer, noteId }, raw) {
      const content = raw as FileContent;
      if (!content.file) return content;
      const row = store.get(content.file.id);
      if (!row || row.kind !== NOTE_FILE) throw fileMissing();
      let usable: FileRow | undefined;
      if (row.noteId === noteId) usable = row;
      // Uploaded for this new note (or a replacement) by the person saving it.
      else if (row.noteId === null && row.ownerId === viewer.id) usable = row;
      else if (row.noteId) {
        // Another note's file, e.g. "keep mine as a copy" after a conflict: the new note gets its own copy.
        try {
          getNoteFor(db, viewer, row.noteId, 'read');
        } catch (err) {
          if (err instanceof HttpError) throw fileMissing();
          throw err;
        }
        usable = store.copy(row, viewer.id);
      }
      if (!usable) throw fileMissing();
      // Name, type and size are what the server stored, whatever the client sent.
      return { ...content, file: asContentFile(usable) };
    },

    afterSave(note) {
      const fileId = (note.content as FileContent | null)?.file?.id;
      if (!fileId) return;
      const row = store.get(fileId);
      if (row && row.noteId === null) store.attach(row, note.id, note.ownerId);
      // The file this one replaced.
      const replaced = db
        .select({ id: files.id })
        .from(files)
        .where(and(eq(files.noteId, note.id), eq(files.kind, NOTE_FILE), ne(files.id, fileId)))
        .all();
      store.delete(replaced.map((r) => r.id));
    },

    loadMeta(noteIds) {
      const out = new Map<string, unknown>();
      // Chunks stay below SQLite's parameter limit.
      for (let i = 0; i < noteIds.length; i += 500) {
        const rows = db
          .select()
          .from(files)
          .where(and(inArray(files.noteId, noteIds.slice(i, i + 500)), eq(files.kind, NOTE_FILE)))
          .all();
        for (const row of rows) {
          const meta: FileNoteMetaDto = { ...asContentFile(row), url: fileUrl(row.id) };
          out.set(row.noteId!, meta);
        }
      }
      return out;
    },
  };
}
