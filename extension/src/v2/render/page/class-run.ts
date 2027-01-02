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
import { postIdOf, GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { askRuntime } from '../../../shared/ask-runtime';
import { setDownloadButtonState } from '../../../ui/download-button/button';
import { loadSettings } from '../../../ui/settings/store';
import { pageWords } from '../../../ui/page-words';
import { filesLabel, uiText } from '../ui-text';
import { classOf, classworkUrl, forgetClass, holdClassData, keepPosts, knownPosts, streamUrl, type ClassPath } from './class-data';
import { filesIn, OWN_ROW, readClasswork, readStream, topicElement, type ReadPost, type StreamRead } from './class-reader';
import { bump } from '../../../privacy/daily-bump';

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
  /** "Scan again": read the class anew. */
  again?: boolean;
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
  /** Nothing proves that the zip holds every file of the class. */
  isPartial?: boolean;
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
    if (run.failed === 0 && !run.isPartial) setTimeout(() => dismissRun(run), run.step === 'cancelled' ? CANCELLED_MS : RESULT_MS);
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
    document.addEventListener('visibilitychange', () => {
      for (const tell of listeners) tell();
    });
  }
  const old = runFor(target.where.id, scopeOf(target));
  if (old && !isEnded(old)) return;
  if (old) runs.splice(runs.indexOf(old), 1);
  runs.push({ ...target, id: crypto.randomUUID(), step: 'waiting', found: 0, files: [], marks: '', done: 0, failed: 0, stop: new AbortController() });
  bump(target.topic ? 'used.topic' : 'used.class');
  startNext();
  for (const tell of listeners) tell();
}

export function cancelRun(run: Run): void {
  if (run.step === 'scanning') bump('scan.2'); // stopped by the user
  const isStarted = run.step !== 'waiting';
  run.stop.abort();
  if (isStarted) void askRuntime({ type: ZIP_CANCEL, id: run.id }).catch(() => undefined);
  update(run, { step: 'cancelled', failed: 0, isPartial: false });
}

export function scanAgain(run: Run): void {
  const { where, topic, isWorkOnly, ownWork, title } = run;
  dismissRun(run);
  addRun({ where, topic, isWorkOnly, ownWork, title, again: true });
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
    let posts = run.posts;
    if (!posts) {
      const started = Date.now();
      const read = await readTarget(run, run.stop.signal, (found) => update(run, { found: countFiles(found) }), true);
      posts = read.posts;
      countScan(run, read, Date.now() - started);
      update(run, { isPartial: !read.isWhole });
    }
    const files = filesForZip(posts, run.where.account, run.topic === undefined);
    if (run.stop.signal.aborted) return;
    if (files.length === 0) {
      update(run, { step: 'failed' });
      return;
    }
    update(run, { step: 'downloading', files, marks: '.'.repeat(files.length) });
    const note = run.ownWork && (await loadSettings()).gradesFileEnabled ? await gradesOf(posts) : undefined;
    if (note) bump('used.grades');
    const accepted = await askRuntime({ type: ZIP_START, id: run.id, title: run.title, files, note });
    if (accepted !== true) throw new Error('the background did not take the class');
  } catch (error) {
    if (run.stop.signal.aborted) return;
    if (run.step === 'scanning') bump('scan.3'); // failed
    reportProblem('page.download-class', error);
    update(run, { step: 'failed' });
  }
}

/** One scan for the daily message: how it ended, how long it took, how much it found. Groups only. */
function countScan(run: Run, { posts, isWhole }: ClassRead, ms: number): void {
  const files = countFiles(posts);
  bump(isWhole ? 'scan.0' : 'scan.1');
  bump(`scanTime.${ms < 10_000 ? 0 : ms < 30_000 ? 1 : ms < 90_000 ? 2 : 3}`);
  bump(`scanSize.${files < 20 ? 0 : files <= 100 ? 1 : files <= 500 ? 2 : 3}`);
  // The page shows a file of the whole class that the scan did not find.
  if (run.topic || run.ownWork || run.isWorkOnly || classOf(location.pathname)?.id !== run.where.id) return;
  const found = new Set(posts.flatMap((post) => post.files.map(({ id }) => id)));
  if (filesIn(document.body).some(({ id }) => !found.has(id))) bump('less');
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

const countFiles = (posts: readonly ReadPost[]): number => new Set(posts.flatMap((post) => post.files.map(({ id }) => id))).size;

export interface ClassRead {
  posts: ReadPost[];
  /** False: a part did not load, or nothing proves that this is all. */
  isWhole: boolean;
}

interface Scan {
  classId: string;
  /** All posts so far. */
  posts: ReadPost[];
  listeners: Set<(posts: ReadPost[]) => void>;
  /** Downloads that wait for it. */
  downloads: number;
  stop: AbortController;
  result: Promise<ClassRead>;
  done?: { isWhole: boolean; at: number };
}

/** How long a whole list is used again. */
const LIST_FRESH_MS = 30 * 60_000;
/** One read of each part of each class, in this tab. Who asks while it runs joins it. */
const scans = new Map<string, Scan>();

/**
 * Posts that the user sees now and that the list does not have, or has with
 * fewer files. This look costs no question to Google.
 */
function shownNews(posts: readonly ReadPost[], { where, topic, ownWork, isWorkOnly }: Target): string[] {
  const path = location.pathname;
  if (ownWork || classOf(path)?.id !== where.id) return [];
  // A list of Classwork holds no announcement of the Stream.
  if (!/\/w\//.test(path) && (isWorkOnly || !/\/c\/[^/]+\/?$/.test(path))) return [];
  const ids = new Set(posts.map(({ id }) => id));
  const files = new Set(posts.flatMap((post) => post.files.map(({ id }) => id)));
  // A topic list is compared with its own part of the page only.
  const part = topic ? topicElement(document, topic.id) : document;
  return [...(part?.querySelectorAll(`[${GOOGLE_POST_ATTR}]`) ?? [])]
    .filter((post) => !ids.has(postIdOf(post)!) || filesIn(post).some(({ id }) => !files.has(id)))
    .map((post) => postIdOf(post)!);
}

/** The list of a target, if it can still be used. */
function usable(key: string, target: Target): Scan | undefined {
  const scan = scans.get(key);
  if (!scan?.done) return scan;
  const { isWhole, at } = scan.done;
  const news = shownNews(scan.posts, target);
  // A list that is not whole is read again, and so is your own work: it changes when you turn in.
  if (isWhole && !target.again && !target.ownWork && news.length === 0 && Date.now() - at < LIST_FRESH_MS) return scan;
  // "Scan again" on a whole list means all of it. After a part, the rows that were read stay.
  if (target.again && isWhole) forgetClass(target.where);
  else if (news.length > 0) forgetClass(target.where, news);
  scans.delete(key);
  return undefined;
}

function startScan(key: string, target: Target): Scan {
  // One read of a closed list at a time: each one is a full Classroom page in a hidden frame.
  for (const [other, old] of scans) if (!old.done && old.listeners.size === 0 && old.downloads === 0) stopScan(other, old);
  const stop = new AbortController();
  const release = holdClassData(target.where);
  const scan: Scan = { classId: target.where.id, posts: [], listeners: new Set(), downloads: 0, stop, result: undefined as never };
  scans.set(key, scan);
  scan.result = readClass(target, stop.signal, (posts) => {
    scan.posts = posts;
    for (const tell of scan.listeners) tell(posts);
  })
    .then(
      (read) => {
        scan.posts = read.posts;
        scan.done = { isWhole: read.isWhole, at: Date.now() };
        return read;
      },
      (error: unknown) => {
        if (scans.get(key) === scan) scans.delete(key);
        throw error;
      },
    )
    .finally(release);
  // A scan that nobody waits for can fail too.
  scan.result.catch(() => undefined);
  return scan;
}

function stopScan(key: string, scan: Scan): void {
  scan.stop.abort();
  scans.delete(key);
}

/**
 * The tab shows another class: reads of the old one stop, unless a download
 * waits for them. Without a class, everything stops and is forgotten.
 */
export function stopScans(classId?: string): void {
  for (const [key, scan] of scans) if (classId === undefined || (scan.classId !== classId && !scan.done && scan.downloads === 0)) stopScan(key, scan);
}

/**
 * Read the posts of a target, or join the read that runs, or take the list that
 * is there. `onFound` hears all posts so far, each time there are more. The
 * signal ends the wait. It ends the read only for a download that was cancelled
 * and that nobody else waits for.
 */
export function readTarget(target: Target, signal: AbortSignal, onFound: (posts: ReadPost[]) => void, isDownload = false): Promise<ClassRead> {
  const key = `${target.where.account}:${target.where.id}:${scopeOf(target) ?? 'all'}`;
  const scan = usable(key, target) ?? startScan(key, target);
  return new Promise((resolve, reject) => {
    const cancelled = (): DOMException => new DOMException('cancelled', 'AbortError');
    if (signal.aborted) return reject(cancelled());
    scan.listeners.add(onFound);
    if (isDownload) scan.downloads += 1;
    const leave = (): void => {
      signal.removeEventListener('abort', quit);
      scan.listeners.delete(onFound);
      if (isDownload) scan.downloads -= 1;
    };
    const quit = (): void => {
      leave();
      if (isDownload && scan.listeners.size === 0 && !scan.done) stopScan(key, scan);
      reject(cancelled());
    };
    signal.addEventListener('abort', quit);
    if (scan.posts.length > 0) onFound(scan.posts);
    scan.result.then(
      (read) => (leave(), resolve(read)),
      (error: unknown) => (leave(), reject(error)),
    );
  });
}

async function readClass(target: Target, signal: AbortSignal, onFound: (posts: ReadPost[]) => void): Promise<ClassRead> {
  const { where, topic, ownWork } = target;
  if (ownWork) {
    const own: ReadPost[] = [];
    const read = await readClasswork(ownWork, signal, { rows: OWN_ROW, onPosts: (posts) => (own.push(...posts), onFound([...own])) });
    return { posts: [...read.posts, ...unreadAsFiles(read.unread, where)], isWhole: read.isWhole !== false && read.unread.length === 0 };
  }
  const known = knownPosts(where);
  const seen = new Set<string>();
  const found = topic ? [] : [...known];
  let stream: ReadPost[] = [];
  const fresh: ReadPost[] = [];
  const tell = (): void => onFound([...found, ...stream]);
  tell();
  const isStreamToo = !topic && !target.isWorkOnly;
  const readTheStream = (): Promise<StreamRead> =>
    readStream(streamUrl(where), signal, (posts) => {
      stream = posts;
      tell();
    });
  // One part that fails does not take the other one with it.
  const [work, first] = await Promise.allSettled([
    readClasswork(classworkUrl(where), signal, {
      topic: topic?.id,
      skip: new Set(known.map((post) => post.id)),
      seen,
      onPosts: (posts) => {
        keepPosts(where, posts);
        fresh.push(...posts);
        found.push(...posts);
        tell();
      },
    }),
    isStreamToo ? readTheStream() : Promise.resolve({ posts: [], isWhole: true }),
  ]);
  if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
  for (const part of [work, first]) if (part.status === 'rejected') reportProblem('page.read-class', part.reason);
  if (work.status === 'rejected' && (!isStreamToo || first.status === 'rejected')) throw work.reason;
  let isWhole = work.status === 'fulfilled' && work.value.isWhole !== false && work.value.unread.length === 0 && first.status === 'fulfilled' && first.value.isWhole;
  stream = first.status === 'fulfilled' ? first.value.posts : stream;

  // Each row of Classwork stands in the Stream too. One that is not there says: the Stream came short.
  const isShort = (): boolean => {
    const ids = new Set(stream.map(({ id }) => id));
    return [...seen].some((id) => !ids.has(id));
  };
  if (isStreamToo && first.status === 'fulfilled' && isShort()) {
    const before = stream;
    const ids = new Set(before.map(({ id }) => id));
    // One more try, and no more: a teacher can keep Classwork out of the Stream.
    const second = await readTheStream().catch((error: unknown) => {
      if (signal.aborted) throw error;
      reportProblem('page.read-class', error);
      return { posts: [], isWhole: false };
    });
    stream = [...new Map([...before, ...second.posts].map((post) => [post.id, post])).values()];
    // Two whole reads that agree are the proof: then the teacher keeps those rows out of the Stream.
    const isSame = second.isWhole && second.posts.length === ids.size && second.posts.every(({ id }) => ids.has(id));
    if (!isSame && isShort()) isWhole = false;
  }

  const read = work.status === 'fulfilled' ? work.value : { posts: [], unread: [] };
  // In the order of the page, and not in the order of the answers.
  const order = new Map([...seen].map((id, at) => [id, at]));
  const rows = [...known.filter((post) => !topic || seen.has(post.id)), ...(work.status === 'fulfilled' ? read.posts : fresh)].sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
  return { posts: [...rows, ...stream, ...unreadAsFiles(read.unread, where)], isWhole };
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
      // A tab behind draws nothing, so the scan waits there.
      return { label: document.hidden ? uiText.waiting() : uiText.scanning(), count: filesLabel(run.found) };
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
