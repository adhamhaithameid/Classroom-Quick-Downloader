// filepath: extension/src/ui/download-button/button.ts
/**
 * DOWNLOAD BUTTON: the one button that every engine draws.
 *
 * V1, V2, V3, V4, the student-work pages and the class button all build their
 * buttons here, change them here, and share the one stylesheet (sheet.ts). So
 * a change of engine never changes what the user sees.
 *
 * Each scope has its own words, so nobody has to guess how much will download:
 *   file   "Download"                a circle on each file; the word opens on hover
 *   post   "Download post"           on each post with two files or more
 *   topic  "Download topic"          on each topic of Classwork (a post button for its posts)
 *   page   "Download all"            once, under "Upcoming" (a post button for every post)
 *   class  "Download all classroom"  once, in the class header
 *
 * The state is `data-state`, and the stylesheet reads nothing else. The older
 * cqd-* state classes stay on the button for the engines that look for them.
 */

import { classButtonLabel, filesLabel, pageButtonLabel, postButtonLabel, topicButtonLabel, uiText } from '../../v2/render/ui-text';
import { injectButtonSheet } from './sheet';

export type ButtonScope = 'file' | 'post' | 'class';
export type ButtonState = 'idle' | 'loading' | 'trying' | 'success' | 'error' | 'cancelled';

export interface StateDetails {
  /** Post and class only: the step, when it is not "Downloading…". */
  label?: string;
  /** Why it failed, or what it is doing. */
  message?: string;
  /** Post and class only. */
  done?: number;
  failed?: number;
  total?: number;
}

/** A click this soon after the start is a double click, not a cancel. */
export const CANCEL_ARM_MS = 700;

function span(className: string, ...children: Node[]): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.append(...children);
  return el;
}

/** Class names per scope. The engines and the browser tests look these up. */
const PARTS: Record<ButtonScope, { button: string; icon: string; label: string; sub: string }> = {
  file: { button: 'cqd-download-btn', icon: 'cqd-download-icon', label: 'cqd-label', sub: 'cqd-error-detail' },
  post: {
    button: 'cqd-download-all-btn',
    icon: 'cqd-download-all-icon',
    label: 'cqd-download-all-main',
    sub: 'cqd-download-all-sub',
  },
  class: {
    button: 'cqd-download-class-btn',
    icon: 'cqd-download-all-icon',
    label: 'cqd-download-all-main',
    sub: 'cqd-download-all-sub',
  },
};

/** On <html>: the user switched these buttons off. They stay in the page, because "Download all" of a post works through them. */
export const HIDE_FILE_BUTTONS = 'data-cqd-no-file-buttons';
export const HIDE_POST_BUTTONS = 'data-cqd-no-post-buttons';

const templates = new Map<ButtonScope, HTMLButtonElement>();

function template(scope: ButtonScope): HTMLButtonElement {
  const known = templates.get(scope);
  if (known) return known;
  const parts = PARTS[scope];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `cqd-btn ${parts.button}`;
  button.dataset.cqdScope = scope;
  button.append(span('cqd-icon-wrapper', span(parts.icon)), span(parts.label), span(parts.sub));
  templates.set(scope, button);
  return button;
}

export interface ButtonOptions {
  /** The title of the file, or of the post that the button stands for. */
  name?: string;
  /** Number of files (scopes 'post' and 'class'). */
  count?: number;
  dark?: boolean;
  /** Scope 'post', for more than one post: "Download all" (class, or Classwork) or "Download topic". */
  covers?: 'page' | 'work' | 'topic';
}

/** Build a button in its idle state. The caller adds its own data and clicks. */
export function createDownloadButton(scope: ButtonScope, options: ButtonOptions = {}): HTMLButtonElement {
  injectButtonSheet();
  const button = template(scope).cloneNode(true) as HTMLButtonElement;
  if (options.name) button.dataset.cqdName = options.name;
  if (options.count !== undefined) button.dataset.cqdGroupCount = String(options.count);
  if (options.dark) button.classList.add('cqd-theme-dark');
  if (options.covers) button.dataset.cqdCovers = options.covers;
  setDownloadButtonState(button, 'idle');
  return button;
}

export function scopeOf(button: HTMLElement): ButtonScope {
  if (button.classList.contains(PARTS.post.button)) return 'post';
  return button.classList.contains(PARTS.class.button) ? 'class' : 'file';
}

// ── State ──────────────────────────────────────────────────────────────────

const FILE_CLASS: Record<ButtonState, string> = {
  idle: 'cqd-idle',
  loading: 'cqd-loading',
  trying: 'cqd-trying',
  success: 'cqd-success',
  error: 'cqd-error',
  cancelled: 'cqd-cancelled',
};
const GROUP_CLASS: Record<ButtonState, string> = {
  idle: '',
  loading: 'cqd-all-busy',
  trying: 'cqd-all-busy',
  success: 'cqd-all-success',
  error: 'cqd-all-error',
  cancelled: 'cqd-all-cancelled',
};
const ALL_STATE_CLASSES = [
  ...new Set([...Object.values(FILE_CLASS), ...Object.values(GROUP_CLASS), 'cqd-all-partial']),
].filter(Boolean);

const FINISHED: ReadonlySet<ButtonState> = new Set(['success', 'error', 'cancelled']);

const lastShown = new WeakMap<HTMLElement, string>();
const armTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function getDownloadButtonState(button: HTMLElement): ButtonState {
  return (button.dataset.state as ButtonState | undefined) ?? 'idle';
}

/** True once a click on a working button means "cancel". */
export function isCancelArmed(button: HTMLElement): boolean {
  return button.dataset.cqdCancelable === 'true';
}

function setCancelable(button: HTMLElement, busy: boolean, wasBusy: boolean): void {
  if (busy && wasBusy) return;
  const timer = armTimers.get(button);
  if (timer) clearTimeout(timer);
  armTimers.delete(button);
  delete button.dataset.cqdCancelable;
  if (busy) {
    armTimers.set(
      button,
      setTimeout(() => {
        button.dataset.cqdCancelable = 'true';
      }, CANCEL_ARM_MS),
    );
  }
}

interface Words {
  label: string;
  sub: string;
}

function fileWords(state: ButtonState, details: StateDetails): Words {
  const label = {
    idle: uiText.download,
    loading: uiText.downloading,
    trying: uiText.trying,
    success: uiText.downloaded,
    error: uiText.error,
    cancelled: uiText.cancelled,
  }[state]();
  return { label, sub: state === 'error' ? (details.message ?? uiText.failed()) : '' };
}

function idleLabel(button: HTMLElement): string {
  if (button.dataset.cqdCovers === 'page' || button.dataset.cqdCovers === 'work') return pageButtonLabel();
  if (button.dataset.cqdCovers === 'topic') return topicButtonLabel();
  return scopeOf(button) === 'class' ? classButtonLabel() : postButtonLabel();
}

function groupWords(button: HTMLElement, state: ButtonState, details: StateDetails): Words {
  const total = details.total ?? Number(button.dataset.cqdGroupCount ?? 0);
  const done = details.done ?? 0;
  const failed = details.failed ?? 0;
  const progress = `${done} / ${total}`;
  switch (state) {
    case 'idle':
      return {
        label: idleLabel(button),
        sub: details.message ?? (total > 0 ? filesLabel(total) : ''),
      };
    case 'loading':
    case 'trying':
      return { label: details.label ?? uiText.downloading(), sub: details.message ?? progress };
    case 'cancelled':
      return { label: uiText.cancelled(), sub: details.message ?? '' };
    case 'success':
      return { label: uiText.downloaded(), sub: details.message ?? progress };
    case 'error':
      // Only the files that failed run again, so the count says how many.
      return { label: uiText.tryAgain(), sub: details.message ?? filesLabel(failed) };
  }
}

/**
 * The one way to change what a button shows. A finished file button keeps its
 * result until it goes back to idle, so a late report cannot hide it.
 */
export function setDownloadButtonState(
  button: HTMLButtonElement,
  state: ButtonState,
  details: StateDetails = {},
): void {
  // The runners report on every page change. Writing the same state again would
  // wake every observer on the page, and restart the animation.
  const scope = scopeOf(button);
  const previous = getDownloadButtonState(button);
  if (scope === 'file' && FINISHED.has(previous) && state !== 'idle') return;
  const shown = `${state}|${details.label ?? ''}|${details.message ?? ''}|${details.done ?? ''}|${details.failed ?? ''}|${details.total ?? ''}|${button.dataset.cqdGroupCount ?? ''}`;
  if (lastShown.get(button) === shown) return;
  lastShown.set(button, shown);

  const busy = state === 'loading' || state === 'trying';
  const wasBusy = previous === 'loading' || previous === 'trying';

  button.dataset.state = state;
  button.classList.remove(...ALL_STATE_CLASSES);
  const stateClass = scope === 'file' ? FILE_CLASS[state] : GROUP_CLASS[state];
  if (stateClass) button.classList.add(stateClass);
  // Some files saved, some not: the engines still count that as finished.
  if (scope === 'post' && state === 'error' && (details.done ?? 0) > 0) {
    button.classList.replace('cqd-all-error', 'cqd-all-success');
    button.classList.add('cqd-all-partial');
  }

  button.disabled = state === 'cancelled';
  if (busy) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
  setCancelable(button, busy, wasBusy);

  if (scope !== 'file') setProgress(button, busy ? (details.done ?? 0) / Math.max(1, details.total ?? 1) : 0);

  const words = scope === 'file' ? fileWords(state, details) : groupWords(button, state, details);
  const parts = PARTS[scope];
  const label = button.querySelector<HTMLElement>(`.${parts.label}`);
  const sub = button.querySelector<HTMLElement>(`.${parts.sub}`);
  if (label) {
    label.textContent = words.label;
    label.dataset.cqdCancel = uiText.cancel();
  }
  if (sub) sub.textContent = words.sub;

  setName(button, words, busy);

  if (state !== previous && button === document.activeElement) announce(button.getAttribute('aria-label') ?? '');
}

/**
 * The name has to hold the visible words (WCAG 2.5.3), the file, and what a
 * click does while the button works.
 */
function setName(button: HTMLElement, words: { label: string; sub: string }, busy: boolean): void {
  const isFile = scopeOf(button) === 'file';
  const file = button.dataset.cqdName;
  button.setAttribute('aria-label', [words.label, file, words.sub, busy ? uiText.cancel() : ''].filter(Boolean).join(', '));
  button.title = isFile || file ? [file, words.sub].filter(Boolean).join('\n') : '';
}

/** How far the green fills a post or class button, 0 to 1. */
function setProgress(button: HTMLElement, ratio: number): void {
  button.style.setProperty('--cqd-progress', String(Math.round(Math.max(0, Math.min(1, ratio)) * 100)));
}

// ── Screen reader messages ─────────────────────────────────────────────────

let live: HTMLElement | null = null;

/** Say it once, for the button the user is on (WCAG 4.1.3). */
function announce(text: string): void {
  if (!live?.isConnected) {
    live = document.createElement('div');
    live.className = 'cqd-live';
    live.setAttribute('role', 'status');
    live.setAttribute('data-cqd-injected', 'true');
    document.body.append(live);
  }
  live.textContent = text;
}

// ── Place ──────────────────────────────────────────────────────────────────

/**
 * Put a file button into its place, once it is in the page. On a file card it
 * floats at the end of the card, so the card keeps its size. Beside a link in a
 * sentence it stays in the line.
 */
export function settleOnCard(button: HTMLButtonElement): void {
  const card = button.parentElement;
  if (!card || isSentence(card)) return;
  if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
  button.classList.add('cqd-on-card');
}

/** Text beside the link itself: this is a sentence, not a file card. */
function isSentence(box: Element): boolean {
  return Array.from(box.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim());
}
