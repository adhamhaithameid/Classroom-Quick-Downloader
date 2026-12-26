// filepath: extension/src/problems/report-problem.ts
/** Send a problem to the background, which keeps it and reports it. */
import { PROBLEM_MESSAGE, describeProblem, problemKey, type Problem } from './problem';

/** A broken loop on one page must not flood the background. */
const MAX_PER_PAGE = 10;

const seen = new Set<string>();
let deliver: (problem: Problem) => void = (problem) => {
  chrome.runtime.sendMessage({ type: PROBLEM_MESSAGE, problem }, () => void chrome.runtime.lastError);
};

/** The background keeps problems itself: a message to itself never arrives. */
export function deliverProblemsTo(target: (problem: Problem) => void): void {
  deliver = target;
}

/** Never throws, so a catch block can call it without a second catch. */
export function reportProblem(place: string, error?: unknown): void {
  try {
    const problem = describeProblem(place, error);
    const key = problemKey(problem);
    if (seen.has(key) || seen.size >= MAX_PER_PAGE) return;
    seen.add(key);
    deliver(problem);
  } catch {
    // An old tab after an update has no background to talk to.
  }
}

/**
 * Report errors that nothing caught. A content script also hears the errors of
 * Classroom itself, so only an error with a line of our own files counts.
 */
export function watchUncaughtProblems(place: string, scope: Pick<typeof globalThis, 'addEventListener'> = globalThis): void {
  const report = (error: unknown): void => {
    if (/context invalidated/i.test(String((error as Error | undefined)?.message))) return;
    if (describeProblem(place, error).at) reportProblem(place, error);
  };
  scope.addEventListener?.('error', (event) => report((event as ErrorEvent).error));
  scope.addEventListener?.('unhandledrejection', (event) => report((event as PromiseRejectionEvent).reason));
}
