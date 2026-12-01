import type { LinkMetaDto, RefreshHours, ScheduledLinkDto } from '@notes/shared';
import type { Db } from '../db';
import { HIDDEN_FOLDERS_SQL, notePermission, SHARED_TREE_SQL, VISIBLE_NOTE_SQL, viewerParams, visibleFolderId, type Viewer } from './access';
import { loadMetaFor } from './notes';

const HOUR_MS = 60 * 60 * 1000;

interface Row {
  id: string;
  type: string;
  ownerId: string;
  ownerName: string;
  folderId: string | null;
  title: string;
  icon: string | null;
  color: string | null;
  refreshHours: RefreshHours;
  lastAttempt: number | null;
}

/** Links that are refreshed automatically and that the viewer can see, the next one to be refreshed first. */
export function listScheduledLinks(db: Db, viewer: Viewer): ScheduledLinkDto[] {
  // When a link is due: as in LinkPreviews.due. INDEXED BY: SQLite would go through all of the user's notes instead.
  const rows = db.$client
    .prepare(
      `WITH RECURSIVE ${HIDDEN_FOLDERS_SQL}, ${SHARED_TREE_SQL}
       SELECT n.id, n.type, n.owner_id AS ownerId, u.display_name AS ownerName, n.folder_id AS folderId,
              n.title, n.icon, n.color, n.refresh_hours AS refreshHours,
              coalesce(m.checked_at, m.fetched_at) AS lastAttempt
         FROM notes n INDEXED BY notes_refresh_idx JOIN users u ON u.id = n.owner_id LEFT JOIN link_meta m ON m.note_id = n.id
        WHERE n.refresh_hours IS NOT NULL AND n.type = 'link' AND ${VISIBLE_NOTE_SQL}
        ORDER BY coalesce(m.checked_at, m.fetched_at, 0) + n.refresh_hours * ${HOUR_MS}, n.title COLLATE NOCASE`,
    )
    .all(viewerParams(viewer)) as Row[];
  const metaById = loadMetaFor(db, rows) as Map<string, LinkMetaDto>;
  return rows.map(({ ownerId, ownerName, lastAttempt, ...r }) => {
    const note = { id: r.id, ownerId, folderId: r.folderId };
    const full = metaById.get(r.id);
    return {
      ...r,
      folderId: visibleFolderId(db, viewer, note),
      permission: notePermission(db, viewer, note) ?? 'view',
      ...(ownerId !== viewer.id && { ownerName }),
      ...(lastAttempt !== null && {
        lastAttemptAt: new Date(lastAttempt).toISOString(),
        nextAttemptAt: new Date(lastAttempt + r.refreshHours * HOUR_MS).toISOString(),
      }),
      ...(full && { meta: withoutLargeParts(full) }),
    };
  });
}

/** The sidebar loads the list on every page. */
function withoutLargeParts({ jsonLd: _jsonLd, description: _description, ...meta }: LinkMetaDto) {
  return meta;
}
