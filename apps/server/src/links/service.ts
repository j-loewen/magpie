import { and, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { ErrorInfo, LinkMetaDto } from '@notes/shared';
import { lostDetails, parseHttpUrl, type LinkContent } from '@notes/note-types';
import type { AppConfig } from '../config';
import type { Db } from '../db';
import { linkMeta, notes, type LinkMetaRow, type NoteRow } from '../db/schema';
import type { FileStore } from '../files/store';
import type { NoteTypeHooks } from '../note-hooks';
import { refreshSearchText } from '../services/notes';
import { decodeHtml, extractMetadata, type PageMetadata } from './extract';
import { makeIcon, makeThumbnail } from './images';
import { FetchError, safeFetch, type SafeFetchResult } from './safe-fetch';
import { FlareSolverr, looksBlocked } from './flaresolverr';
import {
  githubApiUrl,
  needsBrowser,
  redditOembedUrl,
  redditPageFromOembed,
  redditPostUrl,
  stackExchangeApiUrl,
  stackExchangePage,
  stackExchangeQuestion,
  titleFromUrl,
  withGitHubApi,
} from './sites';

const CONCURRENCY = 2;
/** Shop pages are large: Amazon's run to about 2.5 MB. */
const HTML_MAX = 4 * 1024 * 1024;
const IMAGE_MAX = 8 * 1024 * 1024;
const ICON_MAX = 256 * 1024;
/** How long and how many fetched pages are kept for reuse (see fetchPageCached). */
const RECENT_MS = 2 * 60 * 1000;
const RECENT_MAX = 10;
const HOUR_MS = 60 * 60 * 1000;

/** Why a fetch brought nothing (new): in English, and for translating. */
type Failure = { error: string; errorInfo: ErrorInfo };
const FAILED: Failure = { error: 'Could not load the page', errorInfo: { code: 'link_failed' } };
const DETAILS_MISSING: Failure = {
  error: 'The page loaded, but information it had before is missing',
  errorInfo: { code: 'link_details_missing' },
};

interface FetchedPage {
  md: PageMetadata;
  finalUrl: string;
  contentType: string;
  thumb: Buffer | null;
  icon: Awaited<ReturnType<typeof makeIcon>>;
}

/** Every stored preview has a site name (at least the host), also partial ones. */
const hasPreview = (row: LinkMetaRow) => Boolean(row.siteName);

/** The page loaded, but without something the stored preview has: the preview is worth more. */
function lostInformation(before: LinkMetaRow, { md, thumb }: FetchedPage): boolean {
  // Without a content type, the preview is partial and its title only made from the address.
  if (before.title && before.contentType && !md.title) return true;
  if ((before.description || before.imageFileId) && !md.description && !md.image && !thumb) return true;
  return lostDetails(before.jsonLd ?? undefined, md.jsonLd);
}

export const fileUrl = (id: string | null) => (id ? `/api/files/${id}` : undefined);

export function toLinkMetaDto(row: LinkMetaRow): LinkMetaDto {
  return {
    status: row.status,
    url: row.url,
    finalUrl: row.finalUrl ?? undefined,
    title: row.title ?? undefined,
    description: row.description ?? undefined,
    siteName: row.siteName ?? undefined,
    ogType: row.ogType ?? undefined,
    contentType: row.contentType ?? undefined,
    imageUrl: fileUrl(row.imageFileId),
    faviconUrl: fileUrl(row.faviconFileId),
    jsonLd: row.jsonLd ?? undefined,
    error: row.error ?? undefined,
    errorInfo: row.errorInfo ?? undefined,
    fetchedAt: row.fetchedAt?.toISOString(),
  };
}

/**
 * Fetches page metadata, preview image and favicon for link notes in the background.
 * Results are written to link_meta only if the note still points at the same URL.
 */
export class LinkPreviews {
  private queue: string[] = [];
  private queued = new Set<string>();
  private running = 0;
  private closed = false;
  private refreshing = false;
  private idleWaiters: (() => void)[] = [];
  /** Called when a preview finished (successfully or not). */
  onUpdate: (noteId: string) => void = () => {};
  private readonly flare: FlareSolverr | null;

  constructor(
    private readonly db: Db,
    private readonly store: FileStore,
    private readonly config: AppConfig,
    private readonly log: FastifyBaseLogger,
  ) {
    this.flare = config.flaresolverrUrl ? new FlareSolverr(config.flaresolverrUrl) : null;
  }

  /**
   * The page itself: fetched directly, and through FlareSolverr (if configured) when the site's
   * bot protection refused the direct request. Reddit posts come from Reddit's oEmbed endpoint,
   * Stack Overflow (and other Stack Exchange) questions from the Stack Exchange API.
   */
  private async fetchPage(url: string): Promise<SafeFetchResult> {
    const question = stackExchangeQuestion(url);
    if (question) {
      const fromApi = await this.fromApi(stackExchangeApiUrl(question), question.url, (json) => stackExchangePage(json, question));
      if (fromApi) return fromApi;
    }
    const post = redditPostUrl(url);
    if (post) {
      const fromReddit = await this.fromReddit(post);
      if (fromReddit) return fromReddit;
    }
    const page = await this.fetchDirect(url);
    // Share links (reddit.com/r/…/s/…) redirect to the post.
    const redirectedPost = !post && redditPostUrl(page.finalUrl);
    return (redirectedPost && (await this.fromReddit(redirectedPost))) || page;
  }

  /** A Reddit post as a small page built from its oEmbed description; undefined if unavailable. */
  private fromReddit(postUrl: string): Promise<SafeFetchResult | undefined> {
    return this.fromApi(redditOembedUrl(postUrl), postUrl, (json) => redditPageFromOembed(json, postUrl));
  }

  /**
   * A page built (by `toPage`) from a site's JSON API answer, standing for `pageUrl`; undefined
   * if the API is unavailable or does not know the item (then the page itself is fetched).
   */
  private async fromApi(apiUrl: string, pageUrl: string, toPage: (json: unknown) => string | undefined): Promise<SafeFetchResult | undefined> {
    try {
      const res = await safeFetch(apiUrl, {
        allowPrivate: this.config.linkPreviewAllowLan,
        maxBytes: 512 * 1024,
        accept: 'application/json',
      });
      if (res.status !== 200) {
        this.log.info({ url: apiUrl, status: res.status }, 'API lookup for link preview skipped');
        return undefined;
      }
      const html = toPage(JSON.parse(res.body.toString('utf8')));
      if (!html) return undefined;
      return { finalUrl: pageUrl, status: 200, contentType: 'text/html; charset=utf-8', body: Buffer.from(html, 'utf8'), truncated: false };
    } catch (err) {
      this.log.warn({ err, url: apiUrl }, 'API lookup for link preview failed');
      return undefined;
    }
  }

  /**
   * A GitHub repository's language and last push, from GitHub's API. Without a token the API
   * allows 60 requests an hour per server; when it refuses, the facts go without them.
   */
  private async fromGitHubApi(apiUrl: string, md: PageMetadata): Promise<PageMetadata> {
    try {
      const res = await safeFetch(apiUrl, {
        allowPrivate: this.config.linkPreviewAllowLan,
        maxBytes: 256 * 1024,
        accept: 'application/vnd.github+json',
      });
      if (res.status !== 200) {
        this.log.info({ url: apiUrl, status: res.status }, 'GitHub API lookup skipped');
        return md;
      }
      return withGitHubApi(md, JSON.parse(res.body.toString('utf8')));
    } catch (err) {
      this.log.warn({ err, url: apiUrl }, 'GitHub API lookup failed');
      return md;
    }
  }

  private async fetchDirect(url: string): Promise<SafeFetchResult> {
    const allowPrivate = this.config.linkPreviewAllowLan;
    let page: SafeFetchResult | undefined;
    let error: unknown;
    try {
      page = await safeFetch(url, { allowPrivate, maxBytes: HTML_MAX, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' });
    } catch (err) {
      error = err;
    }
    const refused = page
      ? looksBlocked(page.status, page.contentType.includes('html') ? page.body.toString('utf8', 0, 50_000) : undefined)
      : error instanceof FetchError && error.blocked;
    if (refused) {
      const solved = await this.viaBrowser(url, 'refused');
      if (solved) return solved;
    }
    if (page) return page;
    throw error;
  }

  /** The page as FlareSolverr's browser sees it; undefined if not configured or it failed. */
  private async viaBrowser(url: string, reason: 'refused' | 'client-rendered'): Promise<SafeFetchResult | undefined> {
    if (!this.flare) return undefined;
    try {
      const solved = await this.flare.fetch(url, { allowPrivate: this.config.linkPreviewAllowLan, maxBytes: HTML_MAX });
      this.log.info({ url, status: solved.status, reason }, 'link preview fetched through FlareSolverr');
      if (solved.status < 400 && !looksBlocked(solved.status, solved.body.toString('utf8', 0, 50_000))) return solved;
    } catch (err) {
      this.log.warn({ err, url, reason }, 'FlareSolverr fallback failed');
    }
    return undefined;
  }

  /**
   * Shop pages that build their product data with JavaScript (e.g. AliExpress) are loaded again
   * in FlareSolverr's browser, which sees price and rating. Otherwise the page is kept as is.
   */
  private async renderIfNeeded(url: string, page: SafeFetchResult): Promise<SafeFetchResult> {
    if (!this.flare || page.status >= 400 || !page.contentType.includes('html')) return page;
    if (!needsBrowser(extractMetadata(decodeHtml(page.body, page.contentType), page.finalUrl))) return page;
    return (await this.viaBrowser(url, 'client-rendered')) ?? page;
  }

  /**
   * Pages fetched in the last minutes. A title lookup for a new link is usually followed by the
   * full preview of the same page as soon as the note is created; that one reuses the page.
   */
  private recent = new Map<string, { at: number; page: SafeFetchResult; rendered: boolean }>();

  /**
   * `render`: also load client-rendered pages in the browser (slow; the preview needs it, a title
   * lookup does not). A page kept from a title lookup is rendered when the preview asks for it.
   */
  private async fetchPageCached(url: string, { render = true } = {}): Promise<SafeFetchResult> {
    const now = Date.now();
    for (const [key, hit] of this.recent) if (now - hit.at > RECENT_MS) this.recent.delete(key);
    let hit = this.recent.get(url);
    if (!hit) {
      hit = { at: now, page: await this.fetchPage(url), rendered: false };
      this.recent.set(url, hit);
      // Keep memory bounded (pages are up to HTML_MAX each); Maps iterate oldest first.
      while (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value!);
    }
    if (render && !hit.rendered) {
      hit.rendered = true;
      hit.page = await this.renderIfNeeded(url, hit.page);
    }
    return hit.page;
  }

  /** Drop a kept page, so the next fetch asks the site again (the "Refresh" button). */
  forget(url: string) {
    this.recent.delete(url);
  }

  /**
   * Title of the page, to name a new link note before it is saved; for sites that block the
   * request, a name made from the address. Undefined if unavailable.
   */
  async lookupTitle(url: string): Promise<string | undefined> {
    if (!this.config.linkPreviews) return undefined;
    try {
      const page = await this.fetchPageCached(url, { render: false });
      const html = page.contentType.includes('html') ? page.body.toString('utf8', 0, 50_000) : undefined;
      if (looksBlocked(page.status, html)) return titleFromUrl(url);
      if (page.status >= 400 || !html) return undefined;
      return extractMetadata(decodeHtml(page.body, page.contentType), page.finalUrl).title;
    } catch (err) {
      if (!(err instanceof FetchError)) this.log.warn({ err, url }, 'link title lookup failed');
      return err instanceof FetchError && err.blocked ? titleFromUrl(url) : undefined;
    }
  }

  hooks(): NoteTypeHooks {
    return {
      afterSave: (note) => this.onSave(note),
      extraSearchText: (id) => this.searchText(id),
      loadMeta: (ids) => this.metaFor(ids),
    };
  }

  /** False if link previews are turned off on this server. */
  get enabled() {
    return this.config.linkPreviews;
  }

  /**
   * Refreshes the links whose automatic refresh is due (called every minute). One after the other
   * and apart from the queue, so new links and "Refresh" do not wait for them. Quietly: the
   * preview stays as it is (not "pending") until there is a result.
   */
  async refreshDue(now = Date.now()): Promise<void> {
    if (!this.enabled || this.refreshing || this.closed) return;
    this.refreshing = true;
    try {
      for (const { id } of this.due(now)) {
        if (this.closed) return;
        // Meanwhile it may have been refreshed by hand, turned off, changed or moved to the trash.
        const [link] = this.due(now, id);
        const url = link && parseHttpUrl((link.content as LinkContent).url)?.toString();
        if (!url) continue;
        if (link.fetchedUrl !== url) {
          // Never fetched, or the address changed while previews were turned off.
          this.refresh(id, url);
        } else {
          this.forget(url);
          await this.run(id, { background: true });
        }
      }
    } finally {
      this.refreshing = false;
    }
  }

  /** Links whose automatic refresh is due, the most overdue first. With `noteId`: only that one, if it is. */
  private due(now: number, noteId?: string) {
    const dueAt = sql<number>`coalesce(${linkMeta.checkedAt}, ${linkMeta.fetchedAt}, 0) + ${notes.refreshHours} * ${HOUR_MS}`;
    return this.db
      .select({ id: notes.id, content: notes.content, fetchedUrl: linkMeta.url })
      .from(notes)
      .leftJoin(linkMeta, eq(linkMeta.noteId, notes.id))
      .where(
        and(
          isNotNull(notes.refreshHours),
          eq(notes.type, 'link'),
          // The + keeps SQLite from using the index on deleted_at (nearly all notes) instead of notes_refresh_idx.
          sql`+${notes.deletedAt} is null`,
          or(isNull(linkMeta.status), ne(linkMeta.status, 'pending')),
          lte(dueAt, now),
          noteId ? eq(notes.id, noteId) : undefined,
        ),
      )
      .orderBy(dueAt)
      .all();
  }

  /** Re-queue fetches interrupted by a restart. */
  resumePending() {
    for (const row of this.db.select().from(linkMeta).where(eq(linkMeta.status, 'pending')).all()) this.enqueue(row.noteId);
  }

  close() {
    this.closed = true;
    this.queue = [];
  }

  /** Resolves when no fetch is queued or running (used by tests). */
  idle(): Promise<void> {
    if (this.running === 0 && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private row(noteId: string) {
    return this.db.select().from(linkMeta).where(eq(linkMeta.noteId, noteId)).get();
  }

  private onSave(note: NoteRow) {
    const url = parseHttpUrl((note.content as LinkContent).url)?.toString();
    const row = this.row(note.id);
    if (!url) {
      if (row) this.clear(note.id, row);
      return;
    }
    if (row?.url !== url) this.refresh(note.id, url);
  }

  /** Queue a (re)fetch. Data for the same URL stays visible while pending; a new URL starts empty. */
  refresh(noteId: string, url: string): LinkMetaDto | undefined {
    if (!this.config.linkPreviews) return undefined;
    const row = this.row(noteId);
    if (row && row.url === url) {
      this.db.update(linkMeta).set({ status: 'pending', error: null, errorInfo: null }).where(eq(linkMeta.noteId, noteId)).run();
    } else {
      if (row) this.clear(noteId, row);
      this.db.insert(linkMeta).values({ noteId, url, status: 'pending' }).run();
    }
    this.enqueue(noteId);
    return toLinkMetaDto(this.row(noteId)!);
  }

  private clear(noteId: string, row: LinkMetaRow) {
    this.db.delete(linkMeta).where(eq(linkMeta.noteId, noteId)).run();
    this.store.delete([row.imageFileId, row.faviconFileId]);
    refreshSearchText(this.db, noteId);
  }

  private searchText(noteId: string): string {
    const row = this.row(noteId);
    return row ? [row.title, row.siteName, row.description].filter(Boolean).join('\n') : '';
  }

  private metaFor(ids: string[]): Map<string, unknown> {
    const out = new Map<string, unknown>();
    if (ids.length === 0) return out;
    for (const row of this.db.select().from(linkMeta).where(inArray(linkMeta.noteId, ids)).all()) {
      out.set(row.noteId, toLinkMetaDto(row));
    }
    if (!this.config.linkPreviews) {
      const missing = ids.filter((id) => !out.has(id));
      const rows = missing.length
        ? this.db.select({ id: notes.id, content: notes.content }).from(notes).where(inArray(notes.id, missing)).all()
        : [];
      for (const row of rows) {
        const url = parseHttpUrl((row.content as LinkContent).url)?.toString() ?? '';
        out.set(row.id, { status: 'disabled', url } satisfies LinkMetaDto);
      }
    }
    return out;
  }

  private enqueue(noteId: string) {
    if (this.closed || this.queued.has(noteId)) return;
    this.queued.add(noteId);
    this.queue.push(noteId);
    this.pump();
  }

  private pump() {
    while (!this.closed && this.running < CONCURRENCY && this.queue.length > 0) {
      const noteId = this.queue.shift()!;
      this.queued.delete(noteId);
      this.running++;
      void this.run(noteId)
        .catch((err) => this.log.error({ err, noteId }, 'link preview failed'))
        .finally(() => {
          this.running--;
          this.pump();
          if (this.running === 0 && this.queue.length === 0) this.idleWaiters.splice(0).forEach((r) => r());
        });
    }
  }

  /**
   * Fetches a link's page. Unexpected errors are saved like failed fetches, so the link is not
   * left pending, or (automatic refreshes) tried again a minute later.
   */
  private async run(noteId: string, opts?: { background: boolean }) {
    const url = this.row(noteId)?.url;
    try {
      await this.process(noteId, opts);
    } catch (err) {
      this.log.error({ err, noteId }, 'link preview failed');
      const current = this.closed ? undefined : this.row(noteId);
      if (!current || current.url !== url) return;
      this.saveFailure(current, FAILED);
      this.onUpdate(noteId);
    }
  }

  /** Saves why a fetch failed. An earlier preview stays as it is (status ok with an error, see LinkMetaDto). */
  private saveFailure(row: LinkMetaRow, failure: Failure) {
    const now = new Date();
    this.db
      .update(linkMeta)
      .set({ ...failure, checkedAt: now, ...(hasPreview(row) ? { status: 'ok' } : { status: 'error', fetchedAt: now }) })
      .where(eq(linkMeta.noteId, row.noteId))
      .run();
  }

  /** Stores a fetched file. One that did not change keeps its id, so browsers do not load it again. */
  private storeFile(currentId: string | null, file: Parameters<FileStore['save']>[0]): string {
    const current = currentId ? this.store.get(currentId) : undefined;
    if (current && current.mime === file.mime && this.store.read(current)?.equals(file.data)) return current.id;
    return this.store.save(file).id;
  }

  /**
   * A partial preview for a page the site would not show: a name from the address, the host as
   * site name and (if the site serves it) the favicon, with `error` saying why the rest is
   * missing. False if the note changed or went away meanwhile (then nothing is written).
   */
  private async saveFromAddress(noteId: string, url: string, { error, errorInfo }: Failure): Promise<boolean> {
    let icon: Awaited<ReturnType<typeof makeIcon>> = null;
    try {
      const res = await safeFetch(new URL('/favicon.ico', url).toString(), {
        allowPrivate: this.config.linkPreviewAllowLan,
        maxBytes: ICON_MAX,
        accept: 'image/*',
        timeoutMs: 5000,
      });
      if (res.status < 400 && !res.truncated && res.body.length > 0) icon = await makeIcon(res.body, res.contentType);
    } catch {
      // Blocked too, or no icon: the preview goes without.
    }

    if (this.closed) return false;
    const current = this.row(noteId);
    const note = this.db.select({ ownerId: notes.ownerId }).from(notes).where(eq(notes.id, noteId)).get();
    if (!current || current.url !== url || !note) return false;
    const now = new Date();
    const favicon = icon
      ? this.store.save({ ownerId: note.ownerId, noteId, kind: 'link-icon', mime: icon.mime, ext: icon.ext, data: icon.data })
      : null;
    this.db
      .update(linkMeta)
      .set({
        status: 'ok',
        error,
        errorInfo,
        finalUrl: url,
        title: titleFromUrl(url) ?? null,
        description: null,
        siteName: new URL(url).hostname.replace(/^www\./, ''),
        ogType: null,
        contentType: null,
        imageFileId: null,
        faviconFileId: favicon?.id ?? null,
        jsonLd: null,
        fetchedAt: now,
        checkedAt: now,
      })
      .where(eq(linkMeta.noteId, noteId))
      .run();
    this.store.delete([current.imageFileId, current.faviconFileId]);
    refreshSearchText(this.db, noteId);
    this.log.info({ url, error }, 'site blocked the link preview; using a partial preview from the address');
    return true;
  }

  /** `background`: an automatic refresh, of a link that is not pending. Otherwise it must (still) be. */
  private async process(noteId: string, { background = false } = {}) {
    const start = this.row(noteId);
    if (!start || (start.status === 'pending') === background) return;
    const url = start.url;
    const allowPrivate = this.config.linkPreviewAllowLan;

    let result: FetchedPage;
    try {
      const page = await this.fetchPageCached(url);
      if (page.status >= 400) {
        throw new FetchError(`The site answered with HTTP ${page.status}`, 'link_http_status', {
          params: { status: page.status },
          blocked: looksBlocked(page.status, undefined),
        });
      }
      if (page.contentType.includes('html') && looksBlocked(page.status, page.body.toString('utf8', 0, 50_000))) {
        throw this.flare
          ? new FetchError('The site showed a robot check, also to FlareSolverr', 'link_robot_check_solver', { blocked: true })
          : new FetchError('The site showed a robot check instead of the page', 'link_robot_check', { blocked: true });
      }

      const isHtml = page.contentType.includes('html') || (!page.contentType && page.body.subarray(0, 512).toString().includes('<'));
      const isImage = page.contentType.startsWith('image/');
      let md: PageMetadata = isHtml
        ? extractMetadata(decodeHtml(page.body, page.contentType), page.finalUrl)
        : { icons: [new URL('/favicon.ico', page.finalUrl).toString()], jsonLd: [] };
      const githubApi = githubApiUrl(md);
      if (githubApi) md = await this.fromGitHubApi(githubApi, md);

      // Preview image: the link itself if it is an image, otherwise the page's og:image etc.
      let thumb: Buffer | null = null;
      try {
        if (isImage && !page.truncated) thumb = await makeThumbnail(page.body);
        else if (md.image) {
          const img = await safeFetch(md.image, { allowPrivate, maxBytes: IMAGE_MAX, accept: 'image/*' });
          if (img.status < 400 && !img.truncated && img.contentType.startsWith('image/')) thumb = await makeThumbnail(img.body);
        }
      } catch (err) {
        this.log.debug({ err, url }, 'preview image skipped');
      }

      let icon: Awaited<ReturnType<typeof makeIcon>> = null;
      for (const iconUrl of md.icons.slice(0, 3)) {
        try {
          const res = await safeFetch(iconUrl, { allowPrivate, maxBytes: ICON_MAX, accept: 'image/*' });
          if (res.status < 400 && !res.truncated && res.body.length > 0) icon = await makeIcon(res.body, res.contentType);
        } catch {
          // Try the next candidate.
        }
        if (icon) break;
      }
      result = { md, finalUrl: page.finalUrl, contentType: page.contentType.split(';')[0]!.trim(), thumb, icon };
    } catch (err) {
      if (this.closed) return;
      const failure = err instanceof FetchError ? { error: err.message, errorInfo: err.info } : FAILED;
      if (!(err instanceof FetchError)) this.log.warn({ err, url }, 'link preview error');
      const current = this.row(noteId);
      if (current?.url !== url) return;
      if (!hasPreview(current) && err instanceof FetchError && err.blocked) {
        if (!(await this.saveFromAddress(noteId, url, failure))) return;
      } else {
        this.saveFailure(current, failure);
      }
      this.onUpdate(noteId);
      return;
    }

    // Commit only if the note still exists and still points at this URL.
    if (this.closed) return;
    const current = this.row(noteId);
    const note = this.db.select({ ownerId: notes.ownerId }).from(notes).where(eq(notes.id, noteId)).get();
    if (!current || current.url !== url || !note) return;
    if (hasPreview(current) && lostInformation(current, result)) {
      this.saveFailure(current, DETAILS_MISSING);
      this.log.info({ url }, 'link preview kept: the page is missing information it had before');
      this.onUpdate(noteId);
      return;
    }

    const { md, thumb, icon } = result;
    const file = { ownerId: note.ownerId, noteId };
    // An image the page still has but that could not be loaded this time stays, and so does the icon.
    const imageFileId = thumb
      ? this.storeFile(current.imageFileId, { ...file, kind: 'link-image', mime: 'image/webp', ext: 'webp', data: thumb })
      : md.image
        ? current.imageFileId
        : null;
    const faviconFileId = icon
      ? this.storeFile(current.faviconFileId, { ...file, kind: 'link-icon', mime: icon.mime, ext: icon.ext, data: icon.data })
      : current.faviconFileId;
    const now = new Date();
    this.db
      .update(linkMeta)
      .set({
        status: 'ok',
        error: null,
        errorInfo: null,
        finalUrl: result.finalUrl,
        title: md.title ?? null,
        description: md.description ?? null,
        siteName: md.siteName ?? new URL(result.finalUrl).hostname.replace(/^www\./, ''),
        ogType: md.ogType ?? null,
        contentType: result.contentType || null,
        imageFileId,
        faviconFileId,
        jsonLd: md.jsonLd.length ? md.jsonLd : null,
        fetchedAt: now,
        checkedAt: now,
      })
      .where(eq(linkMeta.noteId, noteId))
      .run();
    this.store.delete([current.imageFileId, current.faviconFileId].filter((id) => id !== imageFileId && id !== faviconFileId));
    refreshSearchText(this.db, noteId);
    this.onUpdate(noteId);
  }
}
