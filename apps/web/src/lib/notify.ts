import { notifications } from '@mantine/notifications';
import { errorMessage } from '../api';
import i18n from '../i18n';

export const notifyError = (err: unknown) =>
  notifications.show({ color: 'red', title: i18n.t('errors.title'), message: errorMessage(err) });

export const notifyOk = (message: string) => notifications.show({ message });

/** Custom drag data type for dragging notes onto folders. */
export const NOTE_DRAG_TYPE = 'application/x-notes-note';
