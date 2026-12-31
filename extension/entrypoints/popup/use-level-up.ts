// filepath: extension/entrypoints/popup/use-level-up.ts
/**
 * A level that the user reached and did not see yet. The popup and an open
 * Classroom page can both celebrate it. The one whose claim the background
 * accepts plays it. A claim without an answer plays nothing, and the level waits.
 */
import { useEffect, useRef, useState } from 'react';
import { claimMilestoneCelebration, loadDownloadStats, watchDownloadStats } from '../../src/history/download-stats';

/** The number of files of the new level, or null. */
export function useLevelUp(): number | null {
  const [won, setWon] = useState<number | null>(null);
  const claimed = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const claim = async (pending: number | null): Promise<void> => {
      // Storage can report the same record more than once.
      if (pending === null || claimed.current === pending) return;
      claimed.current = pending;
      const answer = await claimMilestoneCelebration();
      if (alive && answer.ok && answer.claimed && answer.milestone !== null) setWon(answer.milestone);
    };
    const unwatch = watchDownloadStats((stats) => void claim(stats.milestonePending));
    void loadDownloadStats().then(({ stats }) => (alive ? claim(stats.milestonePending) : undefined));
    return () => {
      alive = false;
      unwatch();
    };
  }, []);

  return won;
}
