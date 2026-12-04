import { z } from 'zod';

// ---- Files of File notes ----------------------------------------------------------------

/** A UUID like note ids (the web app makes them itself, see newId()). */
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid id')
  .transform((v) => v.toLowerCase());

/** A MIME type such as "image/png" (parameters like "; charset=…" are not kept). */
export const mimeSchema = z.string().max(255).regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/);

export const uploadFileQuerySchema = z.object({
  /** The note the file is for. It may not exist yet (a new note is created once it has a name). */
  noteId: uuid,
  /** The file's name, with its extension. */
  name: z.string().trim().min(1).max(255),
  /** The browser's idea of the type; guessed from the name when missing or unusable. */
  type: z.string().max(255).optional(),
});
export type UploadFileQuery = z.infer<typeof uploadFileQuerySchema>;

/** A stored file, as File notes keep it in their content. */
export const storedFileSchema = z.object({
  id: uuid,
  name: z.string().min(1).max(255),
  mime: mimeSchema,
  size: z.number().int().min(0),
});
export type StoredFileDto = z.infer<typeof storedFileSchema>;

/** What folder cards of File notes get as `meta` (they have no content). */
export interface FileNoteMetaDto extends StoredFileDto {
  url: string;
}

/** URL of a stored file; `download` makes the browser save it under its name. */
export const fileUrl = (id: string, download = false) => `/api/files/${id}${download ? '?download=1' : ''}`;

/**
 * Pictures browsers show. SVG can contain scripts, but none run: pictures in the page are <img>
 * tags (never scripted), and opened on their own they get a sandboxing CSP (see routes/files.ts).
 */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml']);

export type FilePreview = 'image' | 'audio' | 'video' | 'pdf' | 'text';

/** How a file of this type can be shown in the browser; undefined = only downloaded. */
export function filePreview(mime: string): FilePreview | undefined {
  const type = mime.toLowerCase();
  if (IMAGE_TYPES.has(type)) return 'image';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (type === 'application/pdf') return 'pdf';
  if (type === 'text/plain') return 'text';
  return undefined;
}

const BY_EXTENSION: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
  pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', csv: 'text/csv', md: 'text/markdown', json: 'application/json',
  zip: 'application/zip', '7z': 'application/x-7z-compressed', gz: 'application/gzip', tar: 'application/x-tar',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation', epub: 'application/epub+zip', html: 'text/html', htm: 'text/html',
};

/** The type to store for a file: the browser's if it is usable, else guessed from the extension. */
export function mimeFor(name: string, given?: string): string {
  const clean = given?.split(';')[0]?.trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream' && mimeSchema.safeParse(clean).success) return clean;
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  return BY_EXTENSION[ext] ?? 'application/octet-stream';
}

/** A file name's extension (lowercase, without the dot; '' if it has none). */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}
