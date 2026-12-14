import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { Alert, Button, Group, Paper, Progress, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { StoredFileDto } from '@notes/shared';
import { baseFileName, type FileContent } from '@notes/note-types';
import { errorMessage, newId, uploadWithProgress } from '../api';
import { useCreateNote } from '../data';
import { fileSize } from '../lib/format';
import { notifyOk } from '../lib/notify';
import { appShare, appShareOpened, postToApp, takeAppShareFiles } from '../lib/shell';
import { planShare, type ShareRouteSearch } from '../lib/share';

export type { ShareRouteSearch };

/**
 * What the share sheet of another app sent (share_target in the web app manifest). The service
 * worker receives it (public/sw.js): text and links arrive in the address, files wait in its
 * cache (`inbox`). The Android app (clients/android) receives shares itself and hands over both.
 */
export function ShareTargetPage({ shared }: { shared: ShareRouteSearch }) {
  const fromApp = shared.inbox ? appShare(shared.inbox) : undefined;
  useEffect(() => {
    if (fromApp) appShareOpened(fromApp.id);
  }, [fromApp]);
  if (fromApp && !fromApp.files.length) {
    if (fromApp.failed) return <ShareProblem text="shareTarget.failed" appShareId={fromApp.id} />;
    return <SharedText shared={{ title: fromApp.title, text: fromApp.text }} appShareId={fromApp.id} />;
  }
  if (fromApp) return <SharedFiles inbox={fromApp.id} shared={{ title: fromApp.title, text: fromApp.text }} />;
  if (shared.inbox) return <SharedFiles inbox={shared.inbox} shared={shared} />;
  if (shared.failed) return <ShareProblem text="shareTarget.failed" />;
  return <SharedText shared={shared} />;
}

/** A link or text: a new note in Home, open in the dialog, that saves as soon as it has a name. */
function SharedText({ shared, appShareId }: { shared: ShareRouteSearch; appShareId?: string }) {
  const plan = planShare(shared);
  useAppShareTaken(appShareId);
  const [noteId] = useState(newId);
  if (!plan.url && !plan.text && !plan.title) return <Navigate to="/" replace />;
  const { type, ...rest } = plan;
  const fields = Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
  // Replace, so going back does not land here (and start another note) again.
  return <Navigate to="/" search={{ note: noteId, new: type, ...fields }} replace />;
}

function ShareProblem({ text, appShareId }: { text: 'shareTarget.failed' | 'shareTarget.missing'; appShareId?: string }) {
  useAppShareTaken(appShareId);
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Stack maw={600}>
      <Title order={2}>{t('shareTarget.title')}</Title>
      <Alert color="yellow" icon={<IconAlertTriangle size={18} />}>
        {t(text)}
      </Alert>
      <Group>
        <Button variant="light" onClick={() => void navigate({ to: '/', replace: true })}>
          {t('shareTarget.goHome')}
        </Button>
      </Group>
    </Stack>
  );
}

/** Tells the Android app that it can forget a share without files. */
function useAppShareTaken(id: string | undefined) {
  useEffect(() => {
    if (id) postToApp({ type: 'shareTaken', id });
  }, [id]);
}

/** Same name as in public/sw.js. */
const SHARE_INBOX = 'magpie-share-inbox';

/** The files the service worker (or the Android app) kept for this share; taken out of there, so a share is saved once. */
const pickedUp = new Map<string, Promise<File[] | null>>();
function takeFromInbox(id: string): Promise<File[] | null> {
  let files = pickedUp.get(id);
  if (!files) {
    files = (async () => {
      const fromApp = appShare(id);
      if (fromApp) return takeAppShareFiles(fromApp);
      if (typeof caches === 'undefined') return null;
      const inbox = await caches.open(SHARE_INBOX);
      const key = `/share-inbox/${encodeURIComponent(id)}`;
      const res = await inbox.match(key);
      if (!res) return null;
      const form = await res.formData();
      await inbox.delete(key);
      return form.getAll('files').filter((f): f is File => typeof f !== 'string');
    })().catch(() => null);
    // Survives React's double start of effects in development.
    pickedUp.set(id, files);
  }
  return files;
}

type Item = { name: string; size: number; progress: number; status: 'waiting' | 'uploading' | 'done' | 'failed'; error?: string; noteId?: string };

/** Each shared file becomes a File note in Home. One file opens its note; several show a message. */
function SharedFiles({ inbox, shared }: { inbox: string; shared: ShareRouteSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const createNote = useCreateNote();
  const [items, setItems] = useState<Item[] | null>(null);
  const [missing, setMissing] = useState(false);
  const failed = items?.filter((i) => i.status === 'failed').length ?? 0;
  const finished = items !== null && items.every((i) => i.status === 'done' || i.status === 'failed');

  useEffect(() => {
    // Started once per share, also when React runs the effect twice.
    if (pickedUp.has(inbox)) return;
    void (async () => {
      const files = await takeFromInbox(inbox);
      if (!files?.length) return setMissing(true);
      const list: Item[] = files.map((f) => ({ name: f.name, size: f.size, progress: 0, status: 'waiting' }));
      const update = (index: number, patch: Partial<Item>) => {
        list[index] = { ...list[index]!, ...patch };
        setItems([...list]);
      };
      setItems([...list]);
      // Text that came along (a caption, a link) goes into each note's notes.
      const description = [shared.text, shared.url].filter((v) => v?.trim()).join('\n').slice(0, 100_000);
      const sharedTitle = files.length === 1 ? shared.title?.trim() : undefined;
      for (const [index, file] of files.entries()) {
        const noteId = newId();
        update(index, { status: 'uploading' });
        try {
          const query = new URLSearchParams({ noteId, name: file.name || 'file', ...(file.type && { type: file.type }) });
          const stored = await uploadWithProgress<StoredFileDto>(`/api/files?${query}`, file, (progress) => update(index, { progress }));
          const content: FileContent = { file: stored, description };
          await createNote.mutateAsync({
            id: noteId,
            type: 'file',
            title: (sharedTitle || baseFileName(stored.name) || stored.name).slice(0, 300),
            content,
          });
          update(index, { status: 'done', progress: 1, noteId });
        } catch (err) {
          update(index, { status: 'failed', error: errorMessage(err) });
        }
      }
      const saved = list.filter((i) => i.status === 'done');
      if (saved.length !== list.length) return;
      if (saved.length === 1) void navigate({ to: '/', search: { note: saved[0]!.noteId }, replace: true });
      else {
        notifyOk(t('shareTarget.saved', { count: saved.length }));
        void navigate({ to: '/', replace: true });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox]);

  if (missing) return <ShareProblem text="shareTarget.missing" />;
  return (
    <Stack maw={600}>
      <Title order={2}>{t('shareTarget.title')}</Title>
      {items && (
        <Paper withBorder radius="md" p="md">
          <Stack gap="md">
            {items.map((item, i) => (
              <Stack key={i} gap={4}>
                <Group gap="xs" wrap="nowrap" justify="space-between">
                  <Text size="sm" truncate="end" style={{ flex: 1, minWidth: 0 }} title={item.name}>
                    {item.name}
                  </Text>
                  <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                    {fileSize(item.size)}
                  </Text>
                  {item.status === 'done' && <IconCheck size={16} color="var(--mantine-color-green-filled)" />}
                  {item.status === 'failed' && <IconAlertTriangle size={16} color="var(--mantine-color-red-filled)" />}
                </Group>
                {item.status === 'failed' ? (
                  <Text size="xs" c="red">
                    {item.error}
                  </Text>
                ) : (
                  <Progress size="sm" value={item.progress * 100} animated={item.status === 'uploading' && item.progress >= 1} />
                )}
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}
      {finished && failed > 0 && (
        <>
          <Text size="sm" c="dimmed">
            {t('shareTarget.someFailed', { count: failed })}
          </Text>
          <Group>
            <Button variant="light" onClick={() => void navigate({ to: '/', replace: true })}>
              {t('shareTarget.goHome')}
            </Button>
          </Group>
        </>
      )}
    </Stack>
  );
}
