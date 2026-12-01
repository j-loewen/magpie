import { ActionIcon, Button, Center, Group, Loader, Paper, Stack, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconCalendarClock, IconCircleCheck, IconClock, IconClockOff, IconFileText, IconRefresh } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { displayTitle, translateError } from '@notes/note-types/client';
import { canEdit, type ScheduledLinkDto } from '@notes/shared';
import { useFolderIndex, usePatchNote, useRefreshMeta, useScheduler } from '../data';
import { NoteIcon, NoteTitleLink } from '../components/notes-ui';
import { StatusBar, StatusText } from '../components/StatusBar';
import { fullDate, relativeTime } from '../lib/format';
import { useNoteDialog } from '../lib/note-dialog';
import { notifyError, notifyOk } from '../lib/notify';

type Outcome = 'ok' | 'failed' | 'refreshing' | 'notTried';

/** How the last attempt went. A failed one has an error, also when earlier information is still shown. */
function outcomeOf({ meta, lastAttemptAt }: ScheduledLinkDto): Outcome {
  if (meta?.status === 'pending') return 'refreshing';
  if (!meta || !lastAttemptAt) return 'notTried';
  return meta.error || meta.status === 'error' ? 'failed' : 'ok';
}

/** Links that are refreshed automatically: when, how the last attempt went, and a way to stop it. */
export function SchedulerPage() {
  const { t } = useTranslation();
  const scheduler = useScheduler({ watch: true });
  const patch = usePatchNote();
  const refresh = useRefreshMeta();
  const links = scheduler.data ?? [];
  const failed = links.filter((l) => outcomeOf(l) === 'failed').length;

  const turnOff = (link: ScheduledLinkDto) =>
    patch.mutate(
      { id: link.id, refreshHours: null },
      { onSuccess: () => notifyOk(t('scheduler.turnedOff', { name: displayTitle(link) })), onError: notifyError },
    );

  return (
    <Stack>
      {scheduler.data && (
        <StatusBar>
          <StatusText>{t('scheduler.count', { count: links.length })}</StatusText>
          {failed > 0 && <StatusText>{t('scheduler.failedCount', { count: failed })}</StatusText>}
        </StatusBar>
      )}
      <div>
        <Title order={2}>{t('nav.scheduler')}</Title>
        <Text size="sm" c="dimmed">
          {t('scheduler.hint')}
        </Text>
      </div>

      {scheduler.isPending ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : links.length === 0 ? (
        <Center py={60}>
          <Stack align="center" gap="xs">
            <ThemeIcon size={56} radius="xl" variant="light" color="gray">
              <IconCalendarClock size={30} />
            </ThemeIcon>
            <Text c="dimmed">{t('scheduler.none')}</Text>
          </Stack>
        </Center>
      ) : (
        <Paper withBorder radius="md">
          {links.map((link, i) => (
            <ScheduledLinkRow
              key={link.id}
              link={link}
              first={i === 0}
              onRefresh={() => refresh.mutate(link.id, { onError: notifyError })}
              onTurnOff={() => turnOff(link)}
            />
          ))}
        </Paper>
      )}
    </Stack>
  );
}

function ScheduledLinkRow({
  link,
  first,
  onRefresh,
  onTurnOff,
}: {
  link: ScheduledLinkDto;
  first: boolean;
  onRefresh: () => void;
  onTurnOff: () => void;
}) {
  const { t } = useTranslation();
  const index = useFolderIndex();
  const dialog = useNoteDialog();
  const outcome = outcomeOf(link);
  const path = index.path(link.folderId).map((f) => f.name);
  // Due links wait for their turn: up to a minute, or longer behind others.
  const due = !link.nextAttemptAt || new Date(link.nextAttemptAt).getTime() - Date.now() < 60_000;

  return (
    // The buttons go below the text where there is no room beside it (phones).
    <Group
      gap="sm"
      px="sm"
      py={10}
      justify="flex-end"
      style={{ borderTop: first ? undefined : '1px solid var(--mantine-color-default-border)' }}
    >
      <Group gap="sm" wrap="nowrap" align="flex-start" style={{ flex: '1 1 280px', minWidth: 0 }}>
        <NoteIcon note={link} size={28} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <NoteTitleLink note={link} fw={500} size="sm" truncate="end" display="block" title={displayTitle(link)}>
            {displayTitle(link)}
          </NoteTitleLink>
          <Text size="xs" c="dimmed">
            {/* ownerName is only set for other people's notes. */}
            {[link.ownerName ? t('nav.shared') : t('nav.home'), ...path].join(' / ')}
            {link.ownerName && ` · ${t('search.sharedBy', { name: link.ownerName })}`}
          </Text>
          <Text size="xs" mt={4}>
            {t(`noteTypes.link.every.${link.refreshHours}`)}
            {outcome !== 'refreshing' && (
              <> · {due ? t('scheduler.dueNow') : t('scheduler.next', { time: relativeTime(link.nextAttemptAt!) })}</>
            )}
          </Text>
          <LastAttempt link={link} outcome={outcome} />
        </div>
      </Group>
      <Group gap={6} wrap="nowrap">
        {/* The name opens the web page; this opens the note. */}
        <Tooltip label={t('notes.open')}>
          <ActionIcon variant="subtle" color="gray" size={30} aria-label={t('notes.open')} onClick={() => dialog.open(link.id)}>
            <IconFileText size={16} />
          </ActionIcon>
        </Tooltip>
        {canEdit(link.permission) && (
          <>
            <Tooltip label={t('scheduler.refreshNow')}>
              <ActionIcon
                variant="subtle"
                color="gray"
                size={30}
                aria-label={t('scheduler.refreshNow')}
                loading={outcome === 'refreshing'}
                onClick={onRefresh}
              >
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('scheduler.turnOffHint')} openDelay={400}>
              <Button size="xs" variant="default" leftSection={<IconClockOff size={14} />} onClick={onTurnOff}>
                {t('scheduler.turnOff')}
              </Button>
            </Tooltip>
          </>
        )}
      </Group>
    </Group>
  );
}

const OUTCOME_ICONS = {
  ok: { Icon: IconCircleCheck, color: 'var(--mantine-color-green-text)' },
  failed: { Icon: IconAlertTriangle, color: 'var(--mantine-color-orange-text)' },
  refreshing: { Icon: IconRefresh, color: 'var(--mantine-color-dimmed)' },
  notTried: { Icon: IconClock, color: 'var(--mantine-color-dimmed)' },
} as const;

function LastAttempt({ link, outcome }: { link: ScheduledLinkDto; outcome: Outcome }) {
  const { t } = useTranslation();
  const { meta, lastAttemptAt } = link;
  const { Icon, color } = OUTCOME_ICONS[outcome];
  const result =
    outcome === 'failed'
      ? t('scheduler.failed', { error: translateError(meta?.errorInfo, meta?.error) })
      : outcome === 'ok'
        ? t('scheduler.ok')
        : outcome === 'refreshing'
          ? t('scheduler.refreshing')
          : t('scheduler.notTried');
  return (
    <Group gap={6} wrap="nowrap" align="flex-start" mt={2}>
      <Icon size={14} color={color} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
      <div style={{ minWidth: 0 }}>
        <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
          <Text span inherit c={color}>
            {result}
          </Text>
          {lastAttemptAt && outcome !== 'refreshing' && (
            <Tooltip label={fullDate(lastAttemptAt)} openDelay={400}>
              <Text span inherit c="dimmed">
                {' · '}
                {t('scheduler.lastAttempt', { time: relativeTime(lastAttemptAt) })}
              </Text>
            </Tooltip>
          )}
        </Text>
        {outcome === 'failed' && meta?.status === 'ok' && meta.fetchedAt && (
          <Text size="xs" c="dimmed">
            {t('scheduler.showing', { date: fullDate(meta.fetchedAt) })}
          </Text>
        )}
      </div>
    </Group>
  );
}
