import type { z } from 'zod';
import { issueError, type ErrorCode, type ErrorInfo } from '@notes/shared';

/**
 * Everything the server and client both need to know about a note type. No React here, so the
 * server can import it. The type's name and description are translated: `noteTypes.<id>` in the
 * web app's locale files.
 *
 * Adding a type: create `src/<type>/index.ts` (this definition) and `src/<type>/client.tsx`
 * (editor), then register both in `src/index.ts` and `src/client.ts`.
 */
export interface NoteTypeDef<C = unknown> {
  /** Stable id stored in the database. Never rename it. */
  id: string;
  /** Bump when the content shape changes, and add a migration from the previous version. */
  version: number;
  schema: z.ZodType<C>;
  createDefault(): C;
  /** `migrations[n]` upgrades content from version n to n + 1. */
  migrations?: Record<number, (content: unknown) => unknown>;
  /** Plain text indexed for full-text search and used for previews. */
  toSearchText(content: C): string;
  /** Readable file for downloads and exports (default: the content as JSON). */
  toFile?(content: C, title: string): ExportedFile;
  /** What "Copy" in a note's menu copies (default: the text of `toFile`). */
  toClipboard?(content: C): string;
  /** File extensions (lowercase, without the dot) this type can import. */
  importExtensions?: string[];
  /** Build content from an imported file. Throw NoteContentError if the file is unusable. */
  fromFile?(text: string, ext: string): C;
  /**
   * What the content still needs before the note can be saved, e.g. a web address (default:
   * nothing). Every note also needs a name; see `missingForSave`.
   */
  missing?(content: C): Missing | undefined;
  /** Content for a new note made from something shared from another app (Android share sheet). */
  fromShared?(shared: SharedContent): C;
}

/** What another app shared: a web address and/or text. */
export interface SharedContent {
  url?: string;
  text?: string;
}

/** What a note can lack to be saved: a name, a web address or a file. The web app's texts are `note.missing.<…>`. */
export type Missing = 'name' | 'url' | 'file';

/** The server's error messages (with the codes `missing_name`, `missing_url` and `missing_file`). */
export const MISSING_TEXT: Record<Missing, string> = { name: 'Enter a name', url: 'Enter a web address', file: 'Choose a file' };

/**
 * What a note needs before it can be saved, or undefined if it can be. New notes are only created, and edits
 * only saved, once this passes; the server checks the same.
 */
export function missingForSave<C>(def: NoteTypeDef<C>, title: string, content: C): Missing | undefined {
  if (!title.trim()) return 'name';
  return def.missing?.(content);
}

export interface ExportedFile {
  /** Extension without the dot, e.g. "md". */
  ext: string;
  text: string;
}

export const defineNoteType = <C>(def: NoteTypeDef<C>): NoteTypeDef<C> => def;

export class NoteContentError extends Error {
  /** For showing the error in the user's language. */
  readonly info: ErrorInfo;

  constructor(message: string, info: ErrorCode | ErrorInfo = 'invalid_content') {
    super(message);
    this.info = typeof info === 'string' ? { code: info } : info;
  }
}

/** Upgrade stored content to the type's current version, then validate it. */
export function upgradeContent<C>(def: NoteTypeDef<C>, content: unknown, fromVersion: number): C {
  if (fromVersion > def.version) {
    throw new NoteContentError(`Content version ${fromVersion} is newer than supported (${def.version})`);
  }
  let value = content;
  for (let v = fromVersion; v < def.version; v++) {
    const migrate = def.migrations?.[v];
    if (!migrate) throw new NoteContentError(`Missing ${def.id} migration from version ${v}`);
    value = migrate(value);
  }
  return validateContent(def, value);
}

/** A note as a readable file. Types without `toFile` (and unreadable content) are exported as JSON. */
export function noteToFile(def: NoteTypeDef<any> | undefined, content: unknown, title: string): ExportedFile {
  if (def?.toFile) {
    try {
      return def.toFile(content, title);
    } catch {
      // Fall through to JSON.
    }
  }
  return { ext: 'json', text: JSON.stringify(content, null, 2) };
}

/** The text "Copy" copies. Like `noteToFile`, unreadable content is copied as JSON. */
export function noteToClipboard(def: NoteTypeDef<any> | undefined, content: unknown, title: string): string {
  if (def?.toClipboard) {
    try {
      return def.toClipboard(content);
    } catch {
      // Fall through to the file's text.
    }
  }
  return noteToFile(def, content, title).text;
}

/** Remove a byte-order mark and normalise line endings of imported text. */
export const cleanText = (text: string) => text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');

export function validateContent<C>(def: NoteTypeDef<C>, content: unknown): C {
  const result = def.schema.safeParse(content);
  if (!result.success) {
    const [issue] = result.error.issues;
    throw new NoteContentError(issue?.message ?? `Invalid ${def.id} content`, issueError(issue));
  }
  return result.data;
}
