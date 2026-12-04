import { Group, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { FileNoteMetaDto } from '@notes/shared';
import type { NoteCardProps } from '../editor-kit/types';
import { fileIcon, formatBytes } from './format';

export const fileMeta = (meta: unknown) => meta as FileNoteMetaDto | undefined;

/** Card body for File notes: the file's name and size (pictures also show as the card image). */
export function FileCardBody({ meta }: NoteCardProps) {
  const { t } = useTranslation();
  const m = fileMeta(meta);
  if (!m) {
    return (
      <Text size="xs" c="dimmed" mt={6}>
        {t('noteTypes.file.noFile')}
      </Text>
    );
  }
  const Icon = fileIcon(m.mime);
  return (
    <Group gap={6} wrap="nowrap" mt={6}>
      <Icon size={14} stroke={1.6} color="var(--mantine-color-dimmed)" style={{ flexShrink: 0 }} />
      <Text size="xs" c="dimmed" truncate="end" style={{ flex: 1, minWidth: 0 }} title={m.name}>
        {m.name}
      </Text>
      <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
        {formatBytes(m.size)}
      </Text>
    </Group>
  );
}
