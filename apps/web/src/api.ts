import { CSRF_HEADER, CSRF_HEADER_VALUE, TAB_HEADER, type ApiError as ApiErrorBody, type ErrorParams } from '@notes/shared';
import { translateError } from '@notes/note-types/client';
import i18n from './i18n';
import { hasNative, postToApp } from './lib/shell';

/**
 * Identifies this browser tab, so live updates about its own changes are not sent back to it.
 * Not crypto.randomUUID(): browsers only offer that on HTTPS/localhost, and the app is often
 * opened over plain http://<server-ip>.
 */
export const TAB_ID = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** A random (version 4) UUID; works over plain HTTP too, unlike crypto.randomUUID(). */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly params?: ErrorParams,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

function toApiError(res: Response, body: unknown): ApiError {
  const err = body as Partial<ApiErrorBody> | null;
  return new ApiError(res.status, err?.error ?? 'error', err?.message ?? res.statusText, err?.params, err?.details);
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export async function api<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      [CSRF_HEADER]: CSRF_HEADER_VALUE,
      [TAB_HEADER]: TAB_ID,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw toApiError(res, data);
  return data as T;
}

/** A readable message in the user's language (the server's English one if its code has no translation). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return translateError(err, err.message);
  // What fetch() throws when the server can't be reached.
  if (err instanceof TypeError) return i18n.t('errors.network');
  return err instanceof Error ? err.message : i18n.t('errors.unknown');
}

/** Upload a file as the raw request body. */
export async function uploadFile<T>(path: string, file: Blob): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE, [TAB_HEADER]: TAB_ID, 'content-type': 'application/octet-stream' },
    body: file,
  });
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw toApiError(res, data);
  return data as T;
}

/** Upload a file as the raw request body, telling how far it got (0 to 1). fetch() cannot report upload progress. */
export function uploadWithProgress<T>(path: string, file: Blob, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    xhr.setRequestHeader(CSRF_HEADER, CSRF_HEADER_VALUE);
    xhr.setRequestHeader(TAB_HEADER, TAB_ID);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    // Sent; the server is still storing it.
    xhr.upload.onload = () => onProgress(1);
    // Same as what fetch() throws when the server can't be reached (see errorMessage).
    xhr.onerror = () => reject(new TypeError('Network error'));
    xhr.onabort = () => reject(new TypeError('Upload aborted'));
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON (e.g. a proxy's error page).
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      const err = data as Partial<ApiErrorBody> | null;
      // A reverse proxy may refuse large uploads with a page of its own.
      const code = err?.error ?? (xhr.status === 413 ? 'too_large' : 'error');
      reject(new ApiError(xhr.status, code, err?.message ?? xhr.statusText, err?.params, err?.details));
    };
    xhr.send(file);
  });
}

/** Download a file from the API (errors are thrown, not shown as a page). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  if (hasNative) {
    // Android's WebView can't save blobs: the app fetches the file itself and reports errors.
    postToApp({ type: 'download', path, name: fallbackName });
    return;
  }
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw toApiError(res, await res.json().catch(() => null));
  const disposition = res.headers.get('content-disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/i.exec(disposition)?.[1];
  saveBlob(await res.blob(), encoded ? decodeURIComponent(encoded) : (plain ?? fallbackName));
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
