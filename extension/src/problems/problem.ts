// filepath: extension/src/problems/problem.ts
/**
 * PROBLEM: one thing that went wrong in the extension, without user content.
 *
 * It holds three facts: the place in our code, the kind of error, and the lines
 * of our own files that were running. The error message, the page address and
 * file names stay out, because a message can contain any of them. See
 * docs/ERROR_REPORTS.md.
 */

export const PROBLEM_MESSAGE = 'CQD_PROBLEM';
export const PROBLEM_LOG_KEY = 'cqd_problems_v1';

export interface Problem {
  /** Fixed name in our code, such as "engine.start". */
  place: string;
  /** The error class, such as "TypeError". */
  name: string;
  /** Up to three lines of our own bundles: "content-scripts/x.js:1:2345". */
  at: string;
}

const PLACE = /^[a-z][a-z0-9.-]{0,39}$/;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const OWN_LINE = /(?:chrome|moz)-extension:\/\/[^/\s]+\/([\w./-]{1,80}:\d{1,7}:\d{1,9})/g;
const LINES = /^(?:[\w./-]{1,80}:\d{1,7}:\d{1,9}(?: < |$)){0,3}$/;

export function describeProblem(place: string, error?: unknown): Problem {
  const { name, stack } = (typeof error === 'object' && error ? error : {}) as { name?: unknown; stack?: unknown };
  const lines = typeof stack === 'string' ? [...stack.matchAll(OWN_LINE)].slice(0, 3).map((m) => m[1]) : [];
  return {
    place: PLACE.test(place) ? place : 'unknown',
    name: typeof name === 'string' && NAME.test(name) ? name : 'Unknown',
    at: lines.join(' < '),
  };
}

/** The same problem, as the background keeps it on the device. */
export interface LoggedProblem extends Problem {
  count: number;
  lastAt: number;
}

/** A message from another script is input: take only what has the right shape. */
export function readProblem(value: unknown): Problem | null {
  const { place, name, at } = (typeof value === 'object' && value ? value : {}) as Record<string, unknown>;
  if (typeof place !== 'string' || typeof name !== 'string' || typeof at !== 'string') return null;
  return PLACE.test(place) && NAME.test(name) && LINES.test(at) ? { place, name, at } : null;
}

export const problemKey = (p: Problem): string => `${p.place}|${p.name}|${p.at}`;
