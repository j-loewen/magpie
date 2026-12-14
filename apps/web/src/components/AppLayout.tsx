import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, Outlet, Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { ActionIcon, AppShell, Avatar, Burger, Button, Center, Divider, Group, Kbd, Loader, Menu, NavLink, ScrollArea, Stack, Text, TextInput, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { useDisclosure, useHotkeys, useOs } from '@mantine/hooks';
import { IconBrandGithub, IconCalendarClock, IconChevronDown, IconCloudOff, IconLogout, IconSearch, IconSettings, IconTrash, IconUsers, IconUsersGroup } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { SOURCE_URL } from '@notes/shared';
import { useLogout, useMe } from '../auth';
import { useScheduler } from '../data';
import { changeServer, shell, useAppShares } from '../lib/shell';
import { useNoteSearch } from '../lib/note-dialog';
import { useLiveUpdates, type LiveStatus } from '../live';
import { ActionsProvider } from './Actions';
import { PrivacyButton, PrivacyProvider } from './Privacy';
import { FolderTree } from './FolderTree';
import { NoteDialog } from './NoteDialog';
import { ThemeToggle } from './ThemeControls';
import { InstallMenuItem } from './InstallApp';
import { Logo } from './Logo';
import { STATUS_BAR_HEIGHT, StatusBarProvider, useStatusBarHost } from './StatusBar';

export function AppLayout() {
  const { t } = useTranslation();
  const { data: me, isPending, isError, refetch, isFetching } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const [opened, { toggle, close }] = useDisclosure();
  const pathname = useRouterState({ select: (st) => st.location.pathname });
  const live = useLiveUpdates(Boolean(me));
  const statusBar = useStatusBarHost();
  // Android app: what another app shared. A note with unsaved changes asks before it is left.
  const idle = useNoteSearch().note === undefined && pathname !== '/share';
  useAppShares(Boolean(me), idle, (inbox) => void navigate({ to: '/share', search: { inbox } }));
  // Pages scroll inside the content panel, not the window: a new page starts at the top.
  // (Search changes, like opening a note dialog, keep the position.)
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: scrollTo returns a promise in newer browsers, which React would take for a cleanup function.
    content.current?.scrollTo(0, 0);
  }, [pathname]);

  if (isPending) return <Center mih="100dvh"><Loader /></Center>;
  // Network error (offline, server down): not a reason to send the user to the sign-in page.
  if (isError && !me) {
    return (
      <Center mih="100dvh" p="md">
        <Stack align="center" gap="sm" maw={360} ta="center">
          <IconCloudOff size={40} stroke={1.5} color="var(--mantine-color-dimmed)" />
          <Title order={3}>{t('layout.offlineTitle')}</Title>
          <Text c="dimmed" size="sm">
            {t('layout.offlineText')}
          </Text>
          <Button variant="light" loading={isFetching} onClick={() => void refetch()}>
            {t('common.tryAgain')}
          </Button>
          {shell && (
            <Button variant="subtle" onClick={changeServer}>
              {t('layout.changeServer')}
            </Button>
          )}
        </Stack>
      </Center>
    );
  }
  if (!me) return <Navigate to="/login" />;

  return (
    <PrivacyProvider>
    <ActionsProvider>
    <StatusBarProvider value={statusBar.target}>
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 280, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      // Status bar across the bottom, always there; pages fill it with what they have.
      footer={{ height: STATUS_BAR_HEIGHT }}
      // Like VS Code: no lines between header, sidebar and status bar; the sidebar and the page sit
      // in rounded panels on the app's frame colour (see .app-* in styles.css).
      withBorder={false}
      padding={0}
      classNames={{ root: 'app-frame', header: 'app-chrome', footer: 'app-chrome', navbar: 'app-navbar', main: 'app-main' }}
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label={t('layout.toggleSidebar')} />
            {/* A flex box, not inline: inline, the logo would sit on the text baseline and end up too high. */}
            <UnstyledButton component={Link} to="/" onClick={close} style={{ display: 'flex', alignItems: 'center' }}>
              <Logo height={30} />
            </UnstyledButton>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <LiveIndicator status={live} />
            <PrivacyButton />
            <ThemeToggle />
            <Menu position="bottom-end" width={200}>
              <Menu.Target>
                <UnstyledButton aria-label={t('layout.userMenu')}>
                  <Group gap={6} wrap="nowrap">
                    <Avatar size={30} radius="xl" color="initials" name={me.displayName} />
                    <Text size="sm" fw={500} visibleFrom="xs">
                      {me.displayName}
                    </Text>
                    <IconChevronDown size={14} />
                  </Group>
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>@{me.username}</Menu.Label>
                <Menu.Item component={Link} to="/settings" leftSection={<IconSettings size={16} />}>
                  {t('nav.settings')}
                </Menu.Item>
                {me.role === 'admin' && (
                  <Menu.Item component={Link} to="/admin/users" leftSection={<IconUsers size={16} />}>
                    {t('nav.users')}
                  </Menu.Item>
                )}
                <InstallMenuItem />
                <Menu.Item
                  component="a"
                  href={SOURCE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  leftSection={<IconBrandGithub size={16} />}
                >
                  {t('layout.github')}
                </Menu.Item>
                <Menu.Divider />
                <Menu.Item
                  color="red"
                  leftSection={<IconLogout size={16} />}
                  onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate({ to: '/login' }) })}
                >
                  {t('layout.signOut')}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar>
        <div className="app-panel app-sidebar">
        <AppShell.Section mb="xs">
          <SidebarSearch onSearch={close} />
        </AppShell.Section>
        <AppShell.Section grow component={ScrollArea}>
          <FolderTree onNavigate={close} />
        </AppShell.Section>
        <AppShell.Section>
          <Divider my={6} />
          <NavLink
            label={t('nav.shared')}
            leftSection={<IconUsersGroup size={18} />}
            component={Link}
            to="/shared"
            onClick={close}
            active={pathname === '/shared'}
          />
          <SchedulerLink active={pathname === '/scheduler'} onClick={close} />
          <NavLink
            label={t('nav.trash')}
            leftSection={<IconTrash size={18} />}
            component={Link}
            to="/trash"
            onClick={close}
            active={pathname === '/trash'}
          />
        </AppShell.Section>
        </div>
      </AppShell.Navbar>

      <AppShell.Main>
        <div ref={content} className="app-panel app-content">
          <Outlet />
        </div>
      </AppShell.Main>

      <AppShell.Footer>
        <div ref={statusBar.ref} className="status-bar" />
      </AppShell.Footer>
    </AppShell>
    </StatusBarProvider>
    <NoteDialog />
    </ActionsProvider>
    </PrivacyProvider>
  );
}

/** Only there while something is scheduled. */
function SchedulerLink({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const scheduler = useScheduler();
  if (!scheduler.data?.length) return null;
  return (
    <NavLink
      label={t('nav.scheduler')}
      leftSection={<IconCalendarClock size={18} />}
      component={Link}
      to="/scheduler"
      onClick={onClick}
      active={active}
    />
  );
}

function SidebarSearch({ onSearch }: { onSearch: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const os = useOs();
  useHotkeys([['mod+K', () => input.current?.focus()]], []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    onSearch();
    void navigate({ to: '/search', search: { q: q.trim() } });
    setQ('');
    input.current?.blur();
  };
  return (
    <form onSubmit={submit} role="search">
      <TextInput
        ref={input}
        placeholder={t('nav.search')}
        aria-label={t('nav.search')}
        leftSection={<IconSearch size={16} />}
        rightSection={<Kbd size="xs">{os === 'macos' ? '⌘' : 'Ctrl'}+K</Kbd>}
        rightSectionWidth={64}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
      />
    </form>
  );
}

/** Shown only when live updates have been unavailable for a while (brief reconnects stay silent). */
function LiveIndicator({ status }: { status: LiveStatus }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (status === 'live') {
      setShow(false);
      return;
    }
    const timer = setTimeout(() => setShow(true), 10_000);
    return () => clearTimeout(timer);
  }, [status]);
  if (!show) return null;
  return (
    <Tooltip label={t('layout.livePausedHint')} multiline w={260}>
      <ActionIcon variant="subtle" color="orange" size="lg" aria-label={t('layout.livePaused')} onClick={() => window.location.reload()}>
        <IconCloudOff size={20} />
      </ActionIcon>
    </Tooltip>
  );
}
