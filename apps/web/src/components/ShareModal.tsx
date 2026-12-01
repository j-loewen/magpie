import { useState } from 'react';
import { ActionIcon, Avatar, Button, Group, Loader, Modal, Select, Stack, Text, Tooltip } from '@mantine/core';
import { IconUserPlus, IconX } from '@tabler/icons-react';
import type { SharePermission } from '@notes/shared';
import { useShareActions, useShares, useUsers } from '../data';
import { useTranslation } from 'react-i18next';
import { notifyError } from '../lib/notify';

export interface ShareTarget {
  kind: 'folder' | 'note';
  id: string;
  name: string;
}

/** Owner's dialog: who has access, add people, change or remove their permission. */
export function ShareModal({ target, onClose }: { target: ShareTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal opened={target !== null} onClose={onClose} title={target ? t('share.title', { name: target.name }) : ''} size="md">
      {target && <ShareBody key={`${target.kind}-${target.id}`} target={target} />}
    </Modal>
  );
}

function ShareBody({ target }: { target: ShareTarget }) {
  const { t } = useTranslation();
  const permissions = [
    { value: 'view', label: t('permissions.canView') },
    { value: 'edit', label: t('permissions.edit') },
  ];
  const users = useUsers();
  const shares = useShares(target.kind, target.id);
  const { share, unshare } = useShareActions(target.kind, target.id);
  const [userId, setUserId] = useState<string | null>(null);
  const [permission, setPermission] = useState<SharePermission>('view');

  const sharedIds = new Set(shares.data?.map((s) => s.user.id));
  const candidates = (users.data ?? [])
    .filter((u) => !sharedIds.has(u.id))
    .map((u) => ({ value: u.id, label: u.displayName === u.username ? u.username : `${u.displayName} (@${u.username})` }));

  const add = () => {
    if (!userId) return;
    share.mutate({ userId, permission }, { onSuccess: () => setUserId(null), onError: notifyError });
  };

  return (
    <Stack>
      <Text size="sm" c="dimmed">
        {target.kind === 'folder' ? t('share.folderHint') : t('share.noteHint')}
      </Text>

      <Group gap="xs" align="flex-end" wrap="nowrap">
        <Select
          style={{ flex: 1 }}
          label={t('share.add')}
          placeholder={candidates.length ? t('share.choose') : users.isPending ? t('common.loading') : t('share.noUsers')}
          data={candidates}
          value={userId}
          onChange={setUserId}
          searchable
          nothingFoundMessage={t('share.noMatch')}
          disabled={candidates.length === 0}
          comboboxProps={{ withinPortal: false }}
        />
        <Select
          w={120}
          data={permissions}
          value={permission}
          onChange={(v) => v && setPermission(v as SharePermission)}
          allowDeselect={false}
          aria-label={t('share.permission')}
          comboboxProps={{ withinPortal: false }}
        />
        <Button leftSection={<IconUserPlus size={16} />} onClick={add} disabled={!userId} loading={share.isPending}>
          {t('share.submit')}
        </Button>
      </Group>

      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t('share.people')}
        </Text>
        {shares.isPending ? (
          <Loader size="sm" />
        ) : shares.data?.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('share.none')}
          </Text>
        ) : (
          shares.data?.map((s) => (
            <Group key={s.user.id} gap="sm" wrap="nowrap">
              <Avatar size={30} radius="xl" color="initials" name={s.user.displayName} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>
                  {s.user.displayName}
                </Text>
                <Text size="xs" c="dimmed" truncate>
                  @{s.user.username}
                </Text>
              </div>
              <Select
                w={120}
                size="xs"
                data={permissions}
                value={s.permission}
                allowDeselect={false}
                aria-label={t('share.permissionFor', { name: s.user.username })}
                onChange={(v) => v && share.mutate({ userId: s.user.id, permission: v as SharePermission }, { onError: notifyError })}
                comboboxProps={{ withinPortal: false }}
              />
              <Tooltip label={t('share.stop')}>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={t('share.stopWith', { name: s.user.username })}
                  onClick={() => unshare.mutate(s.user.id, { onError: notifyError })}
                >
                  <IconX size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ))
        )}
      </Stack>
    </Stack>
  );
}
