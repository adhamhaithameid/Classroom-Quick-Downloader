/**
 * `bump(name)`: count one thing for the daily message. Safe in every context. A
 * page or the popup hands it to the background, which keeps the record and only
 * after a yes (entrypoints/background/daily.ts).
 */
import type { DailyName } from './daily-contract';

export const DAILY_BUMP = 'CQD_DAILY_BUMP';
export const DAILY_SAID_NO = 'CQD_DAILY_SAID_NO';

type Deliver = (name: DailyName, count: number) => void;

let deliver: Deliver = (name, count) => {
  void chrome.runtime.sendMessage({ type: DAILY_BUMP, name, count }, () => void chrome.runtime.lastError);
};

/** The background counts directly: a message to itself never arrives. */
export function deliverBumpsTo(target: Deliver): void {
  deliver = target;
}

/** Never throws: a counter must not break a download. */
export function bump(name: DailyName, count = 1): void {
  try {
    deliver(name, count);
  } catch {
    // An old tab after an update has no background to talk to.
  }
}

const done = new Set<DailyName>();
/** For what a page repeats all the time: once for each page load. */
export function bumpOnce(name: DailyName): void {
  if (done.has(name)) return;
  done.add(name);
  bump(name);
}

/** "No thanks", or the switch turned off: the background counts that one answer. */
export function tellSaidNo(): void {
  try {
    void chrome.runtime.sendMessage({ type: DAILY_SAID_NO }, () => void chrome.runtime.lastError);
  } catch {
    // No background to talk to.
  }
}
