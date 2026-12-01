import i18n from '../i18n';

/**
 * Copies text that may still be loading. Call it right in the click handler: browsers only allow
 * copying as part of a click, and Safari does not wait for a request in between. So the clipboard
 * is given the promise where possible.
 */
export async function copyText(text: Promise<string>): Promise<void> {
  try {
    // Browsers only offer the clipboard on HTTPS/localhost, and the app is often opened over plain http.
    if (!window.isSecureContext || !navigator.clipboard) copyFromField(await text);
    else if (typeof ClipboardItem === 'undefined') await navigator.clipboard.writeText(await text);
    else {
      const blob = text.then((value) => new Blob([value], { type: 'text/plain' }));
      // A failure is reported below; not all browsers look at the promise when they refuse to copy.
      blob.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    }
  } catch {
    // Loading the text failed: that error says more than the clipboard's.
    await text;
    throw new Error(i18n.t('notes.copyFailed'));
  }
}

/** The old way: select the text in a hidden field and copy the selection. */
function copyFromField(text: string) {
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  // No keyboard on phones, and no scrolling to the field.
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, text.length);
    if (!document.execCommand('copy')) throw new Error('Copying was refused');
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
