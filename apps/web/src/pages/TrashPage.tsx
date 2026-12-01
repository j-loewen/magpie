import { Button, Center, Group, Loader, Paper, Stack, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconFolder, IconTrash, IconTrashX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useTrash, useTrashActions } from '../data';
import { NoteTypeIcon } from '../components/notes-ui';
import { StatusBar, StatusText } from '../components/StatusBar';
import { fullDate, noteTitle, relativeTime } from '../lib/format';
import { notifyError, notifyOk } from '../lib/notify';

export function TrashPage() {
  const { t } = useTranslation();
  const trash = useTrash();
  const { restore, purge, empty } = useTrashActions();

  const items = [
    ...(trash.data?.folders ?? []).map((f) => ({
      kind: 'folder' as const,
      id: f.id,
      name: f.name,
      deletedAt: f.deletedAt,
      detail: [
        f.folderCount > 0 && t('trash.subfolders', { count: f.folderCount }),
        t('trash.notes', { count: f.noteCount }),
      ]
        .filter(Boolean)
        .join(', '),
      type: null,
    })),
    ...(trash.data?.notes ?? []).map((n) => ({
      kind: 'note' as const,
      id: n.id,
      name: noteTitle(n.title),
      deletedAt: n.deletedAt,
      detail: null,
      type: n.type,
    })),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  const confirmPurge = (item: (typeof items)[number]) => {
    if (window.confirm(t('trash.confirmDelete', { name: item.name }))) {
      purge.mutate({ kind: item.kind, id: item.id }, { onError: notifyError });
    }
  };
  const confirmEmpty = () => {
    if (window.confirm(t('trash.confirmEmpty'))) {
      empty.mutate(undefined, { onSuccess: () => notifyOk(t('trash.emptied')), onError: notifyError });
    }
  };

  return (
    <Stack>
      {trash.data && (
        <StatusBar>
          <StatusText>{t('trash.count', { count: items.length })}</StatusText>
          <StatusText>{t('trash.deletedAfter', { count: trash.data.retentionDays })}</StatusText>
        </StatusBar>
      )}
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>{t('nav.trash')}</Title>
          {trash.data && (
            <Text size="sm" c="dimmed">
              {t('trash.hint', { count: trash.data.retentionDays })}
            </Text>
          )}
        </div>
        {items.length > 0 && (
          <Button color="red" variant="light" leftSection={<IconTrashX size={16} />} onClick={confirmEmpty} loading={empty.isPending}>
            {t('trash.emptyTrash')}
          </Button>
        )}
      </Group>

      {trash.isPending ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : items.length === 0 ? (
        <Center py={60}>
          <Stack align="center" gap="xs">
            <ThemeIcon size={56} radius="xl" variant="light" color="gray">
              <IconTrash size={30} />
            </ThemeIcon>
            <Text c="dimmed">{t('trash.none')}</Text>
          </Stack>
        </Center>
      ) : (
        <Paper withBorder radius="md">
          {items.map((item, i) => (
            <Group
              key={`${item.kind}-${item.id}`}
              wrap="nowrap"
              gap="sm"
              px="sm"
              py={10}
              style={{ borderTop: i ? '1px solid var(--mantine-color-default-border)' : undefined }}
            >
              {item.type ? (
                <NoteTypeIcon type={item.type} size={28} />
              ) : (
                <ThemeIcon variant="light" color="yellow" size={28} radius="md">
                  <IconFolder size={17} />
                </ThemeIcon>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate="end">
                  {item.name}
                </Text>
                <Tooltip label={fullDate(item.deletedAt)} openDelay={400}>
                  <Text size="xs" c="dimmed" w="fit-content">
                    {item.detail ? `${item.detail} · ` : ''}
                    {t('trash.deleted', { time: relativeTime(item.deletedAt) })}
                  </Text>
                </Tooltip>
              </div>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconArrowBackUp size={14} />}
                onClick={() =>
                  restore.mutate(
                    { kind: item.kind, id: item.id },
                    { onSuccess: () => notifyOk(t('trash.restored', { name: item.name })), onError: notifyError },
                  )
                }
              >
                {t('trash.restore')}
              </Button>
              <Tooltip label={t('trash.deletePermanently')}>
                <Button size="xs" variant="subtle" color="red" px={8} onClick={() => confirmPurge(item)} aria-label={t('trash.deletePermanently')}>
                  <IconTrashX size={16} />
                </Button>
              </Tooltip>
            </Group>
          ))}
        </Paper>
      )}
    </Stack>
  );
}
