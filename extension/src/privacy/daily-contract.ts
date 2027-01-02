/**
 * The one daily message: names, allowed values and limits of each field. The
 * extension builds it and the worker checks it, both from this file. No ID, no
 * names of files, classes or people, no exact time. PRIVACY.md lists each field.
 */
import { FAILURE_COPY } from '../core/acquire/failure-copy';

export const DAILY_PATH = '/daily';
export const DAILY_MAX_BYTES = 2000;
/** The worker stops for the day after this many messages. */
export const DAILY_MAX_MESSAGES = 20_000;
export const DAILY_MAX_REASONS = 5;
const MAX_FILES = 500;

export const BROWSERS = ['chrome', 'edge', 'firefox', 'opera', 'safari', 'other'] as const;
export const FORMS = ['computer', 'phone'] as const;
/** 't': a teacher page was seen. 's': only other pages of a class. */
export const PAGES = ['t', 's'] as const;
export const REASONS: readonly string[] = [...Object.keys(FAILURE_COPY), 'other'];
export const KINDS = ['pdf', 'slides', 'doc', 'sheet', 'picture', 'media', 'zip', 'other'] as const;
/** Features: a yes for each one that was used. */
export const USED = ['one', 'post', 'topic', 'class', 'choose', 'todo', 'grades', 'dark', 'popup', 'history', 'zoom'] as const;
/** Switches that are not at their normal value. `folder` and `template`: set, never the text. */
export const OFF = ['all', 'flags', 'due', 'status', 'celebrate', 'icon', 'folder', 'template'] as const;

export type Kind = (typeof KINDS)[number];

const EXTENSIONS: Record<string, Kind> = Object.fromEntries(
  Object.entries({
    pdf: 'pdf',
    slides: 'ppt pptx odp key',
    doc: 'doc docx odt rtf txt pages md',
    sheet: 'xls xlsx ods csv numbers',
    picture: 'jpg jpeg png gif webp heic bmp svg tif tiff',
    media: 'mp3 mp4 mov avi mkv wav m4a webm ogg',
    zip: 'zip rar 7z gz tar',
  }).flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind as Kind])),
);
export const kindOfExtension = (ext: string): Kind => EXTENSIONS[ext.toLowerCase()] ?? 'other';

/** Fields with the value 1, or absent. */
export const FLAGS = ['first', 'newWeek', 'newMonth', 'back', 'updated', 'opened', 'saw', 'noButton', 'noAccess'] as const;
/** Whole numbers: lowest and highest. */
export const NUMBERS = {
  /** Days since the last day of use that the sums are from. */
  ago: [1, 14],
  /** Since install: 0, 1 to 7, 8 to 30, more days. */
  age: [0, 3],
  /** Days of use in the last 7: 1, 2 to 3, 4 to 7. */
  often: [1, 3],
  /** First saved file: on day 0, day 1 to 7, later. */
  firstFile: [0, 2],
  ok: [0, MAX_FILES],
  fail: [0, MAX_FILES],
  cancel: [0, MAX_FILES],
  retried: [0, MAX_FILES],
  less: [0, MAX_FILES],
} as const;
/** Fixed lists of counts: how many groups. */
export const GROUPS = {
  /** Files under 5 s, 5 to 30 s, more. */
  wait: 3,
  /** Scans: complete, not complete, stopped by the user, failed. */
  scan: 4,
  /** Scans under 10 s, 10 to 30, 30 to 90, more. */
  scanTime: 4,
  /** Files found: under 20, to 100, to 500, more. */
  scanSize: 4,
} as const;
/** The past of this browser, sent once: groups only. */
export const PAST = {
  /** Saved files: 0, 1 to 9, 10 to 99, 100 to 499, 500 or more. Also used for each kind. */
  saved: [0, 4],
  age: [0, 3],
  level: [0, 20],
} as const;

export const ageGroup = (days: number): number => (days <= 0 ? 0 : days <= 7 ? 1 : days <= 30 ? 2 : 3);
export const savedGroup = (count: number): number => (count <= 0 ? 0 : count < 10 ? 1 : count < 100 ? 2 : count < 500 ? 3 : 4);

export interface Past {
  saved: number;
  level: number;
  age?: number;
  kind?: Partial<Record<Kind, number>>;
}

export type DailyMessage = {
  v: string;
  vLast?: string;
  b: string;
  form: (typeof FORMS)[number];
  lang: string;
  why?: Record<string, number>;
  kind?: Partial<Record<Kind, number>>;
  used?: string[];
  off?: string[];
  page?: (typeof PAGES)[number];
  past?: Past;
} & Partial<Record<(typeof FLAGS)[number], 1>> &
  Partial<Record<keyof typeof NUMBERS, number>> &
  Partial<Record<keyof typeof GROUPS, number[]>>;

/** Sent once after "No thanks": only this. */
export const NO_MESSAGE = { no: 1 } as const;

/** Every name that can be in a message. */
export const FIELD_NAMES: readonly string[] = ['v', 'vLast', 'b', 'form', 'lang', 'why', 'kind', 'used', 'off', 'page', 'past', 'no', ...FLAGS, ...Object.keys(NUMBERS), ...Object.keys(GROUPS)];

/** Every name that `bump` takes. A file or class name cannot be one. */
export type DailyName =
  | 'opened'
  | 'saw'
  | 'noButton'
  | 'updated'
  | 'ok'
  | 'fail'
  | 'cancel'
  | 'retried'
  | 'less'
  | 'firstFile'
  | `why.${string}`
  | `kind.${Kind}`
  | `${keyof typeof GROUPS}.${number}`
  | `used.${(typeof USED)[number]}`
  | `page.${(typeof PAGES)[number]}`;

export function isDailyName(name: unknown): name is DailyName {
  if (typeof name !== 'string') return false;
  const [head, tail, extra] = name.split('.');
  if (extra !== undefined) return false;
  if (tail === undefined) return ['opened', 'saw', 'noButton', 'updated', 'ok', 'fail', 'cancel', 'retried', 'less', 'firstFile'].includes(head);
  if (head === 'why') return REASONS.includes(tail);
  if (head === 'kind') return (KINDS as readonly string[]).includes(tail);
  if (head === 'used') return (USED as readonly string[]).includes(tail);
  if (head === 'page') return (PAGES as readonly string[]).includes(tail);
  return Number(tail) >= 0 && Number(tail) < (GROUPS[head as keyof typeof GROUPS] ?? 0);
}
