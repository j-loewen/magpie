import { z } from 'zod';
import { storedFileSchema, type StoredFileDto } from '@notes/shared';
import { defineNoteType } from '../define';

/**
 * One uploaded file with the user's own notes about it. The bytes live in the server's file store
 * (encrypted); the content only refers to them. Name, type and size are set by the server.
 */
export const fileType = defineNoteType({
  id: 'file',
  version: 1,
  schema: z.object({
    file: storedFileSchema.nullable(),
    /** The user's own notes about the file. */
    description: z.string().max(100_000),
  }),
  createDefault: () => ({ file: null, description: '' }),
  missing: (c) => (c.file ? undefined : 'file'),
  toSearchText: (c) => [c.file?.name, c.description].filter(Boolean).join('\n'),
  // Downloads and exports use the file itself; this is the fallback when it cannot be read.
  toFile: (c, title) => ({
    ext: 'md',
    text: [`# ${title.trim() || c.file?.name || 'File'}`, c.file && `\`${c.file.name}\``, c.description].filter(Boolean).join('\n\n') + '\n',
  }),
  toClipboard: (c) => [c.file?.name, c.description].filter(Boolean).join('\n\n'),
});

export type FileContent = { file: StoredFileDto | null; description: string };

/** A file name without its extension, to name a new note after its file. */
export const baseFileName = (name: string) => {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).trim();
};
