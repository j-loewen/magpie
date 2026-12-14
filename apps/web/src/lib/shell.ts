import { useEffect, useRef } from 'react';
import { appShareUrl, browserSignInUrl, CHANGE_SERVER_URL, type AppShare, type MagpieApp, type ShellMessage, type ShellReply } from '@notes/shared';

/**
 * The Magpie apps for Windows and Android (clients/): they show this web app and add what a
 * browser can't do. Everything app-specific goes through this file; in a browser, all of it is off.
 */

declare global {
  interface Window {
    magpieApp?: MagpieApp;
    /** Android: the message channel to the app. */
    magpieNative?: { postMessage(message: string): void; onmessage: ((event: { data: string }) => void) | null };
  }
}

export const shell: MagpieApp | null = window.magpieApp ?? null;

const native = window.magpieNative ?? null;

/** The app saves files and receives shares itself (Android). */
export const hasNative = native !== null;

export function postToApp(message: ShellMessage) {
  native?.postMessage(JSON.stringify(message));
}

/** Leaves the server and shows the app's connect page. */
export function changeServer() {
  window.location.href = CHANGE_SERVER_URL;
}

/** Opens a provider's sign-in page in the system browser. This page stays. */
export function signInWithBrowser(url: string) {
  window.location.href = browserSignInUrl(url);
}

// ---- What other apps shared (Android) -------------------------------------------------------------

const shares = new Map<string, AppShare>();
let onShare: ((id: string) => void) | null = null;
/** Not opened yet, e.g. because the user stayed on an unsaved note. */
let waiting: string | null = null;

if (native) {
  native.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data) as Partial<ShellReply>;
      if (message.type !== 'share' || typeof message.id !== 'string' || !Array.isArray(message.files)) return;
      shares.set(message.id, message as AppShare);
      waiting = message.id;
      onShare?.(message.id);
    } catch {
      // Ignore malformed messages.
    }
  };
}

/**
 * Calls `open` with the id of each share, once someone is signed in. A share that could not be
 * opened because the user stayed on an unsaved note is opened when the page is `idle` again.
 */
export function useAppShares(signedIn: boolean, idle: boolean, open: (id: string) => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!signedIn) return;
    const handler = (id: string) => latest.current(id);
    onShare = handler;
    // The app now sends a share that is waiting.
    postToApp({ type: 'ready' });
    return () => {
      if (onShare === handler) onShare = null;
    };
  }, [signedIn]);
  useEffect(() => {
    if (signedIn && idle && waiting) latest.current(waiting);
  }, [signedIn, idle]);
}

/** The page shows this share. */
export function appShareOpened(id: string) {
  if (waiting === id) waiting = null;
}

/** A share received from the app; undefined for other ids and after a reload. */
export const appShare = (id: string) => shares.get(id);

/** Reads the files of a share from the app, which then deletes its copies. */
export async function takeAppShareFiles(share: AppShare): Promise<File[]> {
  const files: File[] = [];
  for (const [index, { name, type }] of share.files.entries()) {
    const res = await fetch(appShareUrl(share.id, index));
    if (!res.ok) throw new Error(`Shared file ${index}: HTTP ${res.status}`);
    files.push(new File([await res.blob()], name, { type }));
  }
  postToApp({ type: 'shareTaken', id: share.id });
  return files;
}
