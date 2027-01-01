// filepath: extension/src/v2/render/page/class-run.ts
/**
 * CLASS RUN: one download of a whole class, one topic or your work, from the click to
 * the saved zip. First the posts are read in hidden frames (class-reader.ts),
 * then the background fetches the files and packs them (src/zip).
 *
 * One run works at a time, and the others wait in line. The buttons and the
 * panel (run-panel.ts) only show what is here.
 */
import { ZIP_CANCEL, ZIP_PROGRESS, ZIP_START, type ZipFile, type ZipJob, type ZipProgress } from '../../../contracts/zip';
import { reportProblem } from '../../../problems/report-problem';
import { askRuntime } from '../../../shared/ask-runtime';
import { setDownloadButtonState } from '../../../ui/download-button/button';
import { loadSettings } from '../../../ui/settings/store';
import { pageWords } from '../../../ui/words';
import { filesLabel, uiText } from '../ui-text';
import { classworkUrl, keepPosts, knownPosts, streamUrl, type ClassPath } from './class-data';
import { OWN_ROW, readClasswork, readStream, type ReadPost } from './class-reader';

export type RunStep = 'waiting' | 'scanning' | 'downloading' | 'zipping' | 'saved' | 'failed' | 'cancelled';

export interface Target {
  where: ClassPath;
  /** Without a topic: Classwork and the Stream, or Classwork only. */
  topic?: { id: string; name: string };
  isWorkOnly?: boolean;
  /** The address of "View your work": only what the student turned in. */
  ownWork?: string;
  /** All posts, when they are known already, or the ones that the user chose. Nothing is read then. */
  posts?: ReadPost[];
  /** The name of the zip. */
  title: string;
}

export interface Run extends Target {
  id: string;
  step: RunStep;
  /** Files found so far, while the class is read. */
  found: number;
  files: ZipFile[];
  /** One letter per file (contracts/zip.ts). */
  marks: string;
  done: number;
  failed: number;
  stop: AbortController;
}

/** How long a result stays on the button. */
const RESULT_MS = 5000;
const CANCELLED_MS = 1500;
const ENDED: ReadonlySet<RunStep> = new Set(['saved', 'failed', 'cancelled']);

const runs: Run[] = [];
const listeners = new Set<() => void>();

export const isEnded = (run: Run): boolean => ENDED.has(run.step);
export const allRuns = (): readonly Run[] => runs;
/** What a target covers: the number of a topic, your work, all of Classwork, or (undefined) the whole class. */
export const scopeOf = ({ topic, isWorkOnly, ownWork }: Target): string | undefined => topic?.id ?? ownWork ?? (isWorkOnly ? 'work' : undefined);
export const runFor = (classId: string, scope?: string): Run | undefined => runs.find((run) => run.where.id === classId && scopeOf(run) === scope);

export function onRunChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function update(run: Run, change: Partial<Run>): void {
  // A message can still be on its way when the user cancels.
  if (isEnded(run)) return;
  Object.assign(run, change);
  if (isEnded(run)) {
    // A list of files that are missing stays until the user closes it.
    if (run.failed === 0) setTimeout(() => dismissRun(run), run.step === 'cancelled' ? CANCELLED_MS : RESULT_MS);
    startNext();
  }
  for (const tell of listeners) tell();
}

export function dismissRun(run: Run): void {
  const at = runs.indexOf(run);
  if (at < 0) return;
  runs.splice(at, 1);
  for (const tell of listeners) tell();
}

let listening = false;

export function addRun(target: Target): void {
  if (!listening) {
    listening = true;
    chrome.runtime.onMessage.addListener(onProgress);
  }
  const old = runFor(target.where.id, scopeOf(target));
  if (old && !isEnded(old)) return;
  if (old) runs.splice(runs.indexOf(old), 1);
  runs.push({ ...target, id: crypto.randomUUID(), step: 'waiting', found: 0, files: [], marks: '', done: 0, failed: 0, stop: new AbortController() });
  startNext();
  for (const tell of listeners) tell();
}

export function cancelRun(run: Run): void {
  const isStarted = run.step !== 'waiting';
  run.stop.abort();
  if (isStarted) void askRuntime({ type: ZIP_CANCEL, id: run.id }).catch(() => undefined);
  update(run, { step: 'cancelled', failed: 0 });
}

function startNext(): void {
  if (runs.some((run) => !isEnded(run) && run.step !== 'waiting')) return;
  const next = runs.find((run) => run.step === 'waiting');
  if (!next) return;
  next.step = 'scanning';
  void work(next);
}

async function work(run: Run): Promise<void> {
  try {
    const posts = run.posts ?? (await readTarget(run, run.stop.signal, (read) => update(run, { found: countFiles(read) })));
    const files = filesForZip(posts, run.where.account, run.topic === undefined);
    if (run.stop.signal.aborted) return;
    if (files.length === 0) {
      update(run, { step: 'failed' });
      return;
    }
    update(run, { step: 'downloading', files, marks: '.'.repeat(files.length) });
    const note = run.ownWork && (await loadSettings()).gradesFileEnabled ? await gradesOf(posts) : undefined;
    const accepted = await askRuntime({ type: ZIP_START, id: run.id, title: run.title, files, note });
    if (accepted !== true) throw new Error('the background did not take the class');
  } catch (error) {
    if (run.stop.signal.aborted) return;
    reportProblem('page.download-class', error);
    update(run, { step: 'failed' });
  }
}

/** Your grades as a table that Excel and Sheets can open. */
export async function gradesOf(posts: readonly ReadPost[]): Promise<ZipJob['note']> {
  const { grades, post, topic, grade } = await pageWords();
  // Excel runs a cell that starts with one of these. The mark in front makes it text.
  const cell = (text = ''): string => `"${text.replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;
  const rows = [[post, topic, grade], ...posts.map(({ title, topic: name, state }) => [title, name, state?.text])];
  // Excel needs the first character to read the letters of each language.
  return { name: `${grades}.csv`, text: `\ufeff${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n` };
}

const countFiles = (posts: readonly ReadPost[]): number => posts.reduce((sum, post) => sum + post.files.length, 0);

/** Read the posts of a target. `onFound` hears all posts so far, each time there are more. */
export async function readTarget(target: Target, signal: AbortSignal, onFound: (posts: ReadPost[]) => void): Promise<ReadPost[]> {
  const { where, topic, ownWork } = target;
  if (ownWork) {
    const own: ReadPost[] = [];
    const read = await readClasswork(ownWork, signal, { rows: OWN_ROW, onPosts: (posts) => onFound((own.push(...posts), own)) });
    return [...read.posts, ...unreadAsFiles(read.unread, where)];
  }
  const known = knownPosts(where);
  const seen = new Set<string>();
  const found = topic ? [] : [...known];
  let stream: ReadPost[] = [];
  const tell = (): void => onFound([...found, ...stream]);
  tell();
  const [work] = await Promise.all([
    readClasswork(classworkUrl(where), signal, {
      topic: topic?.id,
      skip: new Set(known.map((post) => post.id)),
      seen,
      onPosts: (posts) => {
        keepPosts(where, posts);
        found.push(...posts);
        tell();
      },
    }),
    topic || target.isWorkOnly
      ? undefined
      : readStream(streamUrl(where), signal, (files) => {
          stream = [{ id: 'stream', title: 'Stream', files, state: null }];
          tell();
        }).then((posts) => void (stream = posts)),
  ]);
  // In the order of the page, and not in the order of the answers.
  const order = new Map([...seen].map((id, at) => [id, at]));
  const rows = [...known.filter((post) => !topic || seen.has(post.id)), ...work.posts].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return [...rows, ...stream, ...unreadAsFiles(work.unread, where)];
}

/** A post that Google did not show goes in the list with its title, so nobody misses it without a word. */
const unreadAsFiles = (unread: readonly { id: string; title: string }[], where: ClassPath): ReadPost[] =>
  unread.map(({ id, title }) => ({ id, title, state: null, files: [{ id: `post-${id}`, name: title, url: new URL(classworkUrl(where), location.href).href }] }));

/** One file can be in many posts. It goes into the folder of the first one. */
export function filesForZip(posts: readonly ReadPost[], account: string, hasTopics = true): ZipFile[] {
  const seen = new Set<string>();
  const user = /\d+/.exec(account)?.[0];
  return posts.flatMap((post) =>
    post.files.flatMap((file): ZipFile[] => {
      if (seen.has(file.id)) return [];
      seen.add(file.id);
      const url = new URL(file.url);
      if (user) url.searchParams.set('authuser', user);
      return [{ url: url.toString(), name: file.name, folder: post.title, ...(hasTopics && post.topic && { topic: post.topic }) }];
    }),
  );
}

function onProgress(message: { type?: string; id?: string; progress?: ZipProgress }): void {
  const run = message?.type === ZIP_PROGRESS ? runs.find(({ id }) => id === message.id) : undefined;
  if (!run || !message.progress) return;
  const { progress } = message;
  if (progress.state === 'running') {
    update(run, { step: progress.step === 'zip' ? 'zipping' : 'downloading', marks: progress.files, done: progress.done, failed: progress.failed });
  } else if (progress.state === 'saved') {
    update(run, { step: 'saved', done: progress.done, failed: progress.failed });
  } else {
    update(run, { step: progress.state });
  }
}

/** The step in words, and how far it is. */
export function wordsOf(run: Run): { label: string; count: string } {
  const files = `${run.done} / ${run.files.length}`;
  switch (run.step) {
    case 'waiting':
      return { label: uiText.waiting(), count: '' };
    case 'scanning':
      return { label: uiText.scanning(), count: filesLabel(run.found) };
    case 'downloading':
      return { label: uiText.downloading(), count: files };
    case 'zipping':
      return { label: uiText.zipping(), count: files };
    case 'saved':
      return { label: uiText.downloaded(), count: files };
    case 'cancelled':
      return { label: uiText.cancelled(), count: '' };
    case 'failed':
      return { label: uiText.failed(), count: run.files.length > 0 ? '' : filesLabel(0) };
  }
}

/** Show the run on the button that started it. */
export function showRun(button: HTMLButtonElement, run: Run | undefined): void {
  if (!run) {
    setDownloadButtonState(button, 'idle');
    return;
  }
  const { label, count } = wordsOf(run);
  switch (run.step) {
    case 'saved':
      setDownloadButtonState(button, 'success', { message: count });
      break;
    case 'cancelled':
      setDownloadButtonState(button, 'cancelled');
      break;
    case 'failed':
      setDownloadButtonState(button, 'error', { message: count });
      break;
    default:
      setDownloadButtonState(button, run.step === 'waiting' ? 'trying' : 'loading', { label, message: count, done: run.done + run.failed, total: run.files.length || 1 });
  }
}
