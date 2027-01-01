// filepath: extension/src/v2/render/page/class-run.ts
/**
 * CLASS RUN: one download of a whole class or of one topic, from the click to
 * the saved zip. First the posts are read in hidden frames (class-reader.ts),
 * then the background fetches the files and packs them (src/zip).
 *
 * One run works at a time, and the others wait in line. The buttons and the
 * panel (run-panel.ts) only show what is here.
 */
import { ZIP_CANCEL, ZIP_PROGRESS, ZIP_START, type ZipFile, type ZipProgress } from '../../../contracts/zip';
import { reportProblem } from '../../../problems/report-problem';
import { askRuntime } from '../../../shared/ask-runtime';
import { setDownloadButtonState } from '../../../ui/download-button/button';
import { filesLabel, uiText } from '../ui-text';
import { classworkUrl, keepPosts, knownPosts, streamUrl, type ClassPath } from './class-data';
import { readClasswork, readStream, type ReadPost } from './class-reader';

export type RunStep = 'waiting' | 'scanning' | 'downloading' | 'zipping' | 'saved' | 'failed' | 'cancelled';

export interface Target {
  where: ClassPath;
  /** Without a topic: Classwork and the Stream, or Classwork only. */
  topic?: { id: string; name: string; /** All its posts, when they are known already. */ posts?: ReadPost[] };
  isWorkOnly?: boolean;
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
/** What a target covers: the number of a topic, all of Classwork, or (undefined) the whole class. */
export const scopeOf = ({ topic, isWorkOnly }: Target): string | undefined => topic?.id ?? (isWorkOnly ? 'work' : undefined);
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
    const files = filesForZip(run.topic ? await readTopic(run, run.topic) : await readClass(run), run.where.account);
    if (run.stop.signal.aborted) return;
    if (files.length === 0) {
      update(run, { step: 'failed' });
      return;
    }
    update(run, { step: 'downloading', files, marks: '.'.repeat(files.length) });
    const accepted = await askRuntime({ type: ZIP_START, id: run.id, title: run.title, files });
    if (accepted !== true) throw new Error('the background did not take the class');
  } catch (error) {
    if (run.stop.signal.aborted) return;
    reportProblem('page.download-class', error);
    update(run, { step: 'failed' });
  }
}

const countFiles = (posts: readonly ReadPost[]): number => posts.reduce((sum, post) => sum + post.files.length, 0);

async function readClass(run: Run): Promise<ReadPost[]> {
  const { where, stop } = run;
  const known = knownPosts(where);
  const counts = { work: countFiles(known), stream: 0 };
  const count = (): void => update(run, { found: counts.work + counts.stream });
  count();
  const [work, stream] = await Promise.all([
    readClasswork(classworkUrl(where), stop.signal, {
      skip: new Set(known.map((post) => post.id)),
      onPosts: (posts) => {
        keepPosts(where, posts);
        counts.work += countFiles(posts);
        count();
      },
    }),
    run.isWorkOnly
      ? []
      : readStream(streamUrl(where), stop.signal, (files) => {
          counts.stream = files;
          count();
        }),
  ]);
  return [...known, ...work.posts, ...stream, ...unreadAsFiles(work.unread, where)];
}

/** A post that Google did not show goes in the list with its title, so nobody misses it without a word. */
const unreadAsFiles = (unread: readonly { id: string; title: string }[], where: ClassPath): ReadPost[] =>
  unread.map(({ id, title }) => ({ id, title, state: null, files: [{ id: `post-${id}`, name: title, url: new URL(classworkUrl(where), location.href).href }] }));

async function readTopic(run: Run, topic: NonNullable<Target['topic']>): Promise<ReadPost[]> {
  if (topic.posts) return topic.posts;
  const { where, stop } = run;
  const known = knownPosts(where);
  const seen = new Set<string>();
  let found = 0;
  const read = await readClasswork(classworkUrl(where), stop.signal, {
    topic: topic.id,
    skip: new Set(known.map((post) => post.id)),
    seen,
    onPosts: (posts) => {
      keepPosts(where, posts);
      update(run, { found: (found += countFiles(posts)) });
    },
  });
  return [...known.filter((post) => seen.has(post.id)), ...read.posts, ...unreadAsFiles(read.unread, where)];
}

/** One file can be in many posts. It goes into the folder of the first one. */
export function filesForZip(posts: readonly ReadPost[], account: string): ZipFile[] {
  const seen = new Set<string>();
  const user = /\d+/.exec(account)?.[0];
  return posts.flatMap((post) =>
    post.files.flatMap((file): ZipFile[] => {
      if (seen.has(file.id)) return [];
      seen.add(file.id);
      const url = new URL(file.url);
      if (user) url.searchParams.set('authuser', user);
      return [{ url: url.toString(), name: file.name, folder: post.title }];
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
