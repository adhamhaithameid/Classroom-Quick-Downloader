// filepath: extension/entrypoints/content/button-factory.ts
/**
 * Download button creation and event handling.
 */

import type { FileMeta } from './types';
import { INJECTED_ATTR, PROCESSED_ATTR } from './state';
import { toDownloadUrl } from './url-utils';
import { extractFileMeta } from './file-meta';
import { getButtonState } from './button-state';
import { handleCancelClick, handleSingleDownloadClick } from './download-handler';
import { createDownloadButton as createSharedButton, isCancelArmed, settleOnCard } from '../../src/ui/download-button/button';
import { isPageDark } from '../../src/ui/theme';

/**
 * Create a download button for an attachment.
 */
export function createDownloadButton(
  _container: HTMLElement,
  url: string,
  fileMeta: FileMeta
): HTMLButtonElement {
  const button = createSharedButton('file', { name: fileMeta.name, dark: isPageDark() });
  button.setAttribute(INJECTED_ATTR, 'true');

  try {
    if (url) button.dataset.cqdUrl = url;
    if (fileMeta?.ext) button.dataset.cqdExt = fileMeta.ext;
  } catch { /* ignore */ }

  // Click handler
  const clickHandler = async (e: Event) => {
    e.preventDefault();
    e.stopPropagation();

    const currentState = getButtonState(button);
    if (currentState === 'loading' || currentState === 'trying') {
      if (isCancelArmed(button)) await handleCancelClick(button);
      return;
    }

    await handleSingleDownloadClick(button, url, fileMeta);
  };

  button.addEventListener('click', (e) => {
    void clickHandler(e);
  });
  button.addEventListener('auxclick', (e) => {
    if (e.button === 1) void clickHandler(e);
  });

  return button;
}

/**
 * Inject download button into an attachment container.
 */
export function injectButtonIntoAttachment(
  container: HTMLElement,
  url: string
): void {
  if (!url) return;
  container.setAttribute(PROCESSED_ATTR, 'true');

  const directUrl = toDownloadUrl(url);
  const fileMeta = extractFileMeta(container, directUrl);

  const button = createDownloadButton(container, directUrl, fileMeta);
  container.appendChild(button);
  settleOnCard(button);
}
