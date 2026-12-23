// filepath: extension/src/ui/download-button/group-view.ts
/**
 * What a post or class button shows for a run of files. All group runners (V1,
 * V2, student work, class) hand over their counts and get the same result.
 */
import { setDownloadButtonState, type ButtonState } from './button';

export interface GroupCounts {
  /** A run is going, or its result is still on screen. */
  active: boolean;
  /** At least one file still runs or waits. */
  busy: boolean;
  cancelled: boolean;
  done: number;
  failed: number;
  total: number;
}

export function groupStateOf(counts: GroupCounts): ButtonState {
  if (counts.cancelled) return 'cancelled';
  if (!counts.active) return 'idle';
  if (counts.busy || counts.done + counts.failed < counts.total) return 'loading';
  return counts.failed > 0 ? 'error' : 'success';
}

export function showGroup(button: HTMLButtonElement, counts: GroupCounts): ButtonState {
  const state = groupStateOf(counts);
  const { done, failed, total } = counts;
  setDownloadButtonState(button, state, { done, failed, total });
  return state;
}
