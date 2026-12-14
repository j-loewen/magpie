import { useEffect, useState } from 'react';
import { Button, Center, Loader, Text } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { signedInUrl, type SsoFinishDto } from '@notes/shared';
import { api, errorMessage } from '../api';
import { AuthCard } from './AuthPages';

/**
 * Shown in the system browser after signing in at a provider for the Windows or Android app: hands
 * the code over to the app. This browser does not get signed in.
 */
export function AppSignInPage({ code }: { code: string }) {
  const { t } = useTranslation();
  const url = signedInUrl(code);
  useEffect(() => {
    // Browsers may ask first, or refuse without a click: then the button helps.
    window.location.href = url;
  }, [url]);
  return (
    <AuthCard title={t('auth.app.backTitle')} subtitle={t('auth.app.backText')}>
      <Button component="a" href={url} fullWidth leftSection={<IconExternalLink size={18} />}>
        {t('auth.app.open')}
      </Button>
    </AuthCard>
  );
}

/** One request per code, also when React runs the effect twice: the server accepts it only once. */
const finishing = new Map<string, Promise<SsoFinishDto>>();

/** Opened by the app with the code from the browser: picks up the sign-in that this app started. */
export function SsoFinishPage({ code }: { code: string }) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let request = finishing.get(code);
    if (!request) finishing.set(code, (request = api<SsoFinishDto>('/api/auth/sso/finish', 'POST', { code })));
    request.then(
      // A full load, as after the redirect in a browser: everything starts with the new session.
      ({ redirectTo }) => window.location.replace(redirectTo),
      (err) => setError(errorMessage(err)),
    );
  }, [code]);
  if (!error) return <Center mih="100dvh"><Loader /></Center>;
  return (
    <AuthCard title={t('errors.sso_failed')}>
      <Text size="sm" mb="md">
        {error}
      </Text>
      <Button component="a" href="/" variant="light" fullWidth>
        {t('auth.backToSignIn')}
      </Button>
    </AuthCard>
  );
}
