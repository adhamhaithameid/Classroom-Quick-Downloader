// filepath: extension/entrypoints/popup/LevelBoard.tsx
/**
 * LEVEL BOARD: the chalkboard of the popup. A canvas has no text for a screen
 * reader, so the same words stand in a hidden line.
 */
import { useEffect, useRef, useState } from 'react';
import { loadDownloadStats, watchDownloadStats } from '../../src/history/download-stats';
import { celebrationUsesConfetti as allowsMotion } from '../../src/celebration/confetti';
import { Board } from './board-canvas';
import { boardInfo } from './board-info';
import { useLevelUp } from './use-level-up';
import { say } from './words';

export function LevelBoard({ isCalm, celebrates }: { isCalm: boolean; celebrates: boolean }) {
  const [count, setCount] = useState<number | null>(null);
  const won = useLevelUp();
  const canvas = useRef<HTMLCanvasElement>(null);
  const eraser = useRef<HTMLDivElement>(null);
  const stick = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);
  const played = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    void loadDownloadStats().then(({ stats }) => {
      if (alive) setCount(stats.lifetimeCount);
    });
    const unwatch = watchDownloadStats((stats) => setCount(stats.lifetimeCount));
    return () => {
      alive = false;
      unwatch();
    };
  }, []);

  useEffect(() => {
    board.current = Board.create({ canvas: canvas.current!, eraser: eraser.current!, stick: stick.current! });
    return () => board.current?.stop();
  }, []);

  useEffect(() => {
    if (count === null) return;
    let alive = true;
    const isNewLevel = won !== null && played.current !== won;
    const draw = (): void => {
      if (!alive) return;
      if (isNewLevel && celebrates && allowsMotion(isCalm)) void board.current?.levelUp(won - 1, count);
      else board.current?.show(count);
      if (isNewLevel) played.current = won;
    };
    // Without its font the chalk would be drawn in another one, and stay so.
    if (document.fonts === undefined) draw();
    else document.fonts.load('700 30px "Cabin Sketch"', 'Level 1').then(draw, draw);
    return () => {
      alive = false;
    };
  }, [count, won, isCalm, celebrates]);

  const info = boardInfo(count ?? 0);
  return (
    <section className="cqd-board" aria-label={say('level')}>
      <div className="cqd-slate" aria-hidden="true">
        <canvas ref={canvas} />
        <div className="cqd-stick" ref={stick} />
        <div className="cqd-eraser" ref={eraser} />
      </div>
      {count !== null && (
        <p className="cqd-sr cqd-board-text">
          {say('level')} {info.level}{info.name && `, ${info.name}`}. {info.line}.
        </p>
      )}
      <p className="cqd-sr cqd-level-news" role="status">
        {won !== null && say('levelReached', { level: boardInfo(won).level, name: boardInfo(won).name })}
      </p>
    </section>
  );
}
