import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { fileExtension, filePreview, mimeFor, uploadFileQuerySchema, type StoredFileDto } from '@notes/shared';
import type { AppConfig } from '../config';
import type { Db } from '../db';
import { notes } from '../db/schema';
import { NOTE_FILE, type FileStore } from '../files/store';
import { badRequest, HttpError, notFound, parse } from '../lib/errors';
import { requireViewer } from '../plugins/auth';
import { getNoteFor } from '../services/access';
import { attachment } from './transfer';

type IdParams = { Params: { id: string } };
const fileQuery = z.object({ download: z.enum(['1', 'true']).optional() });

/** Lets stored files show in the page but run nothing; PDFs need the browser's viewer, which a sandbox blocks. */
const FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const PDF_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'self'";

/** "bytes=a-b", "bytes=a-" or "bytes=-n" (one range only); null if absent or not satisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    // The last n bytes.
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

/**
 * Stored files: the files of File notes, and link preview images and icons. Readable by whoever can
 * read the note they belong to; files not attached to a note yet only by whoever uploaded them.
 */
export async function fileRoutes(app: FastifyInstance, { db, config, store }: { db: Db; config: AppConfig; store: FileStore }) {
  // Uploads are sent as the raw file body (only within this plugin).
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: config.maxFileBytes }, (_req, body, done) =>
    done(null, body),
  );
  const maxMb = Math.round(config.maxFileBytes / 1024 / 1024);
  const tooLarge = () => new HttpError(413, 'upload_too_large', `Files can be at most ${maxMb} MB`, { params: { maxMb } });

  /** Upload the file of a File note. The note may still be a new, unsaved one; saving it attaches the file. */
  app.post(
    '/api/files',
    {
      bodyLimit: config.maxFileBytes,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      // Refuse before receiving the whole body when the size is announced.
      onRequest: async (req) => {
        if (Number(req.headers['content-length'] ?? 0) > config.maxFileBytes) throw tooLarge();
      },
      // Bodies over the limit without an announced size end here.
      errorHandler: (err, _req, reply) => {
        const e = err as { statusCode?: number };
        if (e.statusCode === 413) throw tooLarge();
        throw err;
      },
    },
    async (req, reply) => {
      const viewer = requireViewer(req);
      const q = parse(uploadFileQuerySchema, req.query);
      if (!Buffer.isBuffer(req.body)) throw badRequest('Send the file as application/octet-stream');
      // An existing note needs write access, and its file belongs to the note's owner. A new note's
      // file stays with the uploader until the note is created.
      const exists = db.select({ id: notes.id }).from(notes).where(eq(notes.id, q.noteId)).get();
      const note = exists ? getNoteFor(db, viewer, q.noteId, 'write') : undefined;
      if (note && note.type !== 'file') throw badRequest('Only File notes hold files');
      const name = q.name.replace(/[\u0000-\u001f\\/]+/g, ' ').trim() || 'file';
      const row = store.save({
        ownerId: note?.ownerId ?? viewer.id,
        noteId: note?.id ?? null,
        kind: NOTE_FILE,
        name,
        mime: mimeFor(name, q.type),
        ext: fileExtension(name),
        data: req.body,
      });
      const dto: StoredFileDto = { id: row.id, name, mime: row.mime, size: row.size };
      return reply.code(201).send(dto);
    },
  );

  app.get<IdParams>('/api/files/:id', async (req, reply) => {
    const viewer = requireViewer(req);
    const { download } = parse(fileQuery, req.query);
    const file = store.get(req.params.id);
    if (!file) throw notFound('File not found');
    if (file.noteId) getNoteFor(db, viewer, file.noteId, 'read');
    else if (file.ownerId !== viewer.id) throw notFound('File not found');

    // Decrypted in memory. Missing, damaged or changed files are not served.
    const data = store.read(file);
    if (!data) throw notFound('File not found');

    // Only types browsers show harmlessly are shown inline; everything else (HTML…) is downloaded.
    // SVG is shown, but under FILE_CSP its scripts never run, opened on its own or not.
    const preview = filePreview(file.mime);
    const inline = !download && (preview !== undefined || file.kind !== NOTE_FILE);
    reply
      .header('Content-Type', file.mime)
      .header('Accept-Ranges', 'bytes')
      // File ids never change content; a refetch or a new upload creates new ids.
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('Content-Security-Policy', preview === 'pdf' ? PDF_CSP : FILE_CSP);
    if (file.name || !inline) reply.header('Content-Disposition', inline ? inlineName(file.name!) : attachment(file.name ?? `${file.id}`));

    // Audio and video players ask for parts of the file to seek.
    const range = parseRange(req.headers.range, data.length);
    if (range === 'invalid') return reply.code(416).header('Content-Range', `bytes */${data.length}`).send();
    if (range) {
      const part = data.subarray(range.start, range.end + 1);
      return reply
        .code(206)
        .header('Content-Range', `bytes ${range.start}-${range.end}/${data.length}`)
        .header('Content-Length', part.length)
        .send(part);
    }
    return reply.header('Content-Length', data.length).send(data);
  });
}

/** Shown in the browser, but saved under its own name. */
function inlineName(name: string) {
  return attachment(name).replace(/^attachment/, 'inline');
}
