import { useRef, useState, type DragEvent } from 'react';
import { ActionIcon, Alert, Anchor, Box, Button, FileButton, Group, Image, Paper, Progress, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconDownload, IconExternalLink, IconReplace, IconUpload } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { filePreview, fileUrl, type StoredFileDto } from '@notes/shared';
import type { NoteEditorProps } from '../editor-kit/types';
import type { FileContent } from './index';
import { fileIcon, formatBytes } from './format';

export default function FileEditor({ value, onChange, readOnly, uploadFile }: NoteEditorProps<FileContent>) {
  const { t } = useTranslation();
  const [upload, setUpload] = useState<{ name: string; progress: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The upload can take a while; the notes typed meanwhile must not be lost when it finishes.
  const latest = useRef(value);
  latest.current = value;
  const canUpload = !readOnly && Boolean(uploadFile) && upload === null;

  const choose = async (file: File | null) => {
    if (!file || !uploadFile || upload) return;
    setError(null);
    setUpload({ name: file.name, progress: 0 });
    try {
      const stored = await uploadFile(file, (progress) => setUpload({ name: file.name, progress }));
      onChange({ ...latest.current, file: stored });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpload(null);
    }
  };

  return (
    <Stack gap="md" maw={900} pb="xl">
      {value.file ? (
        <FileView file={value.file} onReplace={canUpload ? choose : undefined} />
      ) : readOnly ? (
        <Text c="dimmed" fs="italic">
          {t('noteTypes.file.noFile')}
        </Text>
      ) : (
        upload === null && <DropArea onFile={choose} disabled={!canUpload} />
      )}

      {upload && (
        <Paper withBorder radius="md" p="md">
          <Text size="sm" mb={6} truncate="end">
            {t('noteTypes.file.uploading', { name: upload.name })}
          </Text>
          <Progress value={upload.progress * 100} animated={upload.progress >= 1} />
        </Paper>
      )}

      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={18} />} title={t('noteTypes.file.uploadFailed')} withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {(!readOnly || value.description.trim()) && (
        <Textarea
          label={t('noteTypes.file.notes')}
          placeholder={readOnly ? '' : t('noteTypes.file.notesPlaceholder')}
          autosize
          minRows={readOnly ? 1 : 3}
          readOnly={readOnly}
          value={value.description}
          onChange={(e) => onChange({ ...value, description: e.currentTarget.value })}
        />
      )}
    </Stack>
  );
}

/** Where a new note gets its file: dropped on it, or picked with the button. */
function DropArea({ onFile, disabled }: { onFile: (file: File) => void; disabled: boolean }) {
  const { t } = useTranslation();
  const [over, setOver] = useState(false);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return (
    <Paper
      withBorder
      radius="md"
      p="xl"
      style={{
        borderStyle: 'dashed',
        borderWidth: 2,
        borderColor: over ? 'var(--mantine-primary-color-filled)' : undefined,
        background: over ? 'var(--mantine-primary-color-light)' : undefined,
      }}
      onDragOver={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) onFile(file);
      }}
    >
      <Stack align="center" gap="sm">
        <IconUpload size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />
        <Text size="sm" c="dimmed" ta="center">
          {t('noteTypes.file.drop')}
        </Text>
        <FileButton onChange={(file) => file && onFile(file)} disabled={disabled}>
          {(props) => (
            // Dialogs move focus to the element marked with data-autofocus.
            <Button {...props} variant="light" leftSection={<IconUpload size={16} />} data-autofocus>
              {t('noteTypes.file.choose')}
            </Button>
          )}
        </FileButton>
      </Stack>
    </Paper>
  );
}

function FileView({ file, onReplace }: { file: StoredFileDto; onReplace?: (file: File) => void }) {
  const { t } = useTranslation();
  const preview = filePreview(file.mime);
  const url = fileUrl(file.id);
  const Icon = fileIcon(file.mime);
  return (
    <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
      {preview === 'image' && (
        <Box style={{ background: 'var(--mantine-color-default-hover)' }}>
          <Image src={url} alt={file.name} mah={480} fit="contain" />
        </Box>
      )}
      {preview === 'video' && (
        // Keyed by file: a replaced file starts its own player.
        <video key={file.id} src={url} controls preload="metadata" style={{ display: 'block', width: '100%', maxHeight: 480, background: 'black' }} />
      )}
      <Stack gap="sm" p="md">
        {preview === 'audio' && <audio key={file.id} src={url} controls preload="metadata" style={{ width: '100%' }} />}
        <Group gap="sm" wrap="nowrap">
          <Icon size={28} stroke={1.5} style={{ flexShrink: 0 }} color="var(--mantine-color-dimmed)" />
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text fw={600} truncate="end" title={file.name}>
              {file.name}
            </Text>
            <Text size="xs" c="dimmed" truncate="end">
              {formatBytes(file.size)} · {file.mime}
            </Text>
          </Box>
          {preview && (
            <Tooltip label={t('noteTypes.file.open')}>
              <ActionIcon component="a" href={url} target="_blank" rel="noopener noreferrer" size={36} variant="default" aria-label={t('noteTypes.file.open')}>
                <IconExternalLink size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={t('noteTypes.file.download')}>
            <ActionIcon component="a" href={fileUrl(file.id, true)} download={file.name} size={36} variant="light" aria-label={t('noteTypes.file.download')}>
              <IconDownload size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {onReplace && (
          <Group gap="xs">
            <FileButton onChange={(f) => f && onReplace(f)}>
              {(props) => (
                <Anchor component="button" type="button" size="sm" {...props}>
                  <Group gap={4} wrap="nowrap">
                    <IconReplace size={14} />
                    {t('noteTypes.file.replace')}
                  </Group>
                </Anchor>
              )}
            </FileButton>
          </Group>
        )}
      </Stack>
    </Paper>
  );
}
