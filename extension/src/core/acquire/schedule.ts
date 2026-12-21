// filepath: extension/src/core/acquire/schedule.ts
/**
 * ============================================================================
 * SCHEDULE — which jobs start now, and when to look again
 * ============================================================================
 *
 * New download engine, step 5. The old queue lived in the service worker's
 * memory and its retry timers were setTimeout calls, so a worker that went
 * idle mid-batch lost both. Here the plan is computed from the persisted
 * jobs alone: the shell calls planSchedule after every change and on every
 * alarm, admits the jobs it names, and arms one alarm for wakeAt.
 *
 * Rules:
 *   - at most `slots` transfers at once (3, as before);
 *   - starts are spaced by `gapMs`, so Download All does not hit Drive with
 *     a burst of requests from one session;
 *   - first asked, first started.
 */

import type { DownloadJob } from '../../contracts/download';
import { holdsSlot } from './job';

export const DEFAULT_SLOTS = 3;
export const DEFAULT_START_GAP_MS = 400;

export interface ScheduleInput {
  jobs: readonly DownloadJob[];
  now: number;
  /** When the previous transfer was admitted (0 when never). */
  lastStartAt: number;
  slots?: number;
  gapMs?: number;
}

export interface SchedulePlan {
  /** Job ids to admit now, in order. */
  admit: string[];
  /** When the shell should run the plan again (undefined = nothing pending). */
  wakeAt?: number;
}

function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

export function planSchedule(input: ScheduleInput): SchedulePlan {
  const slots = input.slots ?? DEFAULT_SLOTS;
  const gap = input.gapMs ?? DEFAULT_START_GAP_MS;
  let busy = input.jobs.filter(holdsSlot).length;
  let wakeAt: number | undefined;

  for (const job of input.jobs) {
    if (job.phase === 'waiting-retry') wakeAt = earliest(wakeAt, job.retryAt);
    if (holdsSlot(job)) wakeAt = earliest(wakeAt, job.deadlineAt);
  }

  const queued = input.jobs
    .filter((job) => job.phase === 'queued')
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const admit: string[] = [];
  let nextStartAt = input.lastStartAt + gap;
  for (const job of queued) {
    if (busy >= slots) break;
    if (nextStartAt > input.now) {
      wakeAt = earliest(wakeAt, nextStartAt);
      break;
    }
    admit.push(job.id);
    busy += 1;
    // Only the first start is free; the rest of this round waits its turn.
    nextStartAt = input.now + gap;
  }
  return { admit, wakeAt };
}
