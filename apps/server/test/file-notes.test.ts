import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../src/config';
import type { Db } from '../src/db';
import { files } from '../src/db/schema';
import { FileStore } from '../src/files/store';
import { client, makeApp } from './helpers';

let app: FastifyInstance;
let db: Db;
let config: AppConfig;
let alice: ReturnType<typeof client>;
let bob: ReturnType<typeof client>;
let bobId: string;

beforeEach(async () => {
  ({ app, db, config } = await makeApp({ LINK_PREVIEWS: 'false', MAX_FILE_SIZE_MB: '1' }));
  alice = client(app);
  bob = client(app);
  await alice.register('alice');
  bobId = (await bob.register('bob')).json().id;
});
afterEach(async () => {
  await app.close();
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(996, 7)]);
const newId = () => crypto.randomUUID();
const upload = (c = alice, noteId = newId(), name = 'Holiday photo.png', data: Buffer = PNG, type = 'image/png') =>
  c.upload(`/api/files?noteId=${noteId}&name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, data);

/** A saved File note holding an uploaded file. */
async function fileNote(c = alice, name = 'Holiday photo.png', data: Buffer = PNG, type = 'image/png') {
  const id = newId();
  const up = await upload(c, id, name, data, type);
  expect(up.statusCode, up.body).toBe(201);
  const res = await c.post('/api/notes', { id, type: 'file', title: 'Photo', content: { file: up.json(), description: 'Beach' } });
  expect(res.statusCode, res.body).toBe(201);
  return { note: res.json(), file: up.json() };
}
const fileRow = (id: string) => db.select().from(files).where(eq(files.id, id)).get();

describe('File notes', () => {
  it('stores an upload for a new note and attaches it when the note is created', async () => {
    const id = newId();
    const up = await upload(alice, id);
    expect(up.json()).toMatchObject({ name: 'Holiday photo.png', mime: 'image/png', size: 1000 });
    // Not attached yet: kept apart, readable by the uploader only.
    expect(fileRow(up.json().id)).toMatchObject({ noteId: null, path: path.join('_unattached', `${up.json().id}.png`) });
    expect((await alice.get(`/api/files/${up.json().id}`)).statusCode).toBe(200);
    expect((await bob.get(`/api/files/${up.json().id}`)).statusCode).toBe(404);

    // A note needs its file.
    const empty = await alice.post('/api/notes', { id, type: 'file', title: 'Photo', content: { file: null, description: '' } });
    expect(empty.json()).toMatchObject({ error: 'missing_file' });

    // The client cannot change what the server stored.
    const note = (
      await alice.post('/api/notes', { id, type: 'file', title: 'Photo', content: { file: { ...up.json(), size: 1, mime: 'text/html' }, description: '' } })
    ).json();
    expect(note.content.file).toEqual(up.json());
    expect(note.meta).toMatchObject({ name: 'Holiday photo.png', url: `/api/files/${up.json().id}` });
    const row = fileRow(up.json().id)!;
    expect(row).toMatchObject({ noteId: id, path: path.join(id, `${up.json().id}.png`) });
    expect(fs.existsSync(path.join(config.dataDir, 'files', row.path))).toBe(true);

    const res = await alice.get(`/api/files/${up.json().id}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.rawPayload.equals(PNG)).toBe(true);
    expect((await bob.get(`/api/files/${up.json().id}`)).statusCode).toBe(404);

    // Searchable by the file's name; listed with its file for cards.
    expect((await alice.get('/api/search?q=holiday')).json()).toHaveLength(1);
    expect((await alice.get('/api/notes')).json()[0].meta).toMatchObject({ mime: 'image/png', size: 1000 });
  });

  it('refuses files that are not the saver’s to use', async () => {
    const theirs = await upload(bob);
    const res = await alice.post('/api/notes', { type: 'file', title: 'x', content: { file: theirs.json(), description: '' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('file_missing');
    // Another note's file the saver cannot read.
    const bobs = await fileNote(bob);
    const copy = await alice.post('/api/notes', { type: 'file', title: 'x', content: { file: bobs.file, description: '' } });
    expect(copy.json().error).toBe('file_missing');
  });

  it('gives a note made from another note’s content its own copy of the file', async () => {
    const { note, file } = await fileNote();
    const copy = (await alice.post('/api/notes', { type: 'file', title: 'Copy', content: note.content })).json();
    expect(copy.content.file.id).not.toBe(file.id);
    expect(fileRow(copy.content.file.id)!.noteId).toBe(copy.id);
    expect(fileRow(file.id)!.noteId).toBe(note.id);
  });

  it('removes the file a new one replaced', async () => {
    const { note, file } = await fileNote();
    const up = await upload(alice, note.id, 'Report.pdf', Buffer.from('%PDF-1.4 x'), 'application/pdf');
    // Uploads for an existing note go straight into its folder.
    expect(fileRow(up.json().id)!.noteId).toBe(note.id);
    const saved = await alice.put(`/api/notes/${note.id}`, { title: 'Photo', version: note.version, content: { file: up.json(), description: '' } });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(fileRow(file.id)).toBeUndefined();
    expect(fs.existsSync(path.join(config.dataDir, 'files', note.id, `${file.id}.png`))).toBe(false);
    expect(fileRow(up.json().id)).toBeDefined();
  });

  it('lets people the note is shared with view the file, and editors replace it', async () => {
    const { note, file } = await fileNote();
    await alice.put('/api/shares', { kind: 'note', id: note.id, userId: bobId, permission: 'view' });
    expect((await bob.get(`/api/files/${file.id}`)).statusCode).toBe(200);
    expect((await upload(bob, note.id)).statusCode).toBe(403);
    await alice.put('/api/shares', { kind: 'note', id: note.id, userId: bobId, permission: 'edit' });
    const up = await upload(bob, note.id);
    expect(up.statusCode).toBe(201);
    // It belongs to the note's owner, like the note.
    expect(fileRow(up.json().id)!.ownerId).not.toBe(bobId);
  });

  it('refuses files over the size limit and uploads for other note types', async () => {
    const big = await upload(alice, newId(), 'big.bin', Buffer.alloc(1024 * 1024 + 1));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ error: 'upload_too_large', params: { maxMb: 1 } });
    const text = (await alice.post('/api/notes', { type: 'text', title: 't' })).json();
    expect((await upload(alice, text.id)).statusCode).toBe(400);
  });

  it('serves parts of a file for players, and never shows active content inline', async () => {
    const { file } = await fileNote(alice, 'song.mp3', Buffer.from('0123456789'), 'audio/mpeg');
    const part = await app.inject({ method: 'GET', url: `/api/files/${file.id}`, headers: { cookie: alice.cookie()!, range: 'bytes=2-5' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect(part.body).toBe('2345');
    const tail = await app.inject({ method: 'GET', url: `/api/files/${file.id}`, headers: { cookie: alice.cookie()!, range: 'bytes=-3' } });
    expect(tail.body).toBe('789');
    const bad = await app.inject({ method: 'GET', url: `/api/files/${file.id}`, headers: { cookie: alice.cookie()!, range: 'bytes=20-' } });
    expect(bad.statusCode).toBe(416);

    const download = await alice.get(`/api/files/${file.id}?download=1`);
    expect(download.headers['content-disposition']).toMatch(/^attachment; filename="song.mp3"/);

    const html = await fileNote(alice, 'page.html', Buffer.from('<script>alert(1)</script>'), 'text/html');
    const page = await alice.get(`/api/files/${html.file.id}`);
    expect(page.headers['content-disposition']).toMatch(/^attachment/);
    expect(page.headers['content-security-policy']).toContain('sandbox');

    // SVG pictures are shown, but sandboxed: scripts in them never run.
    const svg = await fileNote(alice, 'drawing.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml');
    const picture = await alice.get(`/api/files/${svg.file.id}`);
    expect(picture.headers['content-type']).toBe('image/svg+xml');
    expect(picture.headers['content-disposition']).toMatch(/^inline/);
    expect(picture.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
  });

  it('guesses the type from the name when the browser does not know it', async () => {
    const up = await upload(alice, newId(), 'Scan.PDF', Buffer.from('%PDF'), '');
    expect(up.json().mime).toBe('application/pdf');
    const other = await upload(alice, newId(), 'data.xyz', Buffer.from('x'), 'application/octet-stream');
    expect(other.json().mime).toBe('application/octet-stream');
  });

  it('exports the file itself and imports it back', async () => {
    const { note } = await fileNote();
    const zip = (await alice.get('/api/export')).rawPayload;
    const entries = unzipSync(new Uint8Array(zip));
    expect(Buffer.from(entries['Photo.png']!).equals(PNG)).toBe(true);
    const manifest = JSON.parse(strFromU8(entries['notes-export.json']!));
    expect(manifest.notes[0]).toMatchObject({ type: 'file', file: 'Photo.png' });

    const res = await alice.upload('/api/import?name=export.zip', zip);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ notes: 1, skippedCount: 0 });
    const imported = (await alice.get(`/api/notes?folderId=${res.json().folderId}`)).json()[0];
    const full = (await alice.get(`/api/notes/${imported.id}`)).json();
    // A new file of its own, with the same bytes.
    expect(full.content.file.id).not.toBe(note.content.file.id);
    expect(full.content.file).toMatchObject({ name: 'Holiday photo.png', mime: 'image/png', size: 1000 });
    expect((await alice.get(`/api/files/${full.content.file.id}`)).rawPayload.equals(PNG)).toBe(true);
  });

  it('skips File notes whose file is not in the import', async () => {
    const { note } = await fileNote();
    const manifest = {
      format: 'notes-export',
      version: 1,
      folders: [],
      notes: [
        { folderId: null, type: 'file', typeVersion: 1, title: 'Photo', content: note.content, file: 'Photo.png' },
        { folderId: null, type: 'text', typeVersion: 1, title: 'Other', content: { text: 'x' } },
      ],
    };
    const json = await alice.upload('/api/import?name=notes-export.json', JSON.stringify(manifest));
    expect(json.json()).toMatchObject({ notes: 1, skippedCount: 1, skipped: [{ info: { code: 'file_missing' } }] });
    // Nor does a zip get someone else's file by naming its id.
    const zip = zipSync({ 'notes-export.json': strToU8(JSON.stringify(manifest)) });
    expect((await bob.upload('/api/import?name=x.zip', zip)).json()).toMatchObject({ notes: 1, skippedCount: 1 });
  });

  it('removes uploads of notes that were never saved', async () => {
    const up = (await upload()).json();
    const store = new FileStore(db, config.dataDir);
    expect(store.removeAbandonedUploads().files).toBe(0);
    db.update(files).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(files.id, up.id)).run();
    const res = await alice.post('/api/admin/storage/prune');
    expect(res.json()).toMatchObject({ abandonedUploads: 1 });
    expect(fileRow(up.id)).toBeUndefined();
    expect(fs.existsSync(path.join(config.dataDir, 'files', '_unattached', `${up.id}.png`))).toBe(false);
  });
});
