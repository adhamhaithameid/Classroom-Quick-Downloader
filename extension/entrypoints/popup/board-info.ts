// filepath: extension/entrypoints/popup/board-info.ts
/** What the chalkboard says for a number of files. No canvas here. */
import { formatMilestoneCount, levelFor, MILESTONE_LADDER } from '../../src/history/download-stats';
import { levelName } from '../../src/history/level-names';

export interface BoardInfo {
  level: number;
  name: string;
  /** Where this level starts, and the next one. Null: the last level. */
  from: number;
  to: number | null;
  /** 0 to 1. */
  part: number;
  line: string;
}

export function boardInfo(count: number): BoardInfo {
  const level = levelFor(count);
  const from = level > 0 ? MILESTONE_LADDER[level - 1]! : 0;
  const to = MILESTONE_LADDER[level] ?? null;
  const left = to === null ? 0 : to - count;
  let line = 'Every level reached';
  if (level === 0) line = 'Download your first file';
  else if (to !== null) line = `${formatMilestoneCount(left)} ${left === 1 ? 'file' : 'files'} to Level ${level + 1}`;
  return { level, name: levelName(level), from, to, part: to === null ? 1 : (count - from) / (to - from), line };
}
