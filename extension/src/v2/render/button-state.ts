// filepath: extension/src/v2/render/button-state.ts
/**
 * ============================================================================
 * BUTTON STATE (v2) — the per-file button state machine (z57 S1)
 * ============================================================================
 *
 * Mirrors V1's entrypoints/content/button-state.ts OUTCOME: state lives in
 * CSS classes on the button (cqd-loading / cqd-trying / cqd-success /
 * cqd-error / cqd-cancelled / cqd-cancel), the label carries the human text,
 * and the error detail span carries the failure message. Same state names,
 * same class names, same priority discipline (terminal states win) — so the
 * QA journeys' class assertions and the visual contract carry over to the v2
 * renderer unchanged.
 *
 * Icons are CSS-driven (see button-styles.ts): the class swap changes the
 * icon; no inline background-image juggling.
 */

import { uiText } from './ui-text';

export type V2ButtonState =
  | 'idle'
  | 'loading'
  | 'trying'
  | 'success'
  | 'error'
  | 'cancelled'
  | 'cancel';

const STATE_CLASSES: readonly string[] = [
  'cqd-loading',
  'cqd-trying',
  'cqd-success',
  'cqd-error',
  'cqd-cancelled',
  'cqd-cancel',
];

/** Read the current state from the button's classes (highest priority wins). */
export function getButtonStateV2(button: HTMLElement): V2ButtonState {
  if (button.classList.contains('cqd-success')) return 'success';
  if (button.classList.contains('cqd-error')) return 'error';
  if (button.classList.contains('cqd-cancelled')) return 'cancelled';
  if (button.classList.contains('cqd-cancel')) return 'cancel';
  if (button.classList.contains('cqd-trying')) return 'trying';
  if (button.classList.contains('cqd-loading')) return 'loading';
  return 'idle';
}

/** The visible word for each state. */
const STATE_LABEL: Record<V2ButtonState, () => string> = {
  idle: uiText.download,
  loading: uiText.downloading,
  trying: uiText.trying,
  success: uiText.downloaded,
  error: uiText.error,
  cancelled: uiText.cancelled,
  cancel: uiText.cancel,
};

const TERMINAL: ReadonlySet<V2ButtonState> = new Set(['success', 'error', 'cancelled']);
const BUSY: ReadonlySet<V2ButtonState> = new Set(['loading', 'trying', 'cancel']);

/**
 * Apply a state to a v2 download button: its class, label, failure reason,
 * accessible name and busy flag. `message` is the reason shown with an error.
 * A finished state stays until the button goes back to idle.
 */
export function setButtonStateV2(
  button: HTMLButtonElement,
  state: V2ButtonState,
  options?: { message?: string },
): void {
  if (TERMINAL.has(getButtonStateV2(button)) && state !== 'idle') return;

  button.classList.remove(...STATE_CLASSES);
  button.classList.add(`cqd-${state}`);
  button.disabled = state === 'cancelled';
  // U7: a working button says so to assistive tech; any other state clears it.
  if (BUSY.has(state)) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');

  const text = STATE_LABEL[state]();
  // The reason goes in the detail line only. As a label too, it showed twice
  // and stretched the button across the page.
  const reason = (state === 'error' && options?.message) || '';

  const label = button.querySelector<HTMLElement>('.cqd-label');
  if (label) {
    label.textContent = text;
    // The hover and focus styles show this word in place of the label.
    label.dataset.cqdCancel = uiText.cancel();
  }
  const errorDetail = button.querySelector<HTMLElement>('.cqd-error-detail');
  if (errorDetail) errorDetail.textContent = reason;
  // The accessible name has to follow the state: it replaces the visible text.
  button.setAttribute('aria-label', [text, button.dataset.cqdName, reason].filter(Boolean).join(' '));
}
