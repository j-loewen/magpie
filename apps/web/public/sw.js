// Service worker: makes the app installable and lets it start quickly (and show a
// "can't reach the server" screen instead of the browser's error page when offline).
// Notes themselves are never cached here: /api always goes to the server.
// It also receives what other apps share (share_target in the manifest), see receiveShare.
const CACHE = 'magpie-shell-v1';
const SHELL = ['/', '/favicon.svg', '/magpie.svg', '/color-scheme.js', '/manifest.webmanifest'];
/** Shared files wait here until the app page has uploaded them (src/pages/ShareTargetPage.tsx). */
const SHARE_INBOX = 'magpie-share-inbox';
/** Shares the page never picked up (e.g. the login had expired) are dropped after a day. */
const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The share sheet posts what was shared (multipart form: title, text, url, files) to /share.
 * Files are kept in SHARE_INBOX and the app opens /share?inbox=<id>; text and links go straight
 * into the address, as before.
 */
async function receiveShare(request) {
  const params = new URLSearchParams();
  try {
    const form = await request.formData();
    for (const key of ['title', 'text', 'url']) {
      const value = form.get(key);
      if (typeof value === 'string' && value.trim()) params.set(key, value);
    }
    const files = form.getAll('files').filter((f) => typeof f !== 'string' && f.name);
    if (files.length) {
      const inbox = await caches.open(SHARE_INBOX);
      await dropOldShares(inbox);
      const id = crypto.randomUUID();
      const body = new FormData();
      for (const file of files) body.append('files', file, file.name);
      await inbox.put(`/share-inbox/${id}`, new Response(body, { headers: { 'x-received': String(Date.now()) } }));
      params.set('inbox', id);
    }
  } catch (err) {
    console.warn('Could not receive the share', err);
    params.set('failed', '1');
  }
  const query = params.toString();
  return Response.redirect(new URL(`/share${query ? `?${query}` : ''}`, self.location.origin).href, 303);
}

async function dropOldShares(inbox) {
  for (const req of await inbox.keys()) {
    const res = await inbox.match(req);
    if (!res || Date.now() - Number(res.headers.get('x-received') || 0) > SHARE_MAX_AGE_MS) await inbox.delete(req);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_INBOX).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Pages: always the current version from the server; the cached shell only when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Only the app page itself (a navigation can also open e.g. an image in a new tab).
          if (res.ok && (res.headers.get('content-type') || '').startsWith('text/html')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/').then((r) => r || Response.error())),
    );
    return;
  }

  // Build output under /assets has content-hashed names, so a cached copy never goes stale.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Other static files (icons, manifest): network first, cache as fallback.
  if (SHELL.includes(url.pathname) || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || Response.error())),
    );
  }
});
