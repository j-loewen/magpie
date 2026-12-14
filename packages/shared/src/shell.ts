/**
 * The contract between the web app and the Magpie apps for Windows and Android (clients/), which
 * show the web app from the server. App and server are updated separately, so this may only grow:
 * add message types and optional fields, never change or remove them. Both sides ignore what they
 * don't know.
 */

/** What GET /api/health names itself as. The apps recognise a Magpie server by it. */
export const APP_ID = 'magpie';

/** Where the source code, issues and releases are. */
export const SOURCE_URL = 'https://github.com/j-loewen/magpie';
/** Where the Windows and Android apps are published. */
export const APPS_URL = `${SOURCE_URL}/releases/latest`;

/** Set by the apps as `window.magpieApp`, before the page loads. */
export interface MagpieApp {
  platform: 'windows' | 'android';
  version: string;
}

/*
 * Addresses the apps intercept when the page opens them. The last one is the only one that works
 * from outside: the system browser opens it to get back into the app.
 */

/** Shows the app's connect page. */
export const CHANGE_SERVER_URL = 'magpie://change-server';
/** Opens the provider's sign-in page in the system browser. */
export const browserSignInUrl = (url: string) => `magpie://open?url=${encodeURIComponent(url)}`;
/** Back from the browser: the app opens SSO_FINISH_PATH with the code. */
export const signedInUrl = (code: string) => `magpie://signed-in?code=${encodeURIComponent(code)}`;
/** Page that finishes a sign-in made in the browser (`?code=…`). */
export const SSO_FINISH_PATH = '/sso-finish';

/** Web app → Android app, sent as JSON through `window.magpieNative`. */
export type ShellMessage =
  /** Someone is signed in: the app may now hand over what was shared with it. */
  | { type: 'ready' }
  /** The share with this id is saved or open as a draft; the app can forget it. */
  | { type: 'shareTaken'; id: string }
  /** Fetches a file from the server with the user's session and lets them save it. */
  | { type: 'download'; path: string; name: string }
  /** Lets the user save a text file. */
  | { type: 'saveText'; name: string; text: string }
  /** Colour of the system bars. */
  | { type: 'theme'; dark: boolean; color: string };

/** What another app shared with the Android app. File n is at appShareUrl(id, n). */
export interface AppShare {
  type: 'share';
  id: string;
  title?: string;
  text?: string;
  files: { name: string; type: string }[];
  /** Something about the share could not be read. */
  failed?: boolean;
}

/** Android app → web app. */
export type ShellReply = AppShare;

/** Shared files are read from here. The Android app answers these itself; the server never sees them. */
export const appShareUrl = (id: string, index: number) => `/app-share/${encodeURIComponent(id)}/${index}`;
