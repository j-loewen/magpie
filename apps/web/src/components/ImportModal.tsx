import { useEffect, useState, type DragEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  FileButton,
  Group,
  List,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconFileImport, IconUpload, IconX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { IMPORT_MAX_BYTES, type ImportResultDto } from '@notes/shared';
import { translateError } from '@notes/note-types/client';
import { errorMessage } from '../api';
import { useFolderIndex, useImport } from '../data';
import { fileSize } from '../lib/format';

export interface ImportTarget {
  folderId: string | null;
  /** Files dropped onto a folder: shown ready to import. */
  files?: File[];
}

interface Outcome {
  file: File;
  result?: ImportResultDto;
  error?: string;
}

export function ImportModal({ target, onClose }: { target: ImportTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const index = useFolderIndex();
  const navigate = useNavigate();
  const importFile = useImport();
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState(true);
  const [running, setRunning] = useState<number | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    if (!target) return;
    setFiles(target.files ?? []);
    setOutcomes(null);
    setRunning(null);
  }, [target]);

  const folderName = target?.folderId ? (index.byId.get(target.folderId)?.name ?? t('import.folder')) : t('nav.home');
  const addFiles = (more: File[]) =>
    setFiles((current) => [...current, ...more.filter((f) => !current.some((c) => c.name === f.name && c.size === f.size))]);
  const tooBig = files.filter((f) => f.size > IMPORT_MAX_BYTES);

  const start = async () => {
    if (!target) return;
    const done: Outcome[] = [];
    for (const [i, file] of files.entries()) {
      setRunning(i);
      try {
        done.push({ file, result: await importFile.mutateAsync({ file, folderId: target.folderId, previews }) });
      } catch (err) {
        done.push({ file, error: errorMessage(err) });
      }
    }
    setRunning(null);
    setOutcomes(done);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    addFiles([...e.dataTransfer.files]);
  };

  const busy = running !== null;
  const opened = target !== null;
  const firstFolder = outcomes?.find((o) => o.result?.folderId)?.result?.folderId;

  return (
    <Modal opened={opened} onClose={busy ? () => {} : onClose} title={t('import.title', { name: folderName })} size="lg" closeOnClickOutside={!busy}>
      {outcomes ? (
        <Stack>
          {outcomes.map((o) => (
            <Paper key={o.file.name} withBorder p="sm" radius="md">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <ThemeIcon variant="light" color={o.error ? 'red' : o.result?.skippedCount ? 'yellow' : 'teal'} radius="xl">
                  {o.error ? <IconX size={16} /> : o.result?.skippedCount ? <IconAlertTriangle size={16} /> : <IconCheck size={16} />}
                </ThemeIcon>
                <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
                  <Text fw={500} size="sm" style={{ overflowWrap: 'anywhere' }}>
                    {o.file.name}
                  </Text>
                  {o.error ? (
                    <Text size="sm" c="red">
                      {o.error}
                    </Text>
                  ) : (
                    o.result && (
                      <>
                        <Text size="sm" c="dimmed">
                          {t('import.notes', { count: o.result.notes })}
                          {o.result.folders > 0 && `, ${t('import.folders', { count: o.result.folders })}`}
                          {o.result.skippedCount > 0 && ` · ${t('import.skipped', { count: o.result.skippedCount })}`}
                        </Text>
                        {o.result.skipped.length > 0 && (
                          <ScrollArea.Autosize mah={140}>
                            <List size="xs" c="dimmed" spacing={2}>
                              {o.result.skipped.map((s, i) => (
                                <List.Item key={i} style={{ overflowWrap: 'anywhere' }}>
                                  {s.name}: {translateError(s.info, s.reason)}
                                </List.Item>
                              ))}
                              {o.result.skippedCount > o.result.skipped.length && (
                                <List.Item>{t('import.more', { count: o.result.skippedCount - o.result.skipped.length })}</List.Item>
                              )}
                            </List>
                          </ScrollArea.Autosize>
                        )}
                      </>
                    )
                  )}
                </Stack>
              </Group>
            </Paper>
          ))}
          {previews && outcomes.some((o) => o.result?.notes) && (
            <Text size="xs" c="dimmed">
              {t('import.previewsPending')}
            </Text>
          )}
          <Group justify="flex-end">
            {firstFolder && (
              <Button
                variant="default"
                onClick={() => {
                  onClose();
                  void navigate({ to: '/f/$folderId', params: { folderId: firstFolder } });
                }}
              >
                {t('import.openFolder')}
              </Button>
            )}
            <Button onClick={onClose}>{t('common.done')}</Button>
          </Group>
        </Stack>
      ) : (
        <Stack>
          <Paper
            withBorder
            radius="md"
            p="lg"
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            style={{
              borderStyle: 'dashed',
              borderWidth: 2,
              borderColor: dragOver ? 'var(--mantine-primary-color-filled)' : undefined,
              background: dragOver ? 'var(--mantine-primary-color-light)' : undefined,
            }}
          >
            <Stack align="center" gap="xs">
              <IconUpload size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />
              <Text size="sm">{t('import.drop')}</Text>
              <FileButton multiple onChange={addFiles} disabled={busy}>
                {(props) => (
                  <Button {...props} variant="light" size="xs">
                    {t('import.choose')}
                  </Button>
                )}
              </FileButton>
            </Stack>
          </Paper>

          <Stack gap={2}>
            <Text size="xs" c="dimmed">
              {t('import.formats.title')}
            </Text>
            <List size="xs" c="dimmed" spacing={2}>
              <List.Item>{t('import.formats.export')}</List.Item>
              <List.Item>{t('import.formats.bookmarks')}</List.Item>
              <List.Item>{t('import.formats.files')}</List.Item>
              <List.Item>{t('import.formats.other')}</List.Item>
            </List>
          </Stack>

          {files.length > 0 && (
            <Stack gap={4}>
              {files.map((f, i) => (
                <Group key={`${f.name}-${f.size}`} gap="xs" wrap="nowrap">
                  {running === i ? <Loader size={14} /> : <IconFileImport size={16} color="var(--mantine-color-dimmed)" />}
                  <Text size="sm" style={{ flex: 1, minWidth: 0 }} truncate>
                    {f.name}
                  </Text>
                  <Text size="xs" c={f.size > IMPORT_MAX_BYTES ? 'red' : 'dimmed'}>
                    {fileSize(f.size, 0)}
                  </Text>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    disabled={busy}
                    aria-label={t('import.removeFile', { name: f.name })}
                    onClick={() => setFiles(files.filter((x) => x !== f))}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                </Group>
              ))}
            </Stack>
          )}
          {tooBig.length > 0 && (
            <Alert color="red" icon={<IconAlertTriangle size={18} />}>
              {t('import.tooBig', { size: fileSize(IMPORT_MAX_BYTES, 0) })}
            </Alert>
          )}

          <Checkbox
            label={t('import.previews')}
            description={t('import.previewsHint')}
            checked={previews}
            disabled={busy}
            onChange={(e) => setPreviews(e.currentTarget.checked)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void start()} loading={busy} disabled={files.length === 0 || tooBig.length > 0}>
              {files.length > 1 ? t('import.submitFiles', { count: files.length }) : t('import.submit')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
