/**
 * DAILY MESSAGE: keeps the record, and sends one message on the first use of a
 * day. Only after a yes: without one, nothing is counted and nothing is sent.
 * After "No thanks" (Chrome and Edge) one `{"no":1}` leaves, once.
 */
import { DAILY_PATH, isDailyName, kindOfExtension, NO_MESSAGE, savedGroup, ageGroup, type DailyName, type Past } from '../../src/privacy/daily-contract';
import { DAILY_BUMP, DAILY_SAID_NO, deliverBumpsTo } from '../../src/privacy/daily-bump';
import { addToState, buildMessage, dayOf, emptyState, type DailyState, type Facts } from '../../src/privacy/daily-message';
import { isFirefoxBuild, isUsageStatsAllowed, USAGE_STATS_ANSWERED_KEY, USAGE_STATS_DATA_TYPE, USAGE_STATS_SETTING_KEY } from '../../src/privacy/usage-stats-consent';
import { loadDownloadStats, levelFor } from '../../src/history/download-stats';
import { getHistory } from '../../src/history/history-store';
import { missingAccess } from '../../src/permissions/missing';
import { DEFAULT_SETTINGS, loadSettings } from '../../src/ui/settings/store';
import { WORKER_BASE_URL } from '../utils/analytics/constants';
import { detectBrowser, detectLanguage, detectOS, getExtensionVersion } from '../utils/analytics/detection';
import { loadStats } from '../utils/analytics/storage';
import { downloadOnlyTotals } from '../utils/analytics/download-counts';

export const DAILY_KEY = 'cqd_daily_v1';
/** The day of the install. It stays on the device: only the age group is sent. */
export const INSTALL_DAY_KEY = 'cqd_install_day';
export const SAID_NO_KEY = 'cqd_said_no';
/** Uses that start a send: the user is there. */
const USES: ReadonlySet<string> = new Set(['opened', 'used.popup', 'ok', 'fail']);

const stored = async (key: string): Promise<unknown> => (await chrome.storage.local.get(key))?.[key];
const loadState = async (): Promise<DailyState | undefined> => (await stored(DAILY_KEY)) as DailyState | undefined;
const saveState = (state: DailyState): Promise<void> => chrome.storage.local.set({ [DAILY_KEY]: state });

// One change at a time: two counts must not overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  const done = queue.then(work).catch(() => undefined);
  queue = done;
  return done;
}

const post = (body: unknown): Promise<Response> =>
  fetch(`${WORKER_BASE_URL}${DAILY_PATH}`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export function countDaily(name: DailyName, count = 1, now = Date.now()): Promise<void> {
  return inTurn(async () => {
    if (!(await isUsageStatsAllowed())) return;
    await saveState(addToState((await loadState()) ?? emptyState(), name, count, dayOf(now), getExtensionVersion()));
    if (USES.has(name)) await send(now);
  });
}

async function facts(state: DailyState, day: number): Promise<Facts> {
  const settings = await loadSettings();
  const installDay = (await stored(INSTALL_DAY_KEY)) as number | undefined;
  const { stats, valid } = await loadDownloadStats();
  const local = await loadStats();
  const saved = valid ? stats.lifetimeCount : 0;
  const history = await getHistory();
  const since = installDay ?? (history.length ? dayOf(Math.min(...history.map((row) => row.ts))) : undefined);
  const kinds: Record<string, number> = {};
  for (const [ext, count] of Object.entries(downloadOnlyTotals(local).byType)) kinds[kindOfExtension(ext)] = (kinds[kindOfExtension(ext)] ?? 0) + count;
  const changed = (key: keyof typeof DEFAULT_SETTINGS): boolean => settings[key] !== DEFAULT_SETTINGS[key];
  const off = (
    [
      ['all', changed('downloadAllEnabled')],
      ['flags', changed('commentsFlagEnabled') || changed('editedFlagEnabled') || changed('combinedFlagEnabled')],
      ['due', changed('dueDatesEnabled')],
      ['status', changed('statusTagsEnabled')],
      ['celebrate', changed('celebrationsEnabled')],
      ['icon', changed('liveIconEnabled')],
      ['folder', changed('downloadFolder')],
      ['template', changed('namingTemplate')],
    ] as const
  ).filter(([, isOff]) => isOff).map(([name]) => name);
  const language = detectLanguage();
  const past = (): Past => ({
    saved: savedGroup(saved),
    level: levelFor(saved),
    ...(since !== undefined && { age: ageGroup(day - since) }),
    ...(Object.keys(kinds).length > 0 && { kind: Object.fromEntries(Object.entries(kinds).map(([kind, count]) => [kind, savedGroup(count)])) }),
  });
  return {
    version: getExtensionVersion(),
    browser: detectBrowser(),
    form: (await detectOS()) === 'android' ? 'phone' : 'computer',
    lang: /^[a-z]{2,3}$/.test(language) ? language : 'other',
    noAccess: (await missingAccess()).length > 0,
    off,
    isDark: settings.classroomTheme !== 'light',
    installDay,
    past,
  };
}

/** Send the message of today if it did not arrive yet. No loop: the next use or start tries again. */
async function send(now: number): Promise<void> {
  const state = (await loadState()) ?? emptyState();
  const day = dayOf(now);
  if ((state.sentDay ?? -1) >= day || !(await isUsageStatsAllowed())) return;
  const built = buildMessage(state, day, await facts(state, day));
  if (!built) return;
  const response = await post(built.message);
  // 400 and 413: the same message cannot pass later either.
  if (response.ok || response.status === 400 || response.status === 413) await saveState(built.sent);
}

export const sendDaily = (now = Date.now()): Promise<void> => inTurn(() => send(now));

/** At a start: only a day that has a use and did not arrive is sent again. */
export function retryDaily(now = Date.now()): Promise<void> {
  return inTurn(async () => {
    const state = await loadState();
    if (state?.now?.day === dayOf(now)) await send(now);
  });
}

/** The first saved file of this browser: day 0, day 1 to 7, or later. */
export async function noteSaved(lifetimeCount: number, now = Date.now()): Promise<void> {
  if (lifetimeCount !== 1) return;
  // A counter must never break a download.
  const installDay = (await stored(INSTALL_DAY_KEY).catch(() => undefined)) as number | undefined;
  if (installDay === undefined) return;
  const days = dayOf(now) - installDay;
  await countDaily('firstFile', days <= 0 ? 0 : days <= 7 ? 1 : 2, now);
}

/** "No thanks", or the switch turned off. Once in the life of this install, and never tried again. */
export function sayNo(): Promise<void> {
  return inTurn(async () => {
    if (isFirefoxBuild() || (await stored(SAID_NO_KEY)) === true) return;
    if ((await stored(USAGE_STATS_SETTING_KEY)) !== false) return;
    await chrome.storage.local.set({ [SAID_NO_KEY]: true });
    await post(NO_MESSAGE);
  });
}

/** A "no" deletes what waits on the device. */
function forgetAfterNo(): Promise<void> {
  return inTurn(async () => {
    if (!(await isUsageStatsAllowed())) await chrome.storage.local.remove([DAILY_KEY, INSTALL_DAY_KEY]);
  });
}

export function installDaily(): void {
  deliverBumpsTo((name, count) => void countDaily(name, count));
  chrome.runtime.onInstalled?.addListener((details) => {
    if (details.reason === 'install') void chrome.storage.local.set({ [INSTALL_DAY_KEY]: dayOf(Date.now()) });
    if (details.reason === 'update') void countDaily('updated');
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === DAILY_BUMP && isDailyName(message.name)) void countDaily(message.name, Number(message.count) || 0);
    if (message?.type === DAILY_SAID_NO) void sayNo();
    return false;
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !(USAGE_STATS_SETTING_KEY in changes || USAGE_STATS_ANSWERED_KEY in changes)) return;
    // Only a "no" that the user gave: an answer that was never given deletes nothing.
    if (changes[USAGE_STATS_SETTING_KEY]?.newValue === false) void forgetAfterNo();
    else void sendDaily();
  });
  // Firefox keeps its own answer.
  chrome.permissions?.onRemoved?.addListener((removed) => {
    if ((removed as { data_collection?: string[] }).data_collection?.includes(USAGE_STATS_DATA_TYPE)) void forgetAfterNo();
  });
  void retryDaily();
}
