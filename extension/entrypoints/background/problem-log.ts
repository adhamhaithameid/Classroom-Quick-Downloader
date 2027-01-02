// filepath: extension/entrypoints/background/problem-log.ts
/**
 * PROBLEM LOG: keeps the last problems on the device for the Diagnostics page,
 * and reports new ones to our worker.
 *
 * Reports follow the "Share anonymous usage stats" switch. They carry no
 * install id. The limits protect the free plan of the worker: a problem is sent
 * once per day and install, in at most three requests.
 */
import { isUsageStatsAllowed } from '../../src/privacy/usage-stats-consent';
import { PROBLEM_LOG_KEY, PROBLEM_MESSAGE, problemKey, readProblem, type LoggedProblem, type Problem } from '../../src/problems/problem';
import { deliverProblemsTo, watchUncaughtProblems } from '../../src/problems/report-problem';
import { WORKER_BASE_URL } from '../utils/analytics/constants';
import { detectBrowser, detectOS, getExtensionVersion } from '../utils/analytics/detection';
import { loadConfig } from '../utils/analytics/storage';

export const PROBLEM_ALARM = 'CQD_PROBLEMS_SEND';
const KEEP = 20;
const MAX_WAITING = 10;
const MAX_REQUESTS_PER_DAY = 3;

interface ProblemState {
  day: string;
  requests: number;
  sent: string[];
  waiting: LoggedProblem[];
  recent: LoggedProblem[];
}

const today = (now: number): string => new Date(now).toISOString().slice(0, 10);

async function load(now: number): Promise<ProblemState> {
  const stored = (await chrome.storage.local.get(PROBLEM_LOG_KEY))?.[PROBLEM_LOG_KEY] as Partial<ProblemState> | undefined;
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);
  const sameDay = stored?.day === today(now);
  return {
    day: today(now),
    requests: sameDay ? Number(stored?.requests) || 0 : 0,
    sent: sameDay ? list(stored?.sent) : [],
    waiting: list(stored?.waiting),
    recent: list(stored?.recent),
  };
}

const save = (state: ProblemState): Promise<void> => chrome.storage.local.set({ [PROBLEM_LOG_KEY]: state });

function add(list: LoggedProblem[], problem: Problem, now: number): LoggedProblem[] {
  const key = problemKey(problem);
  const count = (list.find((p) => problemKey(p) === key)?.count ?? 0) + 1;
  return [{ ...problem, count, lastAt: now }, ...list.filter((p) => problemKey(p) !== key)];
}

// Two problems at the same moment must not overwrite each other in storage.
let queue: Promise<unknown> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  const done = queue.then(work).catch(() => undefined);
  queue = done;
  return done;
}

export function keepProblem(problem: Problem, now = Date.now()): Promise<void> {
  return inTurn(async () => {
    const state = await load(now);
    state.recent = add(state.recent, problem, now).slice(0, KEEP);
    // Only what happens after a yes waits to be sent. `recent` stays on the device.
    if (!(await isUsageStatsAllowed())) state.waiting = [];
    else if (!state.sent.includes(problemKey(problem))) {
      state.waiting = add(state.waiting, problem, now).slice(0, MAX_WAITING);
      // A Google change breaks many installs in one moment: spread the requests.
      if (!(await chrome.alarms.get(PROBLEM_ALARM))) {
        await chrome.alarms.create(PROBLEM_ALARM, { delayInMinutes: 2 + Math.random() * 28 });
      }
    }
    await save(state);
  });
}

export function sendProblems(now = Date.now()): Promise<void> {
  return inTurn(async () => {
    const state = await load(now);
    if (!state.waiting.length || state.requests >= MAX_REQUESTS_PER_DAY) return;
    if (!(await isUsageStatsAllowed()) || !(await loadConfig()).remoteEnabled) {
      await save({ ...state, waiting: [] });
      return;
    }
    // Count first: a worker that fails must not get the same request again and again.
    state.requests += 1;
    await save(state);
    const response = await fetch(`${WORKER_BASE_URL}/problems`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        version: getExtensionVersion(),
        browser: detectBrowser(),
        os: await detectOS(),
        problems: state.waiting.map(({ place, name, at, count }) => ({ place, name, at, count })),
      }),
    });
    if (response.ok) await save({ ...state, waiting: [], sent: [...state.sent, ...state.waiting.map(problemKey)] });
  });
}

export function installProblemLog(): void {
  deliverProblemsTo((problem) => void keepProblem(problem));
  watchUncaughtProblems('background.uncaught');
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === PROBLEM_ALARM) void sendProblems();
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || message?.type !== PROBLEM_MESSAGE) return false;
    const problem = readProblem(message.problem);
    if (problem) void keepProblem(problem);
    return false;
  });
}
