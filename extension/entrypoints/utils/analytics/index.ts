/**
 * What happens when a download ends: the local counts of the popup, and the
 * counts of the daily message (src/privacy/daily-bump.ts). Nothing is sent
 * from here.
 */

import { kindOfExtension, REASONS } from '../../../src/privacy/daily-contract';
import { bump } from '../../../src/privacy/daily-bump';
import type { RecordDownloadEventInput } from './types';
import { detectLanguage } from './detection';
import { updateLocalStats } from './flush';

export type { LocalStats, RecordDownloadEventInput, DownloadSource } from './types';

// One at a time: two downloads must not overwrite each other's counts.
let opChain: Promise<void> = Promise.resolve();

function sanitizeField(value: string, maxLen: number, pattern: RegExp): string {
  const trimmed = String(value).trim().toLowerCase();
  return trimmed && trimmed.length <= maxLen && pattern.test(trimmed) ? trimmed : 'unknown';
}

/** Under 5 s, 5 to 30 s, more. */
const waitGroup = (ms: number): number => (ms < 5000 ? 0 : ms <= 30_000 ? 1 : 2);

/** Fire-and-forget: download logic and UI do not wait for this. */
export function recordDownloadEvent(input: RecordDownloadEventInput): void {
  const fileType = sanitizeField(input.type || 'unknown', 24, /^[a-z0-9._-]+$/);
  // The user stopped it in the browser: not a failure.
  if (input.status === 'cancelled') bump('cancel');
  else {
    if (input.status === 'success') {
      bump('ok');
      bump(`kind.${kindOfExtension(fileType)}`);
      bump(`wait.${waitGroup(input.duration_ms ?? 0)}`);
    } else {
      bump('fail');
      if (input.error_type) bump(`why.${REASONS.includes(input.error_type) ? input.error_type : 'other'}`);
    }
    if ((input.retries ?? 0) > 0) bump('retried');
  }
  const event = {
    status: input.status,
    file_type: fileType,
    duration_ms: input.duration_ms ?? 0,
    bypass_used: input.bypass_used ?? false,
    error_type: input.error_type ? sanitizeField(input.error_type, 32, /^[a-z0-9._-]+$/) : undefined,
    language: sanitizeField(detectLanguage(), 10, /^[a-z0-9-]+$/),
  };
  opChain = opChain.then(() => updateLocalStats(event)).catch(() => undefined);
}

/** How long a click can still be taken back. */
export async function getCancelHoldDelayMs(): Promise<number> {
  return 1000;
}
