import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet } from '@tanstack/react-router';
import { SSO_FINISH_PATH } from '@notes/shared';
import { AppLayout } from './components/AppLayout';
import { AppSignInPage, SsoFinishPage } from './pages/AppSignInPages';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { FolderPage } from './pages/FolderPage';
import { NoteRedirect } from './components/NoteDialog';
import { sharedSearch, validateNoteSearch } from './lib/note-dialog';
import { shareRouteSearch } from './lib/share';
import { SchedulerPage } from './pages/SchedulerPage';
import { SearchPage } from './pages/SearchPage';
import { SharedPage } from './pages/SharedPage';
import { ShareTargetPage } from './pages/ShareTargetPage';
import { TrashPage } from './pages/TrashPage';

const rootRoute = createRootRoute({ component: Outlet });

const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: LoginPage });
const registerRoute = createRoute({ getParentRoute: () => rootRoute, path: '/register', component: RegisterPage });

const codeSearch = (search: Record<string, unknown>): { code: string } => ({ code: typeof search.code === 'string' ? search.code : '' });
/** System browser: back to the Windows or Android app after signing in at a provider. */
const appSignInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app-sign-in',
  validateSearch: codeSearch,
  component: function AppSignInRoute() {
    return <AppSignInPage code={appSignInRoute.useSearch().code} />;
  },
});
/** In the app: the second half of that sign-in. */
const ssoFinishRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: SSO_FINISH_PATH,
  validateSearch: codeSearch,
  component: function SsoFinishRoute() {
    return <SsoFinishPage code={ssoFinishRoute.useSearch().code} />;
  },
});

/**
 * Everything below requires login (guarded in AppLayout). Every page can have a note open in a
 * dialog over it (`?note=…`, see lib/note-dialog).
 */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppLayout, validateSearch: validateNoteSearch });

const homeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  component: () => <FolderPage folderId={null} />,
});

const folderRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/f/$folderId',
  component: function FolderRoute() {
    const { folderId } = folderRoute.useParams();
    return <FolderPage key={folderId} folderId={folderId} />;
  },
});

/** Old note addresses (bookmarks, links in notes): the note's folder with the note open over it. */
const noteRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/n/$noteId',
  component: function NoteRoute() {
    return <NoteRedirect noteId={noteRoute.useParams().noteId} />;
  },
});

const searchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/search',
  validateSearch: (search: Record<string, unknown>): { q: string } => ({
    q: typeof search.q === 'string' ? search.q : '',
  }),
  component: function SearchRoute() {
    const { q } = searchRoute.useSearch();
    return <SearchPage q={q} />;
  },
});

/** Share sheets of Android and Windows (share_target in the web app manifest, or the Android app): turns what was shared into new notes. */
const shareRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/share',
  validateSearch: (search: Record<string, unknown>) => shareRouteSearch(search, sharedSearch(search)),
  component: function ShareRoute() {
    return <ShareTargetPage shared={shareRoute.useSearch()} />;
  },
});

const trashRoute = createRoute({ getParentRoute: () => appRoute, path: '/trash', component: TrashPage });
const schedulerRoute = createRoute({ getParentRoute: () => appRoute, path: '/scheduler', component: SchedulerPage });
const sharedRoute = createRoute({ getParentRoute: () => appRoute, path: '/shared', component: SharedPage });

// Rarely used pages are split into their own chunks.
const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/settings',
  component: lazyRouteComponent(() => import('./pages/SettingsPage'), 'SettingsPage'),
});
const adminUsersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/admin/users',
  component: lazyRouteComponent(() => import('./pages/AdminUsersPage'), 'AdminUsersPage'),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  registerRoute,
  appSignInRoute,
  ssoFinishRoute,
  appRoute.addChildren([homeRoute, folderRoute, noteRoute, searchRoute, shareRoute, trashRoute, schedulerRoute, sharedRoute, settingsRoute, adminUsersRoute]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
