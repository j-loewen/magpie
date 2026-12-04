import { Suspense, useEffect, useMemo, useState } from 'react';
import { useBlocker } from '@tanstack/react-router';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Code,
  Group,
  Loader,
  Menu,
  Modal,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  useComputedColorScheme,
} from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconArrowsMove,
  IconCheck,
  IconCloudUpload,
  IconDots,
  IconDownload,
  IconPin,
  IconLogout2,
  IconPencil,
  IconPinnedOff,
  IconShare,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { canEdit, type NoteDto, type StoredFileDto } from '@notes/shared';
import type { Missing, SharedContent } from '@notes/note-types';
import { getClientNoteType, noteTypeLabel } from '@notes/note-types/client';
import { api, ApiError, errorMessage, uploadWithProgress } from '../api';
import { useMe } from '../auth';
import { useCreateNote, useFolderIndex, useNote, usePatchNote, useRefreshMeta } from '../data';
import { useActions } from '../components/Actions';
import { NoteIconPicker } from '../components/NoteIconPicker';
import { useBeforeLock } from '../components/Privacy';
import { downloadNote } from '../lib/download';
import { fullDate, relativeTime } from '../lib/format';
import { useNoteDialog } from '../lib/note-dialog';
import { notifyError, notifyOk } from '../lib/notify';
import { SharingBadge } from './FolderPage';
import { useNoteDraft, type SaveStatus } from './useNoteDraft';

/** What the dialog around a note provides (see components/NoteDialog). */
export interface NoteChrome {
  onClose: () => void;
  /** The editor fills a fixed-height dialog (large note types, full screen). */
  fill: boolean;
  maximized: boolean;
  /** Unset where the dialog is always full screen (phones). */
  onToggleMaximize?: () => void;
  /** Editing started or ended (the dialog then ignores Escape and clicks outside). */
  onEditingChange: (editing: boolean) => void;
}

/** A note (or a new draft) as shown in the note dialog. */
export function NoteView({
  noteId,
  draftType,
  draftFolderId = null,
  shared,
  chrome,
}: {
  noteId: string;
  /** Set for a new, unsaved draft of this type (created under `noteId` once it has a name). */
  draftType?: string;
  draftFolderId?: string | null;
  /** For a draft: what another app shared, to fill in the new note. */
  shared?: SharedContent & { title?: string };
  chrome: NoteChrome;
}) {
  const { t } = useTranslation();
  const dialog = useNoteDialog();
  const index = useFolderIndex();
  const { data: me } = useMe();
  // A draft is not on the server yet; once created, the note comes from the cache like any other.
  const note = useNote(noteId, !draftType);
  const draftDef = draftType ? getClientNoteType(draftType)?.def : undefined;
  const draft = useMemo<NoteDto | undefined>(() => {
    if (!draftDef) return undefined;
    const now = new Date().toISOString();
    const folder = draftFolderId ? index.byId.get(draftFolderId) : undefined;
    return {
      id: noteId,
      folderId: draftFolderId,
      type: draftDef.id,
      typeVersion: draftDef.version,
      title: '',
      content: getClientNoteType(draftDef.id)?.newContent?.() ?? draftDef.createDefault(),
      version: 0,
      pinned: false,
      icon: null,
      color: null,
      refreshHours: null,
      permission: folder && folder.permission !== 'owner' ? folder.permission : 'owner',
      shareCount: 0,
      ownerName: folder?.ownerName ?? me?.displayName ?? '',
      createdAt: now,
      updatedAt: now,
    };
    // Only a new draft (other id/type/folder) starts over; folder or account updates do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, draftDef, draftFolderId]);

  const data = note.data ?? draft;
  if (data) {
    // Keyed by id: the editor (and its draft) survives the draft being created on the server.
    return (
      <NoteEditor
        key={data.id}
        note={data}
        chrome={chrome}
        // Drop ?new=… so a reload opens the saved note instead of a fresh draft.
        onCreated={() => dialog.created(noteId)}
        prefill={draft && note.data === undefined && shared ? { title: shared.title ?? '', content: draftDef?.fromShared?.(shared) } : undefined}
      />
    );
  }
  if (draftType) {
    return (
      <Center mih={200}>
        <Stack align="center" gap="xs">
          <Text c="dimmed">{t('errors.unknown_note_type', { type: draftType })}</Text>
          <Button variant="light" onClick={chrome.onClose}>
            {t('common.close')}
          </Button>
        </Stack>
      </Center>
    );
  }
  if (note.isPending) {
    return (
      <Center mih={200}>
        <Loader />
      </Center>
    );
  }
  if (note.isError) {
    const missing = note.error instanceof ApiError && note.error.status === 404;
    return (
      <Center mih={200}>
        <Stack align="center" gap="xs">
          <Title order={3}>{missing ? t('note.notFound') : t('note.loadFailed')}</Title>
          <Text c="dimmed">{missing ? t('note.notFoundHint') : errorMessage(note.error)}</Text>
          <Button variant="light" onClick={chrome.onClose}>
            {t('common.close')}
          </Button>
        </Stack>
      </Center>
    );
  }
  return null;
}

function NoteEditor({
  note,
  chrome,
  onCreated,
  prefill,
}: {
  note: NoteDto;
  chrome: NoteChrome;
  onCreated: () => void;
  prefill?: { title: string; content?: unknown };
}) {
  const { t } = useTranslation();
  const draft = useNoteDraft(note, { onCreated });
  // Shared from another app: filled in as if typed, so it saves as soon as it is complete.
  useEffect(() => {
    if (prefill) draft.edit(prefill.content === undefined ? { title: prefill.title } : prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const actions = useActions();
  const patch = usePatchNote();
  const createNote = useCreateNote();
  const dialog = useNoteDialog();
  const scheme = useComputedColorScheme('light');
  const type = getClientNoteType(note.type);
  // View-only shares open read-only, like notes the app cannot edit.
  const readOnly = Boolean(note.readOnlyReason) || !canEdit(note.permission);
  const owner = note.permission === 'owner';
  // A single note shared with me (I cannot see its folder).
  const sharedAlone = !owner && note.folderId === null;
  const refreshMeta = useRefreshMeta();
  // Notes open in view mode; Edit switches to editing. New notes start in edit mode. The editor is
  // keyed by note id, so leaving the note ends editing.
  const [editing, setEditing] = useState(draft.isNew);
  const isEditing = editing && !readOnly;
  const { onEditingChange } = chrome;
  useEffect(() => onEditingChange(isEditing), [isEditing, onEditingChange]);
  const finishEditing = () => {
    void draft.flush();
    setEditing(false);
  };

  useHotkeys([['mod+S', () => void draft.flush()]], [], true);
  // E starts editing (ignored while typing in a field).
  useHotkeys(readOnly || editing ? [] : [['E', () => setEditing(true)]]);
  // Save before private folders lock (the note may be inside one).
  useBeforeLock(draft.flush);

  // Fill an empty title from server data once available (e.g. the fetched page title of a link).
  const suggested = type?.suggestTitle?.(note.meta);
  useEffect(() => {
    if (!readOnly && suggested && draft.title.trim() === '') draft.edit({ title: suggested });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested]);

  // A new link is named after its page before it is saved: look the title up once the address is valid.
  const lookupUrl = draft.isNew && draft.title.trim() === '' ? type?.titleLookupUrl?.(draft.content) : undefined;
  const [lookingUp, setLookingUp] = useState(false);
  useEffect(() => {
    if (!lookupUrl) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLookingUp(true);
      api<{ title?: string }>('/api/links/title', 'POST', { url: lookupUrl })
        .then((r) => !cancelled && r.title && draft.suggestTitle(r.title))
        .catch(() => {}) // No title: the user names it.
        .finally(() => !cancelled && setLookingUp(false));
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setLookingUp(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupUrl]);

  // A new note named after its content, e.g. a File note after its file.
  const contentTitle = readOnly ? undefined : type?.titleFromContent?.(draft.content);
  useEffect(() => {
    if (contentTitle) draft.suggestTitle(contentTitle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentTitle]);

  // File notes: the file is stored right away; saving the note makes it the note's file.
  const uploadFile = readOnly
    ? undefined
    : async (file: File, onProgress: (fraction: number) => void) => {
        const query = new URLSearchParams({ noteId: note.id, name: file.name, ...(file.type && { type: file.type }) });
        try {
          return await uploadWithProgress<StoredFileDto>(`/api/files?${query}`, file, onProgress);
        } catch (err) {
          throw new Error(errorMessage(err));
        }
      };

  // Leaving loses changes that cannot be saved yet (no name, no web address, no file): ask first.
  useBlocker({
    shouldBlockFn: () => {
      const missing = draft.unsavable();
      return missing ? !window.confirm(`${t(`note.missing.${missing}.leave`)}\n\n${t('note.confirmLeave')}`) : false;
    },
    // The browser's own "leave page?" prompt already covers reloads and closing the tab.
    enableBeforeUnload: false,
  });

  const saveMineAsCopy = () => {
    const mine = draft.resolve.takeTheirsKeepMine();
    createNote.mutate(
      { type: note.type, folderId: note.folderId, title: t('note.myVersion', { title: mine.title || t('common.untitled') }), content: mine.content },
      {
        onSuccess: (copy) => {
          notifyOk(t('note.savedCopy'));
          dialog.open(copy.id);
        },
        onError: notifyError,
      },
    );
  };

  return (
    <Box
      style={{
        display: 'flex',
        flexDirection: 'column',
        // Large editors fill the dialog and scroll internally; others make the dialog grow.
        ...(chrome.fill && { flex: 1, minHeight: 0 }),
      }}
    >
      {/*
        Stays at the top while long notes scroll the dialog. It takes over the dialog's top
        padding (so the same space stays above it when stuck) and covers what scrolls under it.
      */}
      <Group
        justify="flex-end"
        wrap="nowrap"
        gap="xs"
        mb={4}
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 3,
          marginTop: 'calc(-1 * var(--mantine-spacing-md))',
          paddingTop: 'var(--mantine-spacing-md)',
          paddingBottom: 4,
          background: 'var(--mantine-color-body)',
        }}
      >
        <Group gap={6} wrap="nowrap">
          {/* In view mode only changes in progress are worth a status (e.g. a ticked checklist item). */}
          {(isEditing || draft.status !== 'saved') && <SaveIndicator status={draft.status} missing={draft.missing} updatedAt={note.updatedAt} />}
          {!readOnly &&
            (isEditing ? (
              <Tooltip label={draft.missing ? t(`note.missing.${draft.missing}.first`) : t('note.doneHint')} openDelay={400}>
                <Button size="xs" variant="light" leftSection={<IconCheck size={14} />} disabled={Boolean(draft.missing)} onClick={finishEditing}>
                  {t('common.done')}
                </Button>
              </Tooltip>
            ) : (
              <Tooltip label={t('note.editHint')} openDelay={400}>
                <Button size="xs" variant="default" leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)}>
                  {t('note.edit')}
                </Button>
              </Tooltip>
            ))}
          {/* Nothing to share, pin, move or trash before the note exists. */}
          {!draft.isNew && <Menu position="bottom-end">
            <Menu.Target>
              <ActionIcon variant="subtle" color="gray" aria-label={t('notes.actions')}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>
                {noteTypeLabel(note.type)} · {t('note.created', { time: relativeTime(note.createdAt) })}
              </Menu.Label>
              <Menu.Item
                leftSection={<IconDownload size={16} />}
                onClick={() =>
                  downloadNote({ type: note.type, title: draft.title, content: draft.content, meta: note.meta }).catch(notifyError)
                }
              >
                {t('note.download')}
              </Menu.Item>
              {owner && (
                <Menu.Item
                  leftSection={<IconShare size={16} />}
                  onClick={() => actions.share({ kind: 'note', id: note.id, name: draft.title || t('common.untitled') })}
                >
                  {t('common.share')}
                </Menu.Item>
              )}
              {!readOnly && (
                <>
                  <Menu.Item
                    leftSection={note.pinned ? <IconPinnedOff size={16} /> : <IconPin size={16} />}
                    onClick={() => patch.mutate({ id: note.id, pinned: !note.pinned }, { onError: notifyError })}
                  >
                    {note.pinned ? t('notes.unpin') : t('notes.pin')}
                  </Menu.Item>
                  {!sharedAlone && (
                    <Menu.Item
                      leftSection={<IconArrowsMove size={16} />}
                      onClick={() => actions.moveNote({ id: note.id, title: draft.title, folderId: note.folderId })}
                    >
                      {t('common.moveTo')}
                    </Menu.Item>
                  )}
                </>
              )}
              {sharedAlone && (
                <Menu.Item
                  leftSection={<IconLogout2 size={16} />}
                  onClick={() => actions.leaveShare({ kind: 'note', id: note.id, name: draft.title || t('common.untitled') })}
                >
                  {t('common.leaveShare')}
                </Menu.Item>
              )}
              {owner && (
                <>
                  <Menu.Divider />
                  <Menu.Item
                    color="red"
                    leftSection={<IconTrash size={16} />}
                    onClick={() => {
                      void draft.flush();
                      actions.trashNote({ id: note.id, title: draft.title, folderId: note.folderId });
                    }}
                  >
                    {t('common.moveToTrash')}
                  </Menu.Item>
                </>
              )}
            </Menu.Dropdown>
          </Menu>}
          {chrome.onToggleMaximize && (
            <Tooltip label={chrome.maximized ? t('note.restoreSize') : t('note.fullScreen')} openDelay={400}>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label={chrome.maximized ? t('note.restoreSize') : t('note.fullScreen')}
                onClick={chrome.onToggleMaximize}
              >
                {chrome.maximized ? <IconArrowsMinimize size={18} /> : <IconArrowsMaximize size={18} />}
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={isEditing ? t('common.close') : t('note.closeHint')} openDelay={400}>
            <ActionIcon variant="subtle" color="gray" aria-label={t('common.close')} onClick={chrome.onClose}>
              <IconX size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <Group gap="sm" wrap="nowrap" mb="sm">
        {/* Icon and colour can be picked once the note exists. */}
        <NoteIconPicker note={note} readOnly={!isEditing || draft.isNew} />
        <TextInput
          variant="unstyled"
          placeholder={t('common.name')}
          aria-label={t('common.name')}
          maxLength={300}
          readOnly={!isEditing}
          // The dialog focuses the element marked with data-autofocus (else its first button).
          data-autofocus={(isEditing && draft.isNew && type?.focusTitleOnCreate !== false) || undefined}
          value={draft.title}
          onChange={(e) => draft.edit({ title: e.currentTarget.value })}
          style={{ flex: 1 }}
          styles={{ input: { fontSize: 'var(--mantine-h2-font-size)', fontWeight: 700, height: 'auto', lineHeight: 1.3 } }}
        />
      </Group>

      {!readOnly && (lookingUp || (draft.missing && (draft.status === 'new' || draft.status === 'incomplete'))) && (
        <Text size="xs" mb="sm" mt={-6} c={draft.status === 'incomplete' && !lookingUp ? 'orange' : 'dimmed'}>
          {lookingUp ? t('note.lookingUp') : t(`note.missing.${draft.missing}.toSave`)}
        </Text>
      )}

      {(note.permission !== 'owner' || note.shareCount > 0 || note.updatedByName) && (
        <Group mb="sm" mt={-6}>
          <SharingBadge
            permission={note.permission}
            ownerName={note.ownerName}
            shareCount={note.shareCount}
            onManage={() => actions.share({ kind: 'note', id: note.id, name: draft.title || t('common.untitled') })}
          />
          {note.updatedByName && (
            <Text size="xs" c="dimmed">
              {t('note.lastEditedBy', { name: note.updatedByName, time: relativeTime(note.updatedAt) })}
            </Text>
          )}
        </Group>
      )}

      {note.readOnlyReason && (
        <Alert color="yellow" icon={<IconAlertTriangle size={18} />} mb="sm">
          {t(`note.readOnly.${note.readOnlyReason}`)}
        </Alert>
      )}

      <Box style={{ display: 'flex', flexDirection: 'column', ...(chrome.fill && { flex: 1, minHeight: 0, overflow: 'auto' }) }}>
        {type && note.readOnlyReason !== 'unknown-type' && note.readOnlyReason !== 'invalid-content' ? (
          <Suspense
            fallback={
              <Center py="xl">
                <Loader size="sm" />
              </Center>
            }
          >
            <type.Editor
              noteId={note.id}
              meta={note.meta}
              refreshMeta={() => refreshMeta.mutate(note.id, { onError: notifyError })}
              autoRefresh={
                draft.isNew
                  ? undefined
                  : {
                      hours: note.refreshHours,
                      onChange: readOnly ? undefined : (refreshHours) => patch.mutate({ id: note.id, refreshHours }, { onError: notifyError }),
                    }
              }
              uploadFile={uploadFile}
              value={draft.content}
              onChange={(content: unknown) => draft.edit({ content })}
              readOnly={!isEditing}
              viewMode={!readOnly && !isEditing}
              colorScheme={scheme}
            />
          </Suspense>
        ) : (
          <Code block>{JSON.stringify(note.content, null, 2)}</Code>
        )}
      </Box>

      <Modal
        opened={draft.conflict !== null}
        onClose={() => {}}
        withCloseButton={false}
        closeOnClickOutside={false}
        closeOnEscape={false}
        title={
          <Group gap="xs">
            <IconAlertTriangle size={20} color="var(--mantine-color-orange-6)" />
            <Text fw={600}>{t('note.conflict.title')}</Text>
          </Group>
        }
      >
        <Stack>
          <Text size="sm">
            {draft.conflict &&
              t(draft.conflict.updatedByName ? 'note.conflict.textBy' : 'note.conflict.text', {
                name: draft.conflict.updatedByName,
                time: relativeTime(draft.conflict.updatedAt),
              })}
          </Text>
          <Stack gap="xs">
            <Button onClick={draft.resolve.overwrite}>{t('note.conflict.keepMine')}</Button>
            <Button variant="light" onClick={saveMineAsCopy} loading={createNote.isPending}>
              {t('note.conflict.keepBoth')}
            </Button>
            <Button variant="default" color="red" onClick={draft.resolve.discard}>
              {t('note.conflict.discard')}
            </Button>
          </Stack>
        </Stack>
      </Modal>
    </Box>
  );
}

function SaveIndicator({ status, missing, updatedAt }: { status: SaveStatus; missing?: Missing; updatedAt: string }) {
  const { t } = useTranslation();
  const map: Record<SaveStatus, { color: string; icon?: React.ReactNode }> = {
    new: { color: 'dimmed' },
    incomplete: { color: 'orange', icon: <IconAlertTriangle size={14} /> },
    saved: { color: 'dimmed', icon: <IconCheck size={14} /> },
    dirty: { color: 'dimmed' },
    saving: { color: 'dimmed', icon: <IconCloudUpload size={14} /> },
    error: { color: 'red', icon: <IconAlertTriangle size={14} /> },
    conflict: { color: 'orange', icon: <IconAlertTriangle size={14} /> },
    gone: { color: 'red', icon: <IconAlertTriangle size={14} /> },
  };
  const s = map[status];
  return (
    <Tooltip label={t('note.lastSaved', { date: fullDate(updatedAt) })} openDelay={400}>
      <Group gap={4} wrap="nowrap" c={s.color} style={{ fontSize: 'var(--mantine-font-size-xs)', whiteSpace: 'nowrap' }}>
        {s.icon}
        {status === 'incomplete' && missing ? t(`note.missing.${missing}.status`) : t(`note.status.${status}`)}
      </Group>
    </Tooltip>
  );
}
