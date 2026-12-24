// filepath: extension/src/engines/auto/auto-engine.ts
/**
 * AUTO: the default engine choice. It runs V4 and checks the result on the
 * real page. When V4 fails there, Legacy takes over until the page reloads.
 *
 * V4 fails when it throws while it starts, throws again and again while it
 * follows the page, or leaves a page with file cards without one button.
 *
 * The browser is part of V4 itself (the API assist and the save path ask what
 * the browser can do), so Auto does not read the browser name. A failed
 * download is no reason to change the engine: Legacy saves through the same
 * download engine, and the classic one started a refused file many times.
 */

import { engineRegistry } from '../engine-registry';
import { isEngineMode } from '../engine-profile';
import { setPageFallback } from './page-fallback';

/** Files of the page that need no Classroom class name to be recognised. */
const CARD_LINKS = '[data-attachment-id] a[href], [data-submission-attachment-id] a[href], a[aria-label][href]';
const FILE_URL = /\/file\/d\/|docs\.google\.com\/(?:document|presentation|spreadsheets|drawings)\/(?:u\/\d+\/)?d\//;
const ANY_FILE_BUTTON = '.cqd-download-btn';

/** Google fills a page in steps: two empty checks, not one, mean a failure. */
export const CHECK_DELAYS_MS = [4000, 8000] as const;
export const MAX_UPDATE_ERRORS = 3;

export function isAutoChoice(stored: unknown): boolean {
  return !isEngineMode(stored);
}

const isShown = (el: Element) => el.getClientRects().length > 0;

/**
 * True when the page shows file cards and no engine put a button on any. Google
 * keeps earlier pages in the document, so a button that is not shown does not count.
 */
export function pageLacksButtons(root: ParentNode = document): boolean {
  if ([...root.querySelectorAll(ANY_FILE_BUTTON)].some(isShown)) return false;
  return [...root.querySelectorAll<HTMLAnchorElement>(CARD_LINKS)].some(
    (link) => FILE_URL.test(link.href) && isShown(link),
  );
}

export interface AutoEngine {
  /** The page engine is ready for a new view. */
  viewReady(): void;
  /** The view ended: another page, another engine, or the extension is off. */
  viewGone(): void;
  /** The page engine threw. */
  engineFailed(phase: 'start' | 'update'): void;
  /** The stored choice changed. */
  setAuto(auto: boolean): void;
}

export function createAutoEngine(auto: boolean): AutoEngine {
  let isAuto = auto;
  let updateErrors = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const stopChecks = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const active = () => isAuto && engineRegistry.getMode() === 'v4';

  function fallBack(reason: string): void {
    if (!active()) return;
    stopChecks();
    console.warn(`[CQD Auto] V4 failed on this page (${reason}). Legacy takes over until the next reload.`);
    // V4 cleans up first, then the Legacy scripts start.
    engineRegistry.setMode('legacy');
    setPageFallback(true);
  }

  return {
    viewReady() {
      stopChecks();
      updateErrors = 0;
      if (!active()) return;
      let empty = 0;
      timers = CHECK_DELAYS_MS.map((delay) =>
        setTimeout(() => {
          if (!pageLacksButtons()) return;
          empty += 1;
          if (empty === CHECK_DELAYS_MS.length) fallBack('file cards without buttons');
        }, delay),
      );
    },
    viewGone: stopChecks,
    engineFailed(phase) {
      if (phase === 'start') return fallBack('error at start');
      updateErrors += 1;
      if (updateErrors >= MAX_UPDATE_ERRORS) fallBack('repeated errors');
    },
    setAuto(next) {
      isAuto = next;
      stopChecks();
      setPageFallback(false);
    },
  };
}
