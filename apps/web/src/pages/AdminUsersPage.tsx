import { useState, type FormEvent } from 'react';
import { Navigate } from '@tanstack/react-router';
import { ActionIcon, Badge, Button, Group, Menu, Modal, PasswordInput, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDots, IconKey, IconPlus, IconShield, IconShieldOff, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AdminCreateUserInput, AdminUpdateUserInput, Role, UserDto } from '@notes/shared';
import { api, errorMessage } from '../api';
import { useMe } from '../auth';
import i18n from '../i18n';
import { shortDate } from '../lib/format';

const usersKey = ['admin', 'users'] as const;
const notifyError = (err: unknown) => notifications.show({ color: 'red', title: i18n.t('errors.error'), message: errorMessage(err) });

export function AdminUsersPage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: usersKey, queryFn: () => api<UserDto[]>('/api/admin/users'), enabled: me?.role === 'admin' });
  const [createOpen, setCreateOpen] = useState(false);
  const [resetFor, setResetFor] = useState<UserDto | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: usersKey });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: AdminUpdateUserInput }) =>
      api<UserDto>(`/api/admin/users/${id}`, 'PATCH', patch),
    onSuccess: (user) => {
      void refresh();
      // Demoting yourself removes access to this page.
      if (user.id === me?.id) void qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: notifyError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<void>(`/api/admin/users/${id}`, 'DELETE'),
    onSuccess: () => {
      void refresh();
      notifications.show({ message: t('users.deleted') });
    },
    onError: notifyError,
  });

  if (me && me.role !== 'admin') return <Navigate to="/" />;

  const setRole = (user: UserDto, role: Role) => update.mutate({ id: user.id, patch: { role } });
  const confirmDelete = (user: UserDto) => {
    if (window.confirm(t('users.confirmDelete', { name: user.username }))) remove.mutate(user.id);
  };

  return (
    <Stack>
      <Group justify="space-between">
        <div>
          <Title order={2}>{t('nav.users')}</Title>
          <Text size="sm" c="dimmed">
            {t('users.hint')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setCreateOpen(true)}>
          {t('users.new')}
        </Button>
      </Group>

      <Table.ScrollContainer minWidth={520}>
        <Table verticalSpacing="sm" highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('users.user')}</Table.Th>
              <Table.Th>{t('users.role')}</Table.Th>
              <Table.Th>{t('users.created')}</Table.Th>
              <Table.Th w={48} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {users.data?.map((user) => (
              <Table.Tr key={user.id}>
                <Table.Td>
                  <Text size="sm" fw={500}>
                    {user.displayName} {user.id === me?.id && <Text span c="dimmed" size="xs">{t('users.you')}</Text>}
                  </Text>
                  <Text size="xs" c="dimmed">
                    @{user.username}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge variant="light" color={user.role === 'admin' ? 'grape' : 'gray'}>
                    {t(`users.roles.${user.role}`)}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{shortDate(user.createdAt)}</Text>
                </Table.Td>
                <Table.Td>
                  <Menu position="bottom-end">
                    <Menu.Target>
                      <ActionIcon variant="subtle" color="gray" aria-label={t('users.actionsFor', { name: user.username })}>
                        <IconDots size={16} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {user.role === 'user' ? (
                        <Menu.Item leftSection={<IconShield size={16} />} onClick={() => setRole(user, 'admin')}>
                          {t('users.makeAdmin')}
                        </Menu.Item>
                      ) : (
                        <Menu.Item leftSection={<IconShieldOff size={16} />} onClick={() => setRole(user, 'user')}>
                          {t('users.removeAdmin')}
                        </Menu.Item>
                      )}
                      <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setResetFor(user)}>
                        {t('users.resetPassword')}
                      </Menu.Item>
                      {user.id !== me?.id && (
                        <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => confirmDelete(user)}>
                          {t('common.delete')}
                        </Menu.Item>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <CreateUserModal opened={createOpen} onClose={() => setCreateOpen(false)} onCreated={refresh} />
      <ResetPasswordModal user={resetFor} onClose={() => setResetFor(null)} />
    </Stack>
  );
}

function CreateUserModal({ opened, onClose, onCreated }: { opened: boolean; onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation();
  const [form, setForm] = useState<AdminCreateUserInput>({ username: '', password: '', displayName: '', role: 'user' });
  const create = useMutation({
    mutationFn: () => api<UserDto>('/api/admin/users', 'POST', { ...form, displayName: form.displayName || undefined }),
    onSuccess: (user) => {
      notifications.show({ message: t('users.createdUser', { name: user.username }) });
      setForm({ username: '', password: '', displayName: '', role: 'user' });
      onCreated();
      onClose();
    },
    onError: notifyError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('users.new')}>
      <form onSubmit={submit}>
        <Stack>
          <TextInput label={t('auth.username')} required minLength={3} maxLength={32} value={form.username} onChange={(e) => setForm({ ...form, username: e.currentTarget.value })} />
          <TextInput label={t('auth.displayName')} placeholder={t('auth.optional')} maxLength={64} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.currentTarget.value })} />
          <PasswordInput label={t('users.initialPassword')} description={t('auth.passwordHint')} required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.currentTarget.value })} />
          <Select label={t('users.role')} data={(['user', 'admin'] as const).map((value) => ({ value, label: t(`users.roles.${value}`) }))} value={form.role} allowDeselect={false} onChange={(v) => setForm({ ...form, role: (v as Role) ?? 'user' })} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending}>
              {t('common.create')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: UserDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const reset = useMutation({
    mutationFn: () => api<UserDto>(`/api/admin/users/${user!.id}`, 'PATCH', { password }),
    onSuccess: () => {
      notifications.show({ message: t('users.passwordReset', { name: user?.username }) });
      setPassword('');
      onClose();
    },
    onError: notifyError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    reset.mutate();
  };
  return (
    <Modal opened={user !== null} onClose={onClose} title={t('users.resetPasswordFor', { name: user?.username ?? '' })}>
      <form onSubmit={submit}>
        <Stack>
          <PasswordInput label={t('auth.newPassword')} description={t('auth.passwordHint')} required minLength={8} autoFocus value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={reset.isPending}>
              {t('users.resetPassword')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
