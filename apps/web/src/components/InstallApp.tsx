import { Menu } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconPlugConnected } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { changeServer, shell } from '../lib/shell';
import { isStandalone, promptInstall, useCanInstall } from '../pwa';

/** iPhone/iPad: installing only works by hand, through the Share menu. */
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * "Install app" in the user menu, when the browser can install it and it isn't installed already.
 * In the Windows and Android apps: "Change server".
 */
export function InstallMenuItem() {
  const { t } = useTranslation();
  const canInstall = useCanInstall();
  if (shell) {
    return (
      <Menu.Item leftSection={<IconPlugConnected size={16} />} onClick={changeServer}>
        {t('layout.changeServer')}
      </Menu.Item>
    );
  }
  if (isStandalone()) return null;
  if (canInstall) {
    return (
      <Menu.Item leftSection={<IconDownload size={16} />} onClick={() => void promptInstall()}>
        {t('layout.install')}
      </Menu.Item>
    );
  }
  if (isIos()) {
    return (
      <Menu.Item
        leftSection={<IconDownload size={16} />}
        onClick={() =>
          notifications.show({
            title: t('layout.installIosTitle'),
            message: t('layout.installIosText'),
            autoClose: 10_000,
          })
        }
      >
        {t('layout.install')}
      </Menu.Item>
    );
  }
  return null;
}
