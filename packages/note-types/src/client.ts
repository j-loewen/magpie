import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { IconAlignLeft, IconBinaryTree2, IconCode, IconLink, IconListCheck, IconMarkdown, IconPaperclip, type Icon } from '@tabler/icons-react';
import i18next from 'i18next';
import { filePreview, fileUrl } from '@notes/shared';
import type { NoteTypeDef } from './define';
import { checklistType } from './checklist';
import { ChecklistCardBody } from './checklist/Card';
import { codeType } from './code';
import { baseFileName, fileType, type FileContent } from './file';
import { FileCardBody, fileMeta } from './file/Card';
import { linkType, parseHttpUrl } from './link';
import { hostOf, LinkCardBody, linkMeta } from './link/Card';
import { markdownType } from './markdown';
import { mindmapType, newMindmap } from './mindmap';
import { textType } from './text';
import type { NoteCardProps, NoteEditorProps } from './editor-kit/types';

export type { NoteCardProps, NoteEditorProps } from './editor-kit/types';
export { formatLocale, translateError } from './i18n';

/** Browser-side parts of a note type. Editors are lazy-loaded, so heavy editors cost nothing until used. */
export interface NoteTypeClient {
  def: NoteTypeDef<any>;
  icon: Icon;
  /** Mantine colour used for the type's icon. */
  color: string;
  Editor: LazyExoticComponent<ComponentType<NoteEditorProps<any>>>;
  /** Content of new notes, if it has text in the user's language (default: the definition's `createDefault`). */
  newContent?: () => unknown;
  /** Custom body for folder cards (default: text excerpt). Keep it light: it is not lazy-loaded. */
  CardBody?: ComponentType<NoteCardProps>;
  /** Image shown at the top of folder cards. */
  cardImage?: (meta: unknown) => string | undefined;
  /** Title filled into an untitled note once available (e.g. the fetched page title). */
  suggestTitle?: (meta: unknown) => string | undefined;
  /** Shown (not saved) for untitled notes when there is no suggestion, e.g. the link's domain. */
  fallbackTitle?: (meta: unknown) => string | undefined;
  /** Image used as the note's icon until the user picks one (e.g. the link's favicon). */
  defaultIconImage?: (meta: unknown) => string | undefined;
  /** Web page whose title can name a new, still untitled note (link notes: their address). */
  titleLookupUrl?: (content: any) => string | undefined;
  /** A name for a still untitled note, from its content (File notes: the file's name). */
  titleFromContent?: (content: any) => string | undefined;
  /** What "Download" saves instead of the readable file of `toFile` (File notes: the file itself). */
  downloadUrl?: (content: any) => string | undefined;
  /**
   * Where clicking the note in a list goes instead of opening the note (link notes: the web page,
   * in a new tab). The note itself is then opened from its "…" menu.
   */
  openUrl?: (meta: unknown) => string | undefined;
  /** New notes focus the title field first (default true). */
  focusTitleOnCreate?: boolean;
  /**
   * Size of the dialog the note opens in (default `md`). `sm` and `md` grow with the content;
   * `lg` editors fill a large, fixed-height dialog (they scroll or pan inside it).
   */
  dialogSize?: NoteDialogSize;
}

export type NoteDialogSize = 'sm' | 'md' | 'lg';

export const clientNoteTypes: NoteTypeClient[] = [
  { def: markdownType, icon: IconMarkdown, color: 'indigo', Editor: lazy(() => import('./markdown/Editor')), dialogSize: 'lg' },
  {
    def: linkType,
    icon: IconLink,
    color: 'blue',
    dialogSize: 'sm',
    Editor: lazy(() => import('./link/Editor')),
    CardBody: LinkCardBody,
    cardImage: (meta) => linkMeta(meta)?.imageUrl,
    suggestTitle: (meta) => {
      const m = linkMeta(meta);
      return m?.status === 'ok' ? m.title : undefined;
    },
    fallbackTitle: (meta) => hostOf(linkMeta(meta)?.url) || undefined,
    defaultIconImage: (meta) => linkMeta(meta)?.faviconUrl,
    titleLookupUrl: (content: { url: string }) => parseHttpUrl(content.url)?.toString(),
    openUrl: (meta) => {
      const m = linkMeta(meta);
      return parseHttpUrl(m?.finalUrl || m?.url || '')?.toString();
    },
    focusTitleOnCreate: false,
  },
  {
    def: fileType,
    icon: IconPaperclip,
    color: 'orange',
    Editor: lazy(() => import('./file/Editor')),
    CardBody: FileCardBody,
    cardImage: (meta) => {
      const m = fileMeta(meta);
      return m && filePreview(m.mime) === 'image' ? m.url : undefined;
    },
    titleFromContent: (content: FileContent) => (content.file ? baseFileName(content.file.name) || undefined : undefined),
    downloadUrl: (content: FileContent) => (content.file ? fileUrl(content.file.id, true) : undefined),
    // The file comes first; its name names the note.
    focusTitleOnCreate: false,
  },
  { def: checklistType, icon: IconListCheck, color: 'green', Editor: lazy(() => import('./checklist/Editor')), CardBody: ChecklistCardBody },
  {
    def: mindmapType,
    icon: IconBinaryTree2,
    color: 'grape',
    dialogSize: 'lg',
    Editor: lazy(() => import('./mindmap/Editor')),
    newContent: () => newMindmap(i18next.t('noteTypes.mindmap.centralIdea')),
  },
  // Large dialog: the toolbar stays on top while the text scrolls below it.
  { def: textType, icon: IconAlignLeft, color: 'gray', Editor: lazy(() => import('./text/Editor')), dialogSize: 'lg' },
  { def: codeType, icon: IconCode, color: 'teal', Editor: lazy(() => import('./code/Editor')), dialogSize: 'lg' },
];

const byId = new Map(clientNoteTypes.map((t) => [t.def.id, t]));
export const getClientNoteType = (id: string) => byId.get(id);

/** A note type's name in the user's language (the id of types this version does not know). */
export const noteTypeLabel = (id: string) => (byId.has(id) ? i18next.t(`noteTypes.${id}.label`) : id);

/** Title to display: the note's own title, else a type-specific suggestion, else "Untitled". */
export function displayTitle(note: { type: string; title: string; meta?: unknown }): string {
  const type = byId.get(note.type);
  return (
    note.title.trim() ||
    type?.suggestTitle?.(note.meta)?.trim() ||
    type?.fallbackTitle?.(note.meta)?.trim() ||
    i18next.t('common.untitled')
  );
}
