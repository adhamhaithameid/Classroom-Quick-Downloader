// filepath: extension/src/v2/render/page/class-data.ts
/**
 * CLASS DATA: what we know about the posts of a class, for its closed rows.
 *
 * The first visit of the Classwork page reads the class once, in a hidden frame
 * (class-reader.ts). The result stays in this tab for a while, so the next
 * visit costs Google nothing. Only rows that are new are read later.
 */
import { postIdOf, GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { setKnownFiles } from '../../../engines/known-files';
import { reportProblem } from '../../../problems/report-problem';
import { readClasswork, type ReadPost } from './class-reader';
import { setWorkState } from './post-marks';

const FRESH_MS = 30 * 60_000;
/** No files can also mean a slow answer from Google: look again sooner. */
const FRESH_EMPTY_MS = 5 * 60_000;
/** Let the page of the user load first, but not for longer than this. */
const START_LIMIT_MS = 800;

type Known = Record<string, ReadPost & { at: number }>;

export interface ClassPath {
  /** "/u/1", or empty for the first account. */
  account: string;
  id: string;
}

export function classOf(path: string): ClassPath | null {
  const match = /^(\/u\/\d+)?\/(?:c|w)\/([\w-]+)/.exec(path);
  return match ? { account: match[1] ?? '', id: match[2]! } : null;
}
export const classworkUrl = ({ account, id }: ClassPath): string => `${account}/w/${id}/t/all${location.search}`;
export const streamUrl = ({ account, id }: ClassPath): string => `${account}/c/${id}${location.search}`;

const keyOf = ({ account, id }: ClassPath): string => `cqd-class:${account}:${id}`;

/** Rows that are read and not saved yet. A save writes the whole class, so it does not happen for each batch. */
const unsaved = new Map<string, Known>();
/** Classes that were saved less than 2 s ago. */
const resting = new Set<string>();
const SAVE_MS = 2000;

function stored(key: string): Known {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? '{}') as Known;
  } catch {
    return {};
  }
}

const isFresh = (post: Known[string]): boolean => Date.now() - post.at < (post.files.length > 0 ? FRESH_MS : FRESH_EMPTY_MS);

const load = (where: ClassPath): Known =>
  Object.fromEntries(Object.entries({ ...stored(keyOf(where)), ...unsaved.get(keyOf(where)) }).filter(([, post]) => isFresh(post)));

function store(key: string, known: Known): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(known));
  } catch {
    // Full or blocked storage: the class is read again on the next visit.
  }
}

function save(key: string): void {
  const news = unsaved.get(key);
  if (!news) return;
  unsaved.delete(key);
  store(key, { ...stored(key), ...news });
}
window.addEventListener('pagehide', () => [...unsaved.keys()].forEach(save));

/** The posts of this class that need no new read. */
export const knownPosts = (where: ClassPath): ReadPost[] => Object.values(load(where));

export function keepPosts(where: ClassPath, posts: readonly ReadPost[]): void {
  const key = keyOf(where);
  const news = unsaved.get(key) ?? {};
  for (const post of posts) news[post.id] = { ...post, at: Date.now() };
  unsaved.set(key, news);
  // The first rows are saved at once, and the next ones together.
  if (!resting.has(key)) {
    save(key);
    resting.add(key);
    setTimeout(() => {
      resting.delete(key);
      save(key);
    }, SAVE_MS);
  }
  show(posts);
}

function show(posts: readonly ReadPost[]): void {
  for (const post of posts) {
    setWorkState(post.id, post.state);
    setKnownFiles(post.id, post.files);
  }
}

function whenIdle(run: () => void): void {
  // Safari has no idle callback.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: START_LIMIT_MS });
  else setTimeout(run, START_LIMIT_MS / 2);
}

let reading: { key: string; stop: AbortController } | null = null;
let shownFor = '';
/** Classes that a download or the file list reads now (class-run.ts). The same rows are not read twice. */
const held = new Map<string, number>();

export function holdClassData(where: ClassPath): () => void {
  const key = keyOf(where);
  held.set(key, (held.get(key) ?? 0) + 1);
  if (reading?.key === key) stopClassData();
  return () => void held.set(key, held.get(key)! - 1);
}

/** Forget rows that must be read again. Without ids: the whole class. */
export function forgetClass(where: ClassPath, ids?: readonly string[]): void {
  const key = keyOf(where);
  save(key);
  if (!ids) return void sessionStorage.removeItem(key);
  const known = stored(key);
  for (const id of ids) {
    delete known[id];
    asked.delete(id);
  }
  store(key, known);
}

/** Rows that gave no answer. They are not asked again until the page reloads. */
const asked = new Set<string>();

/** Your work can change on the page of a post, so its row is read again. */
function forgetOpenPost(where: ClassPath, path: string): void {
  const code = /\/c\/[\w-]+\/\w+\/([\w=-]+)/.exec(path)?.[1];
  if (!code) return;
  let id: string;
  try {
    id = atob(code);
  } catch {
    return;
  }
  asked.delete(id);
  save(keyOf(where));
  const known = load(where);
  if (!(id in known)) return;
  delete known[id];
  store(keyOf(where), known);
}

export function stopClassData(): void {
  reading?.stop.abort();
  reading = null;
  shownFor = '';
}

/** Call it on each change of the page. `onNews` runs when closed rows know more. */
export function syncClassData(on: boolean, onNews: () => void, path = location.pathname): void {
  const where = classOf(path);
  if (!on || !where || !/\/w\//.test(path)) {
    stopClassData();
    if (on && where) forgetOpenPost(where, path);
    return;
  }
  const key = keyOf(where);
  if (reading && reading.key !== key) stopClassData();
  if (reading || document.hidden || held.get(key)) return;
  if (shownFor !== key) {
    shownFor = key;
    show(knownPosts(where));
    onNews();
  }
  const known = load(where);
  const rows = [...document.querySelectorAll(`li[${GOOGLE_POST_ATTR}]`)].map((row) => postIdOf(row)!);
  const missing = rows.filter((id) => !(id in known) && !asked.has(id));
  if (missing.length === 0) return;

  const stop = new AbortController();
  reading = { key, stop };
  whenIdle(() => {
    if (stop.signal.aborted) return;
    readClasswork(classworkUrl(where), stop.signal, {
      skip: new Set(Object.keys(known)),
      onState: (id, state) => {
        if (stop.signal.aborted) return;
        setWorkState(id, state);
        onNews();
      },
      onPosts: (posts) => {
        if (stop.signal.aborted) return;
        keepPosts(where, posts);
        onNews();
      },
    })
      .then(() => {
        for (const id of missing) asked.add(id);
      })
      .catch((error: unknown) => {
        if (stop.signal.aborted) return;
        for (const id of missing) asked.add(id);
        reportProblem('page.class-reader', error);
      })
      .finally(() => {
        if (reading?.stop === stop) reading = null;
      });
  });
}
