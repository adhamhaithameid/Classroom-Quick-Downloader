// filepath: extension/entrypoints/content/button-state.ts
/**
 * V1's names for the shared download button (src/ui/download-button). This
 * file adds only the page language.
 */

import type { ButtonState } from './types';
import {
  getDownloadButtonState,
  setDownloadButtonState,
} from '../../src/ui/download-button/button';
import { setUiTranslator } from '../../src/v2/render/ui-text';
import { t } from './i18n';

setUiTranslator((key) => t(key));

export function getButtonState(button: HTMLButtonElement): ButtonState {
  return getDownloadButtonState(button);
}

export function setButtonState(
  button: HTMLButtonElement,
  state: ButtonState,
  options?: { userMessage?: string },
): void {
  setDownloadButtonState(button, state, { message: options?.userMessage });
}
