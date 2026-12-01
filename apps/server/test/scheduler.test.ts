import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import i18next from 'i18next';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { REFRESH_HOURS, type LinkMetaDto, type ScheduledLinkDto } from '@notes/shared';
import { lostDetails, pageFactsText } from '@notes/note-types';
import type { Db } from '../src/db';
import { linkMeta, notes } from '../src/db/schema';
import { client, makeApp } from './helpers';

const HOUR = 60 * 60 * 1000;

describe('lostDetails', () => {
  const product = (extra: object = {}) => ({ '@type': 'Product', name: 'Drive', offers: { price: 99, priceCurrency: 'EUR' }, ...extra });
  const rating = { aggregateRating: { ratingValue: '4.5', reviewCount: 10 } };
  const home = [{ '@type': 'WebSite' }, { '@type': 'Organization', ...rating }];

  it('notices a missing price, rating or subject', () => {
    expect(lostDetails([product(rating)], [product()])).toBe(true);
    expect(lostDetails([product(rating)], [product({ ...rating, offers: undefined })])).toBe(true);
    // Sold-out pages with an empty price; a price of 0 is one, though.
    expect(lostDetails([product()], [product({ offers: { price: '', priceCurrency: 'EUR' } })])).toBe(true);
    expect(lostDetails([product()], [product({ offers: { price: 0, priceCurrency: 'EUR' } })])).toBe(false);
    expect(lostDetails([{ '@type': 'Movie', ...rating }], [{ '@type': 'Movie' }])).toBe(true);
    // Redirected to the home page. The shop's own rating is not the product's.
    expect(lostDetails([product(rating)], home)).toBe(true);
    expect(lostDetails([{ '@type': 'Recipe' }], home)).toBe(true);
    expect(lostDetails([{ '@type': 'Recipe' }], [{ '@type': 'ItemList' }])).toBe(true);
    expect(lostDetails([{ '@type': 'Recipe' }], undefined)).toBe(true);
  });

  it('accepts new values, more information and similar types', () => {
    expect(lostDetails([product(rating)], [product({ ...rating, offers: { price: 49 } })])).toBe(false);
    expect(lostDetails([product()], [product(rating)])).toBe(false);
    expect(lostDetails([product()], [{ '@type': 'ProductGroup', offers: { lowPrice: 5, highPrice: 9 } }])).toBe(false);
    expect(lostDetails([{ '@type': 'NewsArticle' }], [{ '@type': ['Article', 'BlogPosting'] }])).toBe(false);
    expect(lostDetails(home, [])).toBe(false);
    expect(lostDetails(undefined, undefined)).toBe(false);
  });

  it('works without translations, which the server does not have', () => {
    const t = vi.spyOn(i18next, 't').mockImplementation((() => {
      throw new Error('no translations');
    }) as never);
    const movie = { '@type': 'Movie', duration: 'PT2H', ...rating };
    expect(() => pageFactsText([movie])).toThrow('no translations');
    expect(lostDetails([movie], [movie])).toBe(false);
    expect(lostDetails([movie], [{ '@type': 'Movie', duration: 'PT2H' }])).toBe(true);
    t.mockRestore();
  });

  it('does not show a price for an empty one', () => {
    expect(pageFactsText([product({ offers: { price: ' ', priceCurrency: 'EUR' } })])).toBe('');
  });
});

// ---- A local web server whose page changes between refreshes -------------------------------

type Page = { status?: number; html: string };
const shop = ({ price = '99.00' as string | null, rating = '4.5' as string | null, image = '/a.png' as string | null, title = 'Hard drive' } = {}) => {
  const product = {
    '@type': 'Product',
    name: title,
    ...(price && { offers: { price, priceCurrency: 'EUR' } }),
    ...(rating && { aggregateRating: { ratingValue: rating, reviewCount: 12 } }),
  };
  return `<title>${title}</title><meta name="description" content="A fine drive">${image ? `<meta property="og:image" content="${image}">` : ''}
    <link rel="icon" href="/icon.png"><script type="application/ld+json">${JSON.stringify(product)}</script>`;
};

let site: http.Server;
let base: string;
let page: Page;
let hits: string[] = [];
let imagesDown = false;
/** Holds back the page until it is called, to look at a note while its page is being fetched. */
let hold: Promise<void> | undefined;

beforeAll(async () => {
  const png = (background: string) => sharp({ create: { width: 64, height: 64, channels: 3, background } }).png().toBuffer();
  const images: Record<string, Buffer> = { '/a.png': await png('#e8590c'), '/b.png': await png('#1971c2'), '/icon.png': await png('#2f9e44') };
  site = http.createServer(async (req, res) => {
    const path = req.url ?? '';
    const image = images[path];
    if (image) {
      res.writeHead(imagesDown ? 500 : 200, { 'content-type': 'image/png' });
      return res.end(imagesDown ? '' : image);
    }
    if (!path.startsWith('/item')) {
      res.writeHead(404);
      return res.end();
    }
    hits.push(path);
    await hold;
    res.writeHead(page.status ?? 200, { 'content-type': 'text/html' });
    res.end(page.html);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(() => site.close());

type Note = { id: string; version: number; updatedAt: string; refreshHours: number | null; meta?: LinkMetaDto };
let app: FastifyInstance;
let db: Db;
let alice: ReturnType<typeof client>;

async function start(env: Record<string, string> = {}) {
  ({ app, db } = await makeApp({ LINK_PREVIEW_ALLOW_LAN: 'true', ...env }));
  alice = client(app);
  await alice.register('alice');
}
beforeEach(async () => {
  page = { html: shop() };
  await start();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  hits = [];
  imagesDown = false;
  hold = undefined;
});

const get = async (id: string) => (await alice.get(`/api/notes/${id}`)).json() as Note;
const setHours = (id: string, refreshHours: unknown, c = alice) => c.patch(`/api/notes/${id}`, { refreshHours });
const scheduler = async (c = alice) => (await c.get('/api/scheduler')).json() as ScheduledLinkDto[];
const later = (hours: number) => app.linkPreviews.refreshDue(Date.now() + hours * HOUR + 1000);

/** A saved link whose preview has been fetched. */
async function link({ path = '/item', hours = null as number | null, folderId = null as string | null } = {}) {
  const res = await alice.post('/api/notes', { type: 'link', title: `Link ${path}`, folderId, content: { url: base + path, description: '' } });
  const { id } = res.json() as Note;
  await app.linkPreviews.idle();
  if (hours) expect((await setHours(id, hours)).statusCode).toBe(200);
  return get(id);
}

describe('the interval', () => {
  it('is never by default, and changing it does not edit the note', async () => {
    const note = await link();
    expect(note.refreshHours).toBeNull();
    for (const hours of [...REFRESH_HOURS, null]) expect((await setHours(note.id, hours)).json().refreshHours).toBe(hours);
    await setHours(note.id, 24);
    expect(await get(note.id)).toMatchObject({ refreshHours: 24, version: note.version, updatedAt: note.updatedAt });
  });

  it('refuses other values, other note types and people who cannot edit', async () => {
    const note = await link({ hours: 6 });
    for (const bad of [0, 2, -1, 0.01, '1', 1e9]) expect((await setHours(note.id, bad)).statusCode, String(bad)).toBe(400);
    const text = (await alice.post('/api/notes', { type: 'text', title: 'T' })).json() as Note;
    expect(text.refreshHours).toBeNull();
    expect((await setHours(text.id, 1)).statusCode).toBe(400);

    const bob = client(app);
    const bobId = (await bob.register('bob')).json().id as string;
    expect((await setHours(note.id, null, bob)).statusCode).toBe(404);
    await alice.put('/api/shares', { kind: 'note', id: note.id, userId: bobId, permission: 'view' });
    expect((await setHours(note.id, null, bob)).statusCode).toBe(403);
    expect((await get(note.id)).refreshHours).toBe(6);
    await alice.put('/api/shares', { kind: 'note', id: note.id, userId: bobId, permission: 'edit' });
    expect((await setHours(note.id, 1, bob)).statusCode).toBe(200);
  });

  it('stays when the address changes', async () => {
    const note = await link({ hours: 3 });
    await alice.put(`/api/notes/${note.id}`, { title: 'T', content: { url: `${base}/item2`, description: '' }, version: note.version });
    await app.linkPreviews.idle();
    expect(await get(note.id)).toMatchObject({ refreshHours: 3, meta: { status: 'ok', url: `${base}/item2` } });
  });
});

describe('automatic refresh', () => {
  it('refreshes links when they are due, without touching the note', async () => {
    const note = await link({ hours: 3 });
    const other = await link({ path: '/item-never' });
    hits = [];
    page = { html: shop({ price: '79.00' }) };
    await later(2.9);
    expect(hits).toEqual([]);
    await later(3);
    expect(hits).toEqual(['/item']);

    const after = await get(note.id);
    expect(after).toMatchObject({ version: note.version, updatedAt: note.updatedAt });
    expect(pageFactsText(after.meta!.jsonLd)).toBe('€79.00 · ★ 4.5 (12)');
    expect(await get(other.id)).toEqual(other);

    // The interval starts again.
    await later(2.9);
    expect(hits).toHaveLength(1);
  });

  it('shows the earlier preview, not "pending", while it fetches; one run at a time', async () => {
    const note = await link({ hours: 1 });
    hits = [];
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    const run = later(1);
    await vi.waitFor(() => expect(hits).toHaveLength(1));
    expect(await get(note.id)).toEqual(note);
    await later(1);
    expect(hits).toHaveLength(1);
    release();
    await run;
    expect((await get(note.id)).meta).toMatchObject({ status: 'ok' });
  });

  it('checks again before each link', async () => {
    const first = await link({ path: '/item1', hours: 1 });
    const second = await link({ path: '/item2', hours: 1 });
    db.update(linkMeta).set({ checkedAt: new Date(0) }).where(eq(linkMeta.noteId, first.id)).run();
    hits = [];
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    const run = later(1);
    // The most overdue one is first.
    await vi.waitFor(() => expect(hits).toEqual(['/item1']));
    await setHours(second.id, null);
    release();
    await run;
    expect(hits).toEqual(['/item1']);
  });

  it('skips the trash, links set back to never, and everything when previews are off', async () => {
    const trashed = await link({ path: '/item1', hours: 1 });
    const off = await link({ path: '/item2', hours: 1 });
    await alice.delete(`/api/notes/${trashed.id}`);
    await setHours(off.id, null);
    hits = [];
    await later(1000);
    expect(hits).toEqual([]);

    await app.close();
    await start({ LINK_PREVIEWS: 'false' });
    await link({ hours: 1 });
    await later(1000);
    expect(hits).toEqual([]);
    expect(await scheduler()).toEqual([]);
  });

  it('fetches links that have no preview yet, or one of another address', async () => {
    const note = await link({ hours: 1 });
    db.delete(linkMeta).where(eq(linkMeta.noteId, note.id)).run();
    expect(await scheduler()).toMatchObject([{ id: note.id }]);
    expect((await scheduler())[0]).not.toHaveProperty('lastAttemptAt');
    await app.linkPreviews.refreshDue();
    await app.linkPreviews.idle();
    expect((await get(note.id)).meta).toMatchObject({ status: 'ok', title: 'Hard drive' });

    // Changed while previews were off, so the preview was not updated.
    db.update(notes).set({ content: { url: `${base}/item-new`, description: '' } }).where(eq(notes.id, note.id)).run();
    hits = [];
    await later(1);
    await app.linkPreviews.idle();
    expect(hits).toEqual(['/item-new']);
    expect((await get(note.id)).meta).toMatchObject({ status: 'ok', url: `${base}/item-new` });
  });

  it('waits for the next interval after a failure, also an unexpected one', async () => {
    const note = await link({ hours: 6 });
    const long = new Date(Date.now() - 1000 * HOUR);
    const makeDue = () => db.update(linkMeta).set({ checkedAt: long }).where(eq(linkMeta.noteId, note.id)).run();
    hits = [];

    page = { status: 500, html: 'Oops' };
    makeDue();
    await app.linkPreviews.refreshDue();
    await app.linkPreviews.refreshDue();
    expect(hits).toHaveLength(1);

    page = { html: shop({ price: '1.00', image: '/b.png' }) };
    vi.spyOn(app.linkPreviews as unknown as { storeFile: () => string }, 'storeFile').mockImplementation(() => {
      throw new Error('disk full');
    });
    makeDue();
    await app.linkPreviews.refreshDue();
    await app.linkPreviews.refreshDue();
    expect(hits).toHaveLength(2);
    expect((await get(note.id)).meta).toEqual({ ...note.meta, error: 'Could not load the page', errorInfo: { code: 'link_failed' } });

    // By hand: not left pending.
    await alice.post(`/api/notes/${note.id}/refresh-meta`);
    await app.linkPreviews.idle();
    expect((await get(note.id)).meta).toMatchObject({ status: 'ok', errorInfo: { code: 'link_failed' } });
  });
});

describe('keeping the earlier preview', () => {
  const missing = { error: 'The page loaded, but information it had before is missing', errorInfo: { code: 'link_details_missing' } };
  const cases: [string, Page, object][] = [
    ['an HTTP error', { status: 500, html: shop({ price: '1.00' }) }, { errorInfo: { code: 'link_http_status', params: { status: 500 } } }],
    ['a page that is gone', { status: 404, html: 'Gone' }, { errorInfo: { code: 'link_http_status', params: { status: 404 } } }],
    ['a robot check', { html: '<title>Robot check</title>' }, { errorInfo: { code: 'link_robot_check' } }],
    ['an empty page', { html: '' }, missing],
    ['a page with only a title', { html: '<title>Shop</title>' }, missing],
    ['a page without the price', { html: shop({ price: null, title: 'New name' }) }, missing],
    ['a page without the rating', { html: shop({ rating: null, title: 'New name' }) }, missing],
    [
      'the home page',
      { html: '<title>Shop</title><meta name="description" content="All drives"><meta property="og:image" content="/b.png"><script type="application/ld+json">{"@type":"WebSite"}</script>' },
      missing,
    ],
  ];

  it.each(cases)('after %s, automatically and by hand, until it works again', async (_name, broken, expected) => {
    const note = await link({ hours: 1 });
    const before = note.meta!;
    expect(before.imageUrl).toBeDefined();
    expect(before.error).toBeUndefined();

    page = broken;
    await later(1);
    const { error, errorInfo, ...kept } = (await get(note.id)).meta!;
    expect(kept).toEqual(before); // all of it, with the date of the information
    expect({ error, errorInfo }).toMatchObject(expected);
    expect((await alice.get(before.imageUrl!)).statusCode).toBe(200);

    await alice.post(`/api/notes/${note.id}/refresh-meta`);
    await app.linkPreviews.idle();
    const { error: _e, errorInfo: byHand, ...keptByHand } = (await get(note.id)).meta!;
    expect(keptByHand).toEqual(before);
    expect(byHand).toEqual(errorInfo);

    page = { html: shop({ price: '59.00' }) };
    await later(1);
    const fixed = (await get(note.id)).meta!;
    expect(fixed.error).toBeUndefined();
    expect(fixed.errorInfo).toBeUndefined();
    expect(pageFactsText(fixed.jsonLd)).toContain('€59.00');
    expect(fixed.fetchedAt! > before.fetchedAt!).toBe(true);
  });

  it('replaces a partial preview made from the address once the page loads', async () => {
    page = { status: 403, html: 'No' };
    const note = await link({ path: '/item/Very-Fine-Hard-Drive/1', hours: 1 });
    expect(note.meta).toMatchObject({ status: 'ok', title: 'Very Fine Hard Drive', errorInfo: { code: 'link_http_status' } });
    // Blocked again: the same partial preview stays.
    await later(1);
    expect((await get(note.id)).meta).toEqual(note.meta);
    page = { html: shop() };
    await later(1);
    const { meta } = await get(note.id);
    expect(meta).toMatchObject({ title: 'Hard drive', contentType: 'text/html' });
    expect(meta?.error).toBeUndefined();
  });

  it('keeps unchanged images under their address, and those that cannot be loaded', async () => {
    const note = await link({ hours: 1 });
    const { imageUrl, faviconUrl } = note.meta!;
    expect(faviconUrl).toBeDefined();

    await later(1);
    expect((await get(note.id)).meta).toMatchObject({ imageUrl, faviconUrl });

    imagesDown = true;
    page = { html: shop({ price: '5.00', image: '/b.png' }) };
    await later(1);
    const down = (await get(note.id)).meta!;
    expect(down).toMatchObject({ imageUrl, faviconUrl });
    expect(pageFactsText(down.jsonLd)).toContain('€5.00');
    expect((await alice.get(imageUrl!)).statusCode).toBe(200);

    imagesDown = false;
    await later(1);
    const changed = (await get(note.id)).meta!;
    expect(changed.faviconUrl).toBe(faviconUrl);
    expect(changed.imageUrl).not.toBe(imageUrl);
    expect((await alice.get(changed.imageUrl!)).statusCode).toBe(200);
    expect((await alice.get(imageUrl!)).statusCode).toBe(404); // the old file is gone
    expect((await alice.get(faviconUrl!)).statusCode).toBe(200);

    // The page has no image any more, but the rest.
    page = { html: shop({ image: null }) };
    await later(1);
    expect((await get(note.id)).meta!.imageUrl).toBeUndefined();
  });
});

describe('the Scheduler list', () => {
  it('lists scheduled links with their last and next attempt, the next one first', async () => {
    expect(await scheduler()).toEqual([]);
    expect((await client(app).get('/api/scheduler')).statusCode).toBe(401);
    const weekly = await link({ path: '/item1', hours: 168 });
    const hourly = await link({ path: '/item2', hours: 1 });
    await link({ path: '/item3' });

    const list = await scheduler();
    expect(list.map((l) => l.id)).toEqual([hourly.id, weekly.id]);
    const [first] = list;
    expect(first).toMatchObject({ type: 'link', title: 'Link /item2', folderId: null, permission: 'owner', refreshHours: 1, meta: { status: 'ok' } });
    expect(first).not.toHaveProperty('ownerName');
    expect(first!.lastAttemptAt).toBe(hourly.meta!.fetchedAt);
    expect(Date.parse(first!.nextAttemptAt!) - Date.parse(first!.lastAttemptAt!)).toBe(HOUR);
    expect(first!.meta).not.toHaveProperty('jsonLd');
    expect(first!.meta).not.toHaveProperty('description');

    // A failed attempt counts as one, but the information is still the earlier one.
    page = { status: 500, html: '' };
    await new Promise((r) => setTimeout(r, 5));
    await later(1);
    const failed = (await scheduler()).find((l) => l.id === hourly.id)!;
    expect(failed.meta).toMatchObject({ status: 'ok', fetchedAt: hourly.meta!.fetchedAt, errorInfo: { code: 'link_http_status' } });
    expect(failed.lastAttemptAt! > hourly.meta!.fetchedAt!).toBe(true);

    await setHours(hourly.id, null);
    await setHours(weekly.id, null);
    expect(await scheduler()).toEqual([]);
    expect((await get(hourly.id)).refreshHours).toBeNull();
  });

  it('only shows links the user can see, without the folders of others', async () => {
    // Alice has the first account, so she is the admin.
    const bob = client(app);
    const bobId = (await bob.register('bob')).json().id as string;
    const aliceFolder = (await alice.post('/api/folders', { name: 'Alice' })).json().id as string;
    const single = await link({ path: '/item1', hours: 1, folderId: aliceFolder });
    const bobs = (await bob.post('/api/notes', { type: 'link', title: 'Bob', content: { url: `${base}/item2`, description: '' } })).json() as Note;
    await app.linkPreviews.idle();
    await setHours(bobs.id, 1, bob);
    expect((await scheduler()).map((l) => l.id)).toEqual([single.id]);
    expect((await scheduler(bob)).map((l) => l.id)).toEqual([bobs.id]);

    await alice.put('/api/shares', { kind: 'note', id: single.id, userId: bobId, permission: 'view' });
    expect((await scheduler(bob)).find((l) => l.id === single.id)).toMatchObject({ ownerName: 'alice', permission: 'view', folderId: null });
    await alice.put('/api/shares', { kind: 'folder', id: aliceFolder, userId: bobId, permission: 'edit' });
    expect((await scheduler(bob)).find((l) => l.id === single.id)).toMatchObject({ permission: 'view', folderId: aliceFolder });

    await alice.delete(`/api/notes/${single.id}`);
    expect(await scheduler()).toEqual([]);
    expect((await scheduler(bob)).map((l) => l.id)).toEqual([bobs.id]);
  });

  it('hides links in private folders while they are locked', async () => {
    await alice.put('/api/privacy/secret', { kind: 'pin', secret: '2468', accountPassword: 'password123' });
    const diary = (await alice.post('/api/folders', { name: 'Diary' })).json().id as string;
    const sub = (await alice.post('/api/folders', { name: 'Sub', parentId: diary })).json().id as string;
    const inside = await link({ path: '/item1', hours: 1, folderId: diary });
    const deeper = await link({ path: '/item2', hours: 1, folderId: sub });
    const open = await link({ path: '/item3', hours: 1 });
    await alice.patch(`/api/folders/${diary}`, { private: true });
    expect((await scheduler()).map((l) => l.id)).toEqual([open.id]);
    expect((await setHours(inside.id, null)).statusCode).toBe(404);

    // They are still refreshed.
    hits = [];
    await later(1);
    expect([...hits].sort()).toEqual(['/item1', '/item2', '/item3']);

    await alice.post('/api/privacy/unlock', { secret: '2468' });
    expect((await scheduler()).map((l) => l.id).sort()).toEqual([inside.id, deeper.id, open.id].sort());
    await alice.post('/api/privacy/lock');
    expect((await scheduler()).map((l) => l.id)).toEqual([open.id]);
  });
});
