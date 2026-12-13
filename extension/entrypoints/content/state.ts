// filepath: extension/entrypoints/content/state.ts
/**
 * Global state management for the content script.
 */

import type { PendingButton } from './types';
import { getCancelHoldDelayMs } from '../utils/analytics';

// --- URL PATTERNS ---

/** Pattern to match Google Classroom URLs */
// honestly this is the only one I understand
export const CLASSROOM_URL_PATTERN = /^https:\/\/classroom\.google\.com\//;

/** Selector for Drive anchors */
export const DRIVE_ANCHOR_SELECTOR = [
  'a[href*="https://drive.google.com"]',
  'a[href*="//drive.google.com"]',
  'a[href*="classroom.google.com/drive"]',
  'a[href*="docs.google.com/document/"]',
  'a[href*="docs.google.com/presentation/"]',
  'a[href*="docs.google.com/drawings/"]',
  'a[href*="docs.google.com/spreadsheets/"]',
  'a[href*="/file/d/"]',
].join(', ');

/** Selector for attachment containers */
// CSS selectors make me cry
export const ATTACHMENT_CONTAINER_SELECTOR = [
  '[data-attachment-id]',
  '.luto0c',
  '.KlRXdf',
  '.z3vRcc',
  '.VfPpkd-aPP78e',
  '[data-drive-id]',
  '[data-id][data-item-id]',
  '[data-resource-id]',
  '[data-submission-attachment-id]',
  '.nQ1Fvb',  // Student Work file card container
  '.ndfuHe',  // Student Work attachment wrapper
].join(', ');

/** Patterns to identify Drive URLs. The last entry is scoped to Google hosts:
 *  a bare /file/d/ match made ANY external link look like a Drive file, and
 *  the download validator then rejected it — a button that can only produce
 *  a dead end. External links never get download buttons.
 *
 *  Every pattern is anchored with `^` and the last one is limited to the
 *  Drive and Docs hosts. Unanchored, a link such as
 *  `https://script.google.com/…/exec?r=https://drive.google.com/file/d/x`
 *  matched because the Drive URL sat in its query string. */
export const DRIVE_URL_PATTERNS: RegExp[] = [
  /^https:\/\/drive\.google\.com\/(?:u\/\d+\/)?(?:file\/d\/|open\?|uc\?)/,
  /^https:\/\/classroom\.google\.com\/drive\//,
  /^https:\/\/docs\.google\.com\/(?:u\/\d+\/)?(?:document|presentation|drawings|spreadsheets)\/d\//,
  /^https:\/\/(?:drive|docs)\.google\.com\/[^/]*\/file\/d\/[A-Za-z0-9_-]+/,
];

// --- DOM ATTRIBUTES ---

export const INJECTED_ATTR = 'data-cqd-injected';
export const PROCESSED_ATTR = 'data-cqd-processed';

// --- TIMING CONSTANTS ---
// magic numbers
export const RESCAN_DEBOUNCE_MS = 150;
export const LOADING_MIN_MS = 600;
export const FEEDBACK_SUCCESS_MS = 2000;
export const FEEDBACK_ERROR_MS = 3000;
export const FEEDBACK_CANCELLED_MS = 1500;
export const MAX_TERMINAL_STATE_MS = 5000;

// --- GLOBAL STATE ---

/** Timeout ID for scan debouncing */
export let scanTimeoutId: number | null = null;
export function setScanTimeoutId(id: number | null) { scanTimeoutId = id; }

/** MutationObserver instance */
export let observer: MutationObserver | null = null;
export function setObserver(obs: MutationObserver | null) { observer = obs; }

// S10: rescanIntervalId/setRescanIntervalId deleted — the rescan interval no
// longer exists anywhere; entrypoints hold their own port unsubscribe handles.

/** Map of pending buttons by request ID */
export const pendingButtons = new Map<string, PendingButton>();

/** Sequence for generating request IDs */
// wait what if this overflows in 2038
export let nextRequestSeq = 1;
export function getNextRequestId(): string {
  return `cqd-${Date.now()}-${nextRequestSeq++}`;
}

// --- EXTENSION STATE ---

/** Whether the user wants CQD enabled on this tab */
export let desiredEnabled = true;
export function setDesiredEnabled(enabled: boolean) { desiredEnabled = enabled; }

/** Whether CQD is actually active */
export let effectiveEnabled = false;
export function setEffectiveEnabled(enabled: boolean) { effectiveEnabled = enabled; }

/** Whether CQD has been initialized */
export let initialized = false;
export function setInitialized(init: boolean) { initialized = init; }

/** Global extension on/off state */
export let globalEnabled = true;
export function setGlobalEnabled(enabled: boolean) { globalEnabled = enabled; }

/** Cancel hold delay in ms */
export let cancelHoldDelayMs = 1000;
getCancelHoldDelayMs().then((ms) => {
  cancelHoldDelayMs = ms;
}).catch(() => { /* ignore */ });
