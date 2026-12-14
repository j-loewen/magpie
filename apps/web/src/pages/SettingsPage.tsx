import { useEffect, useState, type FormEvent } from 'react';
import { Button, Container, Group, Modal, NativeSelect, NumberInput, Paper, PasswordInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMantineColorScheme } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { IdentityDto, PrivacyStatusDto, SsoProvider, Theme, UserDto } from '@notes/shared';
import { translateError } from '@notes/note-types/client';
import { api, errorMessage } from '../api';
import { meKey, readSsoError, startSso, useAuthStatus, useMe, useUpdatePrefs } from '../auth';
import { IconBrandGithub, IconFileExport, IconFileImport, IconKey, IconTrashX } from '@tabler/icons-react';
import type { PruneResultDto } from '@notes/shared';
import { usePruneStorage, useStorage } from '../data';
import { useActions } from '../components/Actions';
import { AppsSection } from '../components/AppsSection';
import { SecretModal, usePrivacy } from '../components/Privacy';
import i18n, { LANGUAGE_NAMES } from '../i18n';
import { fileSize } from '../lib/format';

const notifyError = (err: unknown) => notifications.show({ color: 'red', title: i18n.t('errors.error'), message: errorMessage(err) });

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={3} size="h4">
        {title}
      </Title>
      {description && (
        <Text size="sm" c="dimmed" mt={4}>
          {description}
        </Text>
      )}
      <Stack mt="md">{children}</Stack>
    </Paper>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  if (!me) return null;
  return (
    <Container size="sm" px={0}>
      <Stack>
        <Title order={2}>{t('nav.settings')}</Title>
        <ProfileSection me={me} />
        <AppearanceSection me={me} />
        <PrivateFoldersSection me={me} />
        <TransferSection />
        <Section title={t('settings.apps.title')} description={t('settings.apps.description')}>
          <AppsSection />
        </Section>
        {me.role === 'admin' && <StorageSection />}
        <SignInMethodsSection me={me} />
        <PasswordSection me={me} />
      </Stack>
    </Container>
  );
}

function ProfileSection({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState(me.displayName);
  const save = useMutation({
    mutationFn: () => api<UserDto>('/api/me/profile', 'PATCH', { displayName }),
    onSuccess: (user) => {
      qc.setQueryData(meKey, user);
      notifications.show({ message: t('settings.profileSaved') });
    },
    onError: notifyError,
  });
  return (
    <Section title={t('settings.profile')}>
      <TextInput label={t('auth.username')} value={me.username} disabled />
      <TextInput label={t('auth.displayName')} maxLength={64} value={displayName} onChange={(e) => setDisplayName(e.currentTarget.value)} />
      <Group justify="flex-end">
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!displayName.trim() || displayName === me.displayName}>
          {t('common.save')}
        </Button>
      </Group>
    </Section>
  );
}

function AppearanceSection({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const updatePrefs = useUpdatePrefs();
  const { setColorScheme } = useMantineColorScheme();
  return (
    <Section title={t('settings.appearance')}>
      <div>
        <Text size="sm" fw={500} mb={4}>
          {t('settings.theme.label')}
        </Text>
        <SegmentedControl
          value={me.prefs.theme}
          onChange={(value) => {
            const theme = value as Theme;
            setColorScheme(theme === 'system' ? 'auto' : theme);
            updatePrefs.mutate({ theme }, { onError: notifyError });
          }}
          data={[
            { label: t('settings.theme.light'), value: 'light' },
            { label: t('settings.theme.dark'), value: 'dark' },
            { label: t('settings.theme.system'), value: 'system' },
          ]}
        />
      </div>
      <NativeSelect
        label={t('settings.language')}
        maw={260}
        // A language this version of the app doesn't have works like "auto" (see resolveLanguage).
        value={me.prefs.language in LANGUAGE_NAMES ? me.prefs.language : 'auto'}
        data={[
          { value: 'auto', label: t('settings.languageAuto') },
          ...Object.entries(LANGUAGE_NAMES).map(([value, label]) => ({ value, label })),
        ]}
        onChange={(e) => updatePrefs.mutate({ language: e.currentTarget.value }, { onError: notifyError })}
      />
    </Section>
  );
}

function PrivateFoldersSection({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const updatePrefs = useUpdatePrefs();
  const { data: privacy } = usePrivacy();
  const [secretOpen, setSecretOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [accountPassword, setAccountPassword] = useState('');
  const remove = useMutation({
    mutationFn: () => api<PrivacyStatusDto>('/api/privacy/secret', 'DELETE', { accountPassword }),
    onSuccess: (status) => {
      qc.setQueryData(['privacy'], status);
      for (const key of [['folders'], ['notes'], ['trash'], ['search']]) void qc.invalidateQueries({ queryKey: key });
      setRemoveOpen(false);
      notifications.show({ message: t('settings.private.removed') });
    },
    onError: notifyError,
  });
  const kind = privacy?.kind ?? 'pin';

  return (
    <Section
      title={t('settings.private.title')}
      description={t('settings.private.hint')}
    >
      <Group justify="space-between">
        <Text size="sm">
          {privacy?.hasSecret ? t(`settings.private.isSet.${kind}`) : t('settings.private.notSet')}
        </Text>
        <Group gap="xs">
          <Button variant={privacy?.hasSecret ? 'default' : 'filled'} onClick={() => setSecretOpen(true)}>
            {privacy?.hasSecret ? t(`settings.private.change.${kind}`) : t('settings.private.set')}
          </Button>
          {privacy?.hasSecret && (
            <Button variant="subtle" color="red" onClick={() => setRemoveOpen(true)}>
              {t('common.remove')}
            </Button>
          )}
        </Group>
      </Group>
      <NumberInput
        label={t('settings.private.minutes')}
        description={t('settings.private.minutesHint')}
        suffix={t('settings.private.minutesSuffix')}
        min={1}
        max={1440}
        maw={260}
        value={me.prefs.unlockMinutes}
        onChange={(value) => {
          if (typeof value === 'number' && value >= 1 && value <= 1440) {
            updatePrefs.mutate({ unlockMinutes: value }, { onError: notifyError });
          }
        }}
      />
      <SecretModal
        opened={secretOpen}
        onClose={() => setSecretOpen(false)}
        onSaved={(status) => {
          qc.setQueryData(['privacy'], status);
          setSecretOpen(false);
        }}
      />
      <Modal opened={removeOpen} onClose={() => setRemoveOpen(false)} title={t(`settings.private.removeTitle.${kind}`)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            remove.mutate();
          }}
        >
          <Stack>
            <Text size="sm">{t('settings.private.removeHint')}</Text>
            <PasswordInput
              label={t('privacy.accountPassword')}
              data-autofocus
              autoComplete="current-password"
              value={accountPassword}
              onChange={(e) => setAccountPassword(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRemoveOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" color="red" loading={remove.isPending} disabled={!accountPassword}>
                {t(`settings.private.remove.${kind}`)}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Section>
  );
}

function TransferSection() {
  const { t } = useTranslation();
  const actions = useActions();
  return (
    <Section
      title={t('settings.transfer.title')}
      description={t('settings.transfer.hint')}
    >
      <Group gap="xs">
        <Button variant="default" leftSection={<IconFileExport size={16} />} onClick={() => actions.exportFolder(null)}>
          {t('settings.transfer.export')}
        </Button>
        <Button variant="default" leftSection={<IconFileImport size={16} />} onClick={() => actions.importInto(null)}>
          {t('common.import')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed" mt="xs">
        {t('settings.transfer.importHint')}
      </Text>
    </Section>
  );
}

function pruneSummary(t: TFunction, r: PruneResultDto): string {
  const items = [
    r.noteFolders && t('settings.storage.noteFolders', { count: r.noteFolders }),
    r.strayFiles && t('settings.storage.strayFiles', { count: r.strayFiles }),
    r.missingFiles && t('settings.storage.missingFiles', { count: r.missingFiles }),
    r.abandonedUploads && t('settings.storage.abandonedUploads', { count: r.abandonedUploads }),
    r.sessions && t('settings.storage.sessions', { count: r.sessions }),
  ].filter(Boolean);
  const removed = items.length
    ? t('settings.storage.removed', { items: items.join(', '), size: fileSize(r.bytesFreed) })
    : t('settings.storage.nothing');
  const database = t('settings.storage.databaseChange', { before: fileSize(r.databaseBytesBefore), after: fileSize(r.databaseBytesAfter) });
  return `${removed} ${database}`;
}

/** Admins: disk space used on the server and a clean-up of everything no longer used. */
function StorageSection() {
  const { t } = useTranslation();
  const storage = useStorage(true);
  const prune = usePruneStorage();
  const [result, setResult] = useState<PruneResultDto | null>(null);
  const s = storage.data;
  return (
    <Section
      title={t('settings.storage.title')}
      description={t('settings.storage.hint')}
    >
      {s && (
        <Stack gap={4}>
          <Group justify="space-between" maw={420}>
            <Text size="sm">{t('settings.storage.images')}</Text>
            <Text size="sm" c="dimmed">
              {t('settings.storage.files', { count: s.files.count })} · {fileSize(s.files.bytes)}
            </Text>
          </Group>
          <Group justify="space-between" maw={420}>
            <Text size="sm">{t('settings.storage.database')}</Text>
            <Text size="sm" c="dimmed">
              {fileSize(s.databaseBytes)}
            </Text>
          </Group>
        </Stack>
      )}
      <Group>
        <Button
          variant="default"
          leftSection={<IconTrashX size={16} />}
          loading={prune.isPending}
          onClick={() =>
            prune.mutate(undefined, {
              onSuccess: (r) => {
                setResult(r);
                notifications.show({ message: t('settings.storage.done') });
              },
              onError: notifyError,
            })
          }
        >
          {t('settings.storage.cleanUp')}
        </Button>
      </Group>
      {result && (
        <Text size="sm" c="dimmed">
          {pruneSummary(t, result)}
        </Text>
      )}
    </Section>
  );
}

const PROVIDER_ICON: Record<SsoProvider, typeof IconKey> = { github: IconBrandGithub, oidc: IconKey };

/** Connect or disconnect GitHub / the OIDC provider. Shown when the server has any set up. */
function SignInMethodsSection({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const status = useAuthStatus();
  const identities = useQuery({ queryKey: ['identities'], queryFn: () => api<IdentityDto[]>('/api/me/identities') });
  const [busy, setBusy] = useState<SsoProvider | null>(null);
  const unlink = useMutation({
    mutationFn: (provider: SsoProvider) => api<void>(`/api/me/identities/${provider}`, 'DELETE'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['identities'] }),
    onError: notifyError,
  });

  // Back from the provider: report how connecting went, then tidy the address bar.
  useEffect(() => {
    const error = readSsoError();
    const linked = new URLSearchParams(window.location.search).get('sso_linked');
    if (error) {
      const message = translateError(error.info, error.message);
      notifications.show({ color: 'red', title: i18n.t('settings.signIn.failed'), message, autoClose: false });
    }
    if (linked) notifications.show({ message: i18n.t('settings.signIn.linked') });
    if (error || linked) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const providers = status.data?.providers ?? [];
  if (providers.length === 0) return null;
  const connected = identities.data ?? [];
  return (
    <Section title={t('settings.signIn.title')} description={t('settings.signIn.hint')}>
      {providers.map((p) => {
        const Icon = PROVIDER_ICON[p.id];
        const identity = connected.find((i) => i.provider === p.id);
        // Without a password, the last connected account is the only way to sign in.
        const lastWay = !me.hasPassword && connected.length === 1 && Boolean(identity);
        return (
          <Group key={p.id} justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
              <Icon size={22} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <Text size="sm" fw={500}>
                  {p.name}
                </Text>
                <Text size="xs" c="dimmed" truncate="end">
                  {identity ? t('settings.signIn.connectedAs', { name: identity.label }) : t('settings.signIn.notConnected')}
                </Text>
              </div>
            </Group>
            {identity ? (
              <Button
                variant="default"
                size="xs"
                disabled={lastWay}
                title={lastWay ? t('settings.signIn.lastWay') : undefined}
                loading={unlink.isPending && unlink.variables === p.id}
                onClick={() => unlink.mutate(p.id)}
              >
                {t('settings.signIn.disconnect')}
              </Button>
            ) : (
              <Button
                variant="default"
                size="xs"
                loading={busy === p.id}
                onClick={() => {
                  setBusy(p.id);
                  startSso(p.id, 'link').then(
                    (stays) => {
                      if (!stays) return;
                      setBusy(null);
                      notifications.show({ message: t('auth.app.continueInBrowser') });
                    },
                    (err) => {
                      setBusy(null);
                      notifyError(err);
                    },
                  );
                }}
              >
                {t('settings.signIn.connect')}
              </Button>
            )}
          </Group>
        );
      })}
    </Section>
  );
}

function PasswordSection({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  // Accounts made through GitHub/OIDC start without a password and can set one here.
  const first = !me.hasPassword;
  const change = useMutation({
    mutationFn: () => api<void>('/api/me/password', 'POST', { ...(!first && { currentPassword }), newPassword }),
    onSuccess: () => {
      setCurrent('');
      setNew('');
      setConfirm('');
      void qc.invalidateQueries({ queryKey: meKey });
      notifications.show({ message: first ? t('settings.password.wasSet') : t('settings.password.wasChanged') });
    },
    onError: notifyError,
  });
  const mismatch = confirm.length > 0 && confirm !== newPassword;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mismatch) change.mutate();
  };
  return (
    <Section
      title={first ? t('settings.password.setTitle') : t('settings.password.change')}
      description={first ? t('settings.password.setHint', { name: me.username }) : t('settings.password.changeHint')}
    >
      <form onSubmit={submit}>
        <Stack>
          {!first && (
            <PasswordInput label={t('settings.password.current')} autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrent(e.currentTarget.value)} />
          )}
          <PasswordInput label={t('auth.newPassword')} description={t('auth.passwordHint')} autoComplete="new-password" required minLength={8} value={newPassword} onChange={(e) => setNew(e.currentTarget.value)} />
          <PasswordInput label={t('settings.password.confirm')} autoComplete="new-password" required error={mismatch && t('auth.mismatch')} value={confirm} onChange={(e) => setConfirm(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button type="submit" loading={change.isPending}>
              {first ? t('settings.password.set') : t('settings.password.change')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Section>
  );
}
