/**
 * ============================================================================
 * FAILURE COPY — the one errorCode → user-facing-copy registry
 * (bead 0h4d.1.4, plan docs/superpowers/plans/2026-09-28-failure-reasons-ui.md)
 * ============================================================================
 *
 * Pure data (core-eligible under ADR-0007: no imports, no randomness). Every
 * classified failure the flow can settle on has an entry — tests/failure-
 * copy.test.ts fails on a taxonomy class without one, so a new class cannot
 * ship generic copy. The background composes userMessage from here; the
 * content funnel (message-handler) already renders it on the button.
 */

import type { FailureKind } from '../../contracts/download';

export interface FailureCopy {
  /** What happened, in one clause. */
  title: string;
  /** What the user should do next — a verb, never a stack trace. */
  action: string;
}

export const FAILURE_COPY: Record<string, FailureCopy> = {
  // ── chrome.downloads permanent interrupt classes ────────────────────────
  FILE_FAILED: {
    title: 'The file could not be saved.',
    action: 'Try downloading it again.',
  },
  STORAGE_FULL: {
    title: 'Your disk is full.',
    action: 'Free up some space and try again.',
  },
  CRASH: {
    title: 'The browser crashed during the download.',
    action: 'Try again.',
  },
  SERVER_BAD_CONTENT: {
    title: 'The file is no longer available at its source.',
    action: 'Ask the teacher to re-upload it.',
  },
  FILE_VIRUS_INFECTED: {
    title: 'The file is infected and was blocked by your browser.',
    action: 'Contact your teacher.',
  },
  FILE_BLOCKED: {
    title: 'Your browser blocked this file type for security reasons.',
    action: 'Download it from Drive directly.',
  },
  // Plan R4: the browsers' real interrupt names (chrome.downloads and
  // Firefox share them). STORAGE_FULL above is kept for older callers.
  FILE_NO_SPACE: {
    title: 'Your disk is full.',
    action: 'Free up some space and try again.',
  },
  FILE_ACCESS_DENIED: {
    title: 'The browser could not write to your downloads folder.',
    action: 'Check the folder in your browser settings and try again.',
  },
  FILE_NAME_TOO_LONG: {
    title: 'The file name is too long for your system.',
    action: 'Try again; the name will be shortened.',
  },
  FILE_TOO_LARGE: {
    title: 'The file is too large for your downloads folder.',
    action: 'Pick a folder on a drive with more room and try again.',
  },
  FILE_SECURITY_CHECK_FAILED: {
    title: 'Your browser could not finish its security check on the file.',
    action: 'Try again in a moment.',
  },
  FILE_TOO_SHORT: {
    title: 'The download arrived incomplete.',
    action: 'Try again.',
  },
  SERVER_CERT_PROBLEM: {
    title: 'The connection to the file server was not secure.',
    action: 'Check your network and try again.',
  },
  SERVER_UNAUTHORIZED: {
    title: 'The file server asked you to sign in.',
    action: 'Sign in to Google in this browser and try again.',
  },
  NETWORK_INVALID_REQUEST: {
    title: 'The file link was not accepted by the server.',
    action: 'Open it in Drive and download it from there.',
  },

  // ── chrome.downloads transient classes (shown when retries are exhausted) ─
  NETWORK_FAILED: {
    title: 'The network dropped during the download.',
    action: 'Check your connection and try again.',
  },
  SERVER_FAILED: {
    title: 'The server failed during the download.',
    action: 'Try again in a moment.',
  },
  NETWORK_TIMED_OUT: {
    title: 'The connection timed out during the download.',
    action: 'Check your connection and try again.',
  },
  NETWORK_TIMEOUT: {
    title: 'The connection timed out during the download.',
    action: 'Check your connection and try again.',
  },
  NETWORK_DISCONNECTED: {
    title: 'Your device went offline during the download.',
    action: 'Reconnect and try again.',
  },
  NETWORK_SERVER_DOWN: {
    title: 'The file server stopped answering.',
    action: 'Try again in a moment.',
  },
  SERVER_UNREACHABLE: {
    title: 'The file server could not be reached.',
    action: 'Check your connection and try again.',
  },
  SERVER_CONTENT_LENGTH_MISMATCH: {
    title: 'The server sent a different amount of data than it announced.',
    action: 'Try again.',
  },
  FILE_TRANSIENT_ERROR: {
    title: 'Your system had a short problem saving the file.',
    action: 'Try again.',
  },
  USER_SHUTDOWN: {
    title: 'The browser closed during the download.',
    action: 'Try again.',
  },

  // ── flow-level classes ───────────────────────────────────────────────────
  INVALID_URL: {
    title: 'This link is not a downloadable file.',
    action: 'Open it in Drive and download it from there.',
  },
  BROWSER_START_FAIL: {
    title: 'The browser blocked the download.',
    action: 'Check site permissions and try again.',
  },
  BROWSER_START_FAIL_DIRECT: {
    title: 'The browser blocked the download.',
    action: 'Check site permissions and try again.',
  },
  DOWNLOAD_START_TIMEOUT: {
    title: 'The download could not be started — the source never responded.',
    action: 'Try again.',
  },
  AUTH_ALL_FAILED: {
    title: 'Access was denied for all your Google accounts.',
    action: 'Open the file directly in Drive to confirm you can access it.',
  },
  SIZE_MISMATCH: {
    title: 'The download arrived incomplete and retrying did not fix it.',
    action: 'Try again.',
  },
  // ── new download engine: what the failure page said (page-sort.ts) ─────
  DRIVE_QUOTA: {
    title: 'Too many people downloaded this file today, so Drive paused downloads of it.',
    action: 'Try again tomorrow, or ask the teacher for a copy.',
  },
  DRIVE_VIRUS_SCAN: {
    title: 'Drive could not scan this large file and would not release it.',
    action: 'Open it in Drive and choose Download anyway.',
  },
  DRIVE_SIGN_IN: {
    title: 'None of your signed-in Google accounts could open this file.',
    action: 'Sign in with your school account and try again.',
  },
  DRIVE_NO_ACCESS: {
    title: 'Your Google accounts do not have access to this file.',
    action: 'Open it in Drive and request access from the teacher.',
  },
  DRIVE_LOCKED: {
    title: 'The teacher locked downloads for this file.',
    action: 'Open it in Drive to read it, or ask the teacher for a copy.',
  },
  DRIVE_NOT_FOUND: {
    title: 'This file was deleted or moved.',
    action: 'Ask the teacher to share it again.',
  },
  DOWNLOAD_STALLED: {
    title: 'The download stopped receiving data.',
    action: 'Check your connection and try again.',
  },
  AUTH_CHECK: {
    title: 'Classroom sign-in is required.',
    action: 'Sign in to Classroom and try again.',
  },
};

/**
 * Plan R4: interrupt classes that a retry can fix. NETWORK_TIMEOUT is the
 * name the browsers use; NETWORK_TIMED_OUT stays for older records.
 */
export const TRANSIENT_INTERRUPTS: ReadonlySet<string> = new Set([
  'NETWORK_FAILED',
  'NETWORK_TIMEOUT',
  'NETWORK_TIMED_OUT',
  'NETWORK_DISCONNECTED',
  'NETWORK_SERVER_DOWN',
  'SERVER_FAILED',
  'SERVER_UNREACHABLE',
  'SERVER_CONTENT_LENGTH_MISMATCH',
  'FILE_TRANSIENT_ERROR',
]);

export function isTransientInterrupt(errorCode?: string): boolean {
  return !!errorCode && TRANSIENT_INTERRUPTS.has(errorCode);
}

/** Resolve copy for an errorCode; undefined for unknown codes (callers fall back). */
export function failureCopyFor(errorCode?: string): FailureCopy | undefined {
  if (!errorCode) return undefined;
  return FAILURE_COPY[errorCode] ?? FAILURE_COPY[errorCode.replace(/^(BROWSER_START_FAIL)_[A-Z]+$/, '$1')];
}

/**
 * The user-facing sentence: title + action. Never contains the raw code.
 */
export function composeFailureMessage(errorCode?: string): string {
  const copy = failureCopyFor(errorCode);
  if (!copy) return '';
  return `${copy.title} ${copy.action}`;
}

/** Code shown to the user when a page verdict ends the job. */
export const VERDICT_CODE: Record<FailureKind, string> = {
  quota: 'DRIVE_QUOTA',
  'virus-scan': 'DRIVE_VIRUS_SCAN',
  'sign-in': 'DRIVE_SIGN_IN',
  'no-access': 'DRIVE_NO_ACCESS',
  locked: 'DRIVE_LOCKED',
  'not-found': 'DRIVE_NOT_FOUND',
  network: 'NETWORK_FAILED',
  'blocked-url': 'INVALID_URL',
  'browser-refused': 'BROWSER_START_FAIL',
  truncated: 'SIZE_MISMATCH',
  'start-timeout': 'DOWNLOAD_START_TIMEOUT',
  stalled: 'DOWNLOAD_STALLED',
  cancelled: 'USER_CANCELED',
  unknown: 'AUTH_ALL_FAILED',
};
