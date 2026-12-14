import { useMemo, useState } from 'react';
import { Anchor, Box, Group, Stack, Text, TextInput } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { encode } from 'uqr';
import { APPS_URL } from '@notes/shared';

/** The address without path, or null when it isn't a web address. */
function serverAddress(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

const isLocal = (host: string) => host === 'localhost' || host === '[::1]' || host.startsWith('127.');

/** Settings → Apps: the server's address as a QR code for the Android app, and the downloads. */
export function AppsSection() {
  const { t } = useTranslation();
  const [value, setValue] = useState(window.location.origin);
  const url = serverAddress(value);
  const local = url !== null && isLocal(url.hostname);
  return (
    <Group gap="lg" align="flex-start">
      {url && !local && <QrCode value={url.origin} label={t('settings.apps.qrLabel', { address: url.origin })} />}
      <Stack gap="sm" style={{ flex: '1 1 260px' }}>
        <TextInput
          label={t('settings.apps.address')}
          description={t('settings.apps.addressHint')}
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          error={!url ? t('settings.apps.invalid') : local ? t('settings.apps.localhost', { host: url.hostname }) : undefined}
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
        />
        <Text size="sm">{t('settings.apps.scan')}</Text>
        <Anchor href={APPS_URL} target="_blank" rel="noopener noreferrer" size="sm">
          {t('settings.apps.download')}
        </Anchor>
      </Stack>
    </Group>
  );
}

/** Always dark on white, also in dark mode: many scanners can't read inverted codes. */
function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 3 });
    const path = qr.data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
    return { size: qr.size, path };
  }, [value]);
  return (
    <Box
      component="svg"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      w={176}
      h={176}
      shapeRendering="crispEdges"
      style={{ background: '#fff', borderRadius: 'var(--mantine-radius-md)', flex: 'none' }}
    >
      <path d={path} fill="#000" />
    </Box>
  );
}
