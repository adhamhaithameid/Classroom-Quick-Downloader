/**
 * DAILY RECORD: the one record on the device, and the message made from it. Pure:
 * no chrome calls. Days are whole UTC days. `now` is the running day, `last` the
 * day of use before it, whose sums go out with the next message.
 */
import {
  ageGroup,
  DAILY_MAX_REASONS,
  FLAGS,
  GROUPS,
  NUMBERS,
  PAST,
  type DailyMessage,
  type DailyName,
  type Kind,
  type Past,
} from './daily-contract';

export interface Bucket {
  day: number;
  v: string;
  /** Flat names and their counts. */
  sums: Record<string, number>;
}

export interface DailyState {
  now?: Bucket;
  last?: Bucket;
  /** Days of use, newest last, at most 31. */
  days: number[];
  /** The day of the last message that arrived. */
  sentDay?: number;
  pastSent?: boolean;
  backSent?: boolean;
}

export const emptyState = (): DailyState => ({ days: [] });
export const dayOf = (time: number): number => Math.floor(time / 86_400_000);

const MARKS = /^(opened|saw|noButton|updated|used\.|page\.)/;

/** The running bucket of `day`: an older one moves to `last`. */
function turnTo(state: DailyState, day: number, version: string): DailyState {
  if (state.now?.day === day) return state;
  const days = state.days.includes(day) ? state.days : [...state.days, day].slice(-31);
  return { ...state, days, last: state.now ?? state.last, now: { day, v: version, sums: {} } };
}

export function addToState(state: DailyState, name: DailyName, count: number, day: number, version: string): DailyState {
  const next = turnTo(state, day, version);
  const now = next.now!;
  const add = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  // A mark stays 1. `firstFile` keeps its group.
  const value = name === 'firstFile' ? add : MARKS.test(name) ? 1 : Math.min(500, (now.sums[name] ?? 0) + add);
  return { ...next, now: { ...now, sums: { ...now.sums, [name]: value } } };
}

export interface Facts {
  version: string;
  browser: string;
  form: 'computer' | 'phone';
  lang: string;
  noAccess: boolean;
  off: string[];
  isDark: boolean;
  installDay?: number;
  /** The past of this browser, from what the device already keeps. */
  past: () => Past;
}

const week = (day: number): number => Math.floor((day + 3) / 7); // day 0 was a Thursday
const month = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 7);

/** The counts of a day, each in its field. A feature goes to `used`. */
function addSums(message: DailyMessage, used: string[], sums: Record<string, number>): void {
  for (const [name, count] of Object.entries(sums)) {
    const [head, tail] = name.split('.');
    if (head === 'used') used.push(tail);
    else if (head === 'page') message.page = tail === 't' || message.page === 't' ? 't' : 's';
    else if (head === 'why') (message.why ??= {})[tail] = count;
    else if (head === 'kind') (message.kind ??= {})[tail as Kind] = count;
    else if (head in GROUPS) {
      const key = head as keyof typeof GROUPS;
      (message[key] ??= new Array<number>(GROUPS[key]).fill(0))[Number(tail)] = count;
    } else if ((FLAGS as readonly string[]).includes(head)) message[head as (typeof FLAGS)[number]] = 1;
    else message[head as keyof typeof NUMBERS] = Math.min(NUMBERS[head as keyof typeof NUMBERS]?.[1] ?? PAST.level[1], count);
  }
  if (message.why) message.why = Object.fromEntries(Object.entries(message.why).sort((a, b) => b[1] - a[1]).slice(0, DAILY_MAX_REASONS));
}

/**
 * The message of `day`, and the state to keep when it has arrived. Null: this day
 * was sent already. A failed send changes nothing, so nothing counts twice.
 */
export function buildMessage(state: DailyState, day: number, facts: Facts): { message: DailyMessage; sent: DailyState } | null {
  if (state.sentDay !== undefined && state.sentDay >= day) return null;
  const turned = turnTo(state, day, facts.version);
  const { installDay } = facts;
  const last = turned.last && day - turned.last.day >= 1 && day - turned.last.day <= NUMBERS.ago[1] ? turned.last : undefined;
  const earlier = turned.days.filter((d) => d < day);
  const recent = turned.days.filter((d) => d > day - 7 && d <= day).length;
  const message: DailyMessage = {
    v: facts.version,
    b: facts.browser,
    form: facts.form,
    lang: facts.lang,
    often: recent <= 1 ? 1 : recent <= 3 ? 2 : 3,
  };
  // The first message of a fresh install. An older install has no install day.
  if (state.sentDay === undefined && installDay !== undefined && day - installDay <= 7) message.first = 1;
  if (!earlier.some((d) => week(d) === week(day))) message.newWeek = 1;
  if (!earlier.some((d) => month(d) === month(day))) message.newMonth = 1;
  if (installDay !== undefined) message.age = ageGroup(day - installDay);
  const isBack = installDay !== undefined && day - installDay >= 8 && day - installDay <= 14 && !turned.backSent;
  if (isBack) message.back = 1;
  if (facts.noAccess) message.noAccess = 1;
  if (facts.off.length > 0) message.off = facts.off;

  // The past goes once, and never beside a day of sums: one write less on the worker.
  if (!turned.pastSent && !last) message.past = facts.past();

  const used = facts.isDark ? ['dark'] : [];
  if (last) {
    message.ago = day - last.day;
    message.vLast = last.v;
    addSums(message, used, last.sums);
  }
  if (used.length > 0) message.used = used;

  return {
    message,
    sent: { ...turned, last: undefined, sentDay: day, pastSent: turned.pastSent || !!message.past, backSent: turned.backSent || isBack },
  };
}
