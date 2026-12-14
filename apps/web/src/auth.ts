import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  errorInfoSchema,
  type AuthStatus,
  type ErrorInfo,
  type LoginInput,
  type RegisterInput,
  type SsoProvider,
  type UpdatePrefsInput,
  type UserDto,
} from '@notes/shared';
import { api, ApiError } from './api';
import { shell, signInWithBrowser } from './lib/shell';

export const meKey = ['me'] as const;

/** Current user, or null when logged out. */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      try {
        return await api<UserDto>('/api/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
  });
}

export function useAuthStatus() {
  return useQuery({ queryKey: ['auth-status'], queryFn: () => api<AuthStatus>('/api/auth/status') });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api<UserDto>('/api/auth/login', 'POST', input),
    onSuccess: (user) => qc.setQueryData(meKey, user),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => api<UserDto>('/api/auth/register', 'POST', input),
    onSuccess: (user) => {
      qc.setQueryData(meKey, user);
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('/api/auth/logout', 'POST'),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(meKey, null);
    },
  });
}

export function useUpdatePrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdatePrefsInput) => api<UserDto>('/api/me/prefs', 'PATCH', patch),
    onMutate: (patch) => {
      // Optimistic, so the theme and language switch instantly.
      const prev = qc.getQueryData<UserDto | null>(meKey);
      if (prev) qc.setQueryData(meKey, { ...prev, prefs: { ...prev.prefs, ...patch } });
      return { prev };
    },
    onError: (_err, _patch, ctx) => ctx?.prev && qc.setQueryData(meKey, ctx.prev),
    onSuccess: (user) => qc.setQueryData(meKey, user),
  });
}

/**
 * Go to the provider's sign-in page. `login` signs in (or up); `link` connects the provider
 * account to the signed-in user. The provider sends the browser back to the server, which
 * redirects into the app (with ?sso_error=… if something went wrong).
 *
 * In the Windows and Android apps, the provider's page opens in the system browser, which knows the
 * user's accounts and passkeys. Returns true then: this page stays, and the app opens /sso-finish
 * when the user is done (see AppSignInPages).
 */
export async function startSso(provider: SsoProvider, mode: 'login' | 'link', returnTo?: string): Promise<boolean> {
  const { url } = await api<{ url: string }>(`/api/auth/sso/${provider}/start`, 'POST', { mode, returnTo, ...(shell && { app: true }) });
  if (shell) {
    signInWithBrowser(url);
    return true;
  }
  window.location.assign(url);
  return false;
}

/** Why the sign-in at a provider failed, from the address the server redirected to (for translateError). */
export function readSsoError(): { message: string; info?: ErrorInfo } | null {
  const params = new URLSearchParams(window.location.search);
  const message = params.get('sso_error');
  if (!message) return null;
  try {
    return { message, info: errorInfoSchema.safeParse(JSON.parse(params.get('sso_info') ?? 'null')).data };
  } catch {
    return { message };
  }
}
