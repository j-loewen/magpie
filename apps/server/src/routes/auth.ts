import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  loginSchema,
  registerSchema,
  SSO_PROVIDERS,
  ssoFinishSchema,
  ssoStartSchema,
  type AuthStatus,
  type SsoFinishDto,
  type SsoProvider,
} from '@notes/shared';
import type { AppConfig } from '../config';
import type { Db } from '../db';
import { DUMMY_HASH, verifyPassword } from '../auth/password';
import { createSession, deleteSession } from '../auth/sessions';
import { SsoError, type ExternalIdentity, type PendingSignIn, type SsoService } from '../auth/sso';
import { badRequest, HttpError, notFound, parse, unauthorized } from '../lib/errors';
import { clearSessionCookie, requireUser, setSessionCookie } from '../plugins/auth';
import {
  countUsers,
  findIdentity,
  findUserById,
  findUserByUsername,
  linkIdentity,
  listIdentities,
  registerSsoUser,
  registerUser,
  toUserDto,
  unlinkIdentity,
} from '../services/users';

const authRateLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** Ties a provider callback to the browser that started the sign-in (login CSRF protection). */
const STATE_COOKIE = 'notes_sso';
/** The secret of a sign-in started in the Windows or Android app, which the system browser finishes. */
const APP_COOKIE = 'notes_sso_app';
const SSO_PATH = '/api/auth/sso/';

const expired = () => new SsoError('The sign-in expired or was started in another browser. Please try again.', 'sso_expired');

type ProviderParams = { Params: { provider: string } };

/** Only paths inside the app: never another site ("//evil.example", "/\evil.example"). */
const safeReturnTo = (value: string | undefined) => (value && /^\/(?![/\\])/.test(value) ? value : '/');

export async function authRoutes(app: FastifyInstance, { db, config, sso }: { db: Db; config: AppConfig; sso: SsoService }) {
  const provider = (raw: string): SsoProvider => {
    const p = SSO_PROVIDERS.find((id) => id === raw);
    if (!p || !sso.isEnabled(p)) throw notFound('This sign-in method is not set up on this server', 'sso_not_set_up');
    return p;
  };
  // Lax: sent on the top-level redirect back from the provider.
  const ssoCookie = { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: SSO_PATH } as const;
  const signIn = (reply: FastifyReply, userId: string, userAgent: string | undefined) => {
    const { token, expiresAt } = createSession(db, userId, config.sessionDays, userAgent);
    setSessionCookie(reply, config, token, expiresAt);
  };

  app.get('/api/auth/status', async (): Promise<AuthStatus> => {
    const needsSetup = countUsers(db) === 0;
    return { needsSetup, registrationOpen: needsSetup || config.allowRegistration, providers: sso.providers() };
  });

  app.post('/api/auth/register', { config: authRateLimit }, async (req, reply) => {
    const input = parse(registerSchema, req.body);
    const user = await registerUser(db, input, config.allowRegistration);
    signIn(reply, user.id, req.headers['user-agent']);
    return reply.code(201).send(toUserDto(user));
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (req, reply) => {
    const input = parse(loginSchema, req.body);
    const user = findUserByUsername(db, input.username);
    // Accounts without a password (made through a provider) never match, in the same time.
    const ok = await verifyPassword(user?.passwordHash || DUMMY_HASH, input.password);
    if (!user || !user.passwordHash || !ok) throw unauthorized('Wrong username or password', 'wrong_login');
    signIn(reply, user.id, req.headers['user-agent']);
    return toUserDto(user);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.sessionToken) deleteSession(db, req.sessionToken);
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  // ---- Sign-in with OIDC / GitHub

  /** Start a sign-in (or connecting an account): returns the provider's page to go to. */
  app.post<ProviderParams>('/api/auth/sso/:provider/start', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const p = provider(req.params.provider);
    const input = parse(ssoStartSchema, req.body);
    const userId = input.mode === 'link' ? requireUser(req).user.id : undefined;
    const appSecret = input.app ? randomBytes(32).toString('base64url') : undefined;
    let started: { url: string; state: string };
    try {
      started = await sso.start(p, { mode: input.mode, userId, returnTo: safeReturnTo(input.returnTo), appSecret });
    } catch (err) {
      if (err instanceof SsoError) throw badRequest(err.message, err.info?.code, { params: err.info?.params });
      throw err;
    }
    reply.setCookie(appSecret ? APP_COOKIE : STATE_COOKIE, appSecret ?? started.state, {
      ...ssoCookie,
      // The app's cookie must last until the code is picked up.
      maxAge: (appSecret ? 15 : 10) * 60,
    });
    return { url: started.url };
  });

  /** Where to show a failed sign-in. `sso_info` lets the app show it in the user's language (messages from the provider have none). */
  const failed = (mode: 'login' | 'link', err: SsoError) =>
    `${mode === 'link' ? '/settings' : '/login'}?${new URLSearchParams({ sso_error: err.message, ...(err.info && { sso_info: JSON.stringify(err.info) }) })}`;

  /** Signs in as the provider account (or connects it). Returns where to go in the web app. */
  const complete = (req: FastifyRequest, reply: FastifyReply, pending: PendingSignIn, identity: ExternalIdentity): string => {
    if (pending.mode === 'link') {
      // Still signed in as the user who started connecting the account.
      if (req.auth?.user.id !== pending.userId) {
        return failed('link', new SsoError('You were signed out meanwhile. Please sign in and try again.', 'sso_signed_out'));
      }
      try {
        linkIdentity(db, pending.userId!, identity);
      } catch (err) {
        if (err instanceof HttpError) return failed('link', new SsoError(err.message, err.code, err.params));
        return failed('link', new SsoError(err instanceof Error ? err.message : 'Could not connect the account', 'sso_link_failed'));
      }
      return `/settings?${new URLSearchParams({ sso_linked: pending.provider })}`;
    }

    const linked = findIdentity(db, identity.provider, identity.subject);
    const user = linked ? findUserById(db, linked.userId) : registerSsoUser(db, identity, config.allowRegistration);
    if (!user) {
      const name = sso.name(pending.provider);
      const message = `No account is connected to this ${name} account. Sign in with your password, then connect ${name} under Settings → Sign-in methods.`;
      return failed('login', new SsoError(message, 'sso_no_account', { name }));
    }
    signIn(reply, user.id, req.headers['user-agent']);
    return pending.returnTo;
  };

  /** The provider sends the user back here. Always answers with a redirect into the app. */
  app.get<ProviderParams>('/api/auth/sso/:provider/callback', async (req, reply) => {
    const query = new URLSearchParams(req.url.split('?')[1] ?? '');
    const state = query.get('state') ?? '';
    const cookieState = req.cookies[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, ssoCookie);

    // Each attempt is used up by its first callback, and only counts in the browser that started it.
    // Attempts started in the Windows or Android app come back in another browser: there, the app
    // proves that it started them when it picks up the result.
    const p = SSO_PROVIDERS.find((id) => id === req.params.provider);
    const pending = p && state ? sso.take(state, p) : undefined;
    if (!pending || (!pending.appSecret && cookieState !== state)) return reply.redirect(failed('login', expired()));

    let result: ExternalIdentity | SsoError;
    try {
      result = await sso.finish(pending, state, query);
    } catch (err) {
      if (!(err instanceof SsoError)) req.log.error({ err }, 'sign-in callback failed');
      result = err instanceof SsoError ? err : new SsoError('Sign-in failed', 'sso_failed');
    }
    // This browser does not get signed in: the page only leads back to the app.
    if (pending.appSecret) return reply.redirect(`/app-sign-in?${new URLSearchParams({ code: sso.handOff(pending, result) })}`);
    return reply.redirect(result instanceof SsoError ? failed(pending.mode, result) : complete(req, reply, pending, result));
  });

  /** The Windows or Android app picks up the sign-in it started, with the code from the browser. */
  app.post('/api/auth/sso/finish', { config: authRateLimit }, async (req, reply): Promise<SsoFinishDto> => {
    const { code } = parse(ssoFinishSchema, req.body);
    const handoff = sso.takeHandoff(code, req.cookies[APP_COOKIE]);
    if (!handoff) return { redirectTo: failed(req.auth ? 'link' : 'login', expired()) };
    reply.clearCookie(APP_COOKIE, ssoCookie);
    const { pending, result } = handoff;
    return { redirectTo: result instanceof SsoError ? failed(pending.mode, result) : complete(req, reply, pending, result) };
  });

  // ---- My sign-in methods

  app.get('/api/me/identities', async (req) => listIdentities(db, requireUser(req).user.id));

  app.delete<ProviderParams>('/api/me/identities/:provider', async (req, reply) => {
    const { user } = requireUser(req);
    const p = SSO_PROVIDERS.find((id) => id === req.params.provider);
    if (!p) throw notFound('Not connected', 'not_connected');
    unlinkIdentity(db, user, p);
    return reply.code(204).send();
  });
}
