import type { ErrorInfo } from './errors';
import type { NoteAppearance, RefreshHours } from './notes';
import type { Permission } from './sharing';

/** Page information fetched by the server for a link note (NoteDto.meta for type "link"). */
export interface LinkMetaDto {
  /**
   * pending: fetch queued or running · ok: fetched · error: fetch failed (see `error`)
   * · disabled: link previews are turned off on this server.
   * `ok` with an `error`: what is shown is not from the latest fetch (a refresh failed, the
   * earlier data was kept) or is partial (the site blocked the fetch; name from the address).
   */
  status: 'pending' | 'ok' | 'error' | 'disabled';
  /** URL the metadata was fetched for. */
  url: string;
  /** URL after redirects. */
  finalUrl?: string;
  title?: string;
  description?: string;
  siteName?: string;
  /** OpenGraph type, e.g. "article", "video.other". */
  ogType?: string;
  contentType?: string;
  /** Preview image served by this app (never hot-linked). */
  imageUrl?: string;
  faviconUrl?: string;
  /** Parsed JSON-LD blocks (@graph flattened). */
  jsonLd?: unknown[];
  /** In English; `errorInfo` has the same for translating (missing for errors stored by older versions). */
  error?: string;
  errorInfo?: ErrorInfo;
  /** When the information shown was fetched (a failed refresh does not change it). */
  fetchedAt?: string;
}

/** A link note that is refreshed automatically, for the Scheduler. */
export interface ScheduledLinkDto extends NoteAppearance {
  id: string;
  type: string;
  /** Null for Home, and for notes whose folder I cannot see. */
  folderId: string | null;
  title: string;
  /** Owner's name, for notes shared with me. */
  ownerName?: string;
  permission: Permission;
  refreshHours: RefreshHours;
  /** When the last attempt ended; `meta` says how it went. Missing if there was none. */
  lastAttemptAt?: string;
  /** When the next one is due; in the past if it is waiting its turn. Missing if there was no attempt yet (due now). */
  nextAttemptAt?: string;
  /** Missing if the page was never fetched. Without the larger parts of the preview. */
  meta?: Omit<LinkMetaDto, 'jsonLd' | 'description'>;
}
