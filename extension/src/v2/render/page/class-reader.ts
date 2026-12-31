// filepath: extension/src/v2/render/page/class-reader.ts
/**
 * CLASS READER: read a whole class without a change on the user's page.
 *
 * A closed Classwork row holds no files and no state: Google loads them when
 * the row opens. The Stream loads more posts when you scroll. So this module
 * opens the same Classroom pages in a hidden frame, opens every row there, or
 * scrolls to the last post, and reads the result. It sends what a person who
 * opens each row sends, no more, and it needs no Google permission.
 *
 * Nothing here depends on the language, or on a class name of Google.
 */
import { fileLinkOf, fileTitleOf, findFileElements } from '../../../detect/structure/file-link';
import { GOOGLE_POST_ATTR, postIdOf } from '../../../detect/structure/post-root';
import type { KnownFile } from '../../../engines/known-files';
import { isStateLoading, readState, toggleOf, type WorkState } from './post-marks';

export interface ReadPost {
  id: string;
  title: string;
  files: KnownFile[];
  /** Student only. */
  state: WorkState | null;
}

const ROW = `li[${GOOGLE_POST_ATTR}]`;
const POST = `[${GOOGLE_POST_ATTR}]`;
const LOAD_MS = 25_000;
const EMPTY_MS = 5000;
const POLL_MS = 250;
/** Nothing new for this long: the page is ready. */
const QUIET_MS = 900;
/** Open the rows in small groups, not all in one moment. */
const ROWS_AT_ONCE = 8;
const NEXT_ROWS_MS = 500;
/** Files of a row come all together. */
const FILES_QUIET_MS = 600;
/** Without files, nothing says that a row is ready: give the files this long. */
const NO_FILES_MS = 4000;
const NO_FILES_LIMIT_MS = 12_000;
/** A row that is still empty after this did not hear the click. */
const EMPTY_ROW_MS = 2500;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until `ready`, or until the time is over. */
async function until(ready: () => boolean, ms: number, signal: AbortSignal): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(POLL_MS)) {
    if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
    if (ready()) return true;
  }
  return ready();
}

/** Wait until `measure` gives the same answer for QUIET_MS. */
async function quiet(measure: () => number, ms: number, signal: AbortSignal): Promise<void> {
  let last = measure();
  let since = Date.now();
  await until(
    () => {
      const now = measure();
      if (now !== last) {
        last = now;
        since = Date.now();
      }
      return Date.now() - since >= QUIET_MS;
    },
    ms,
    signal,
  );
}

/**
 * A page of Classroom behind the real one. It has a real size, because Google
 * loads by what is in view, and it is inert, so it can never take the focus.
 */
async function withFrame<T>(url: string, ready: string, signal: AbortSignal, read: (doc: Document) => Promise<T>): Promise<T | null> {
  const frame = document.createElement('iframe');
  frame.setAttribute('data-cqd-injected', 'true');
  frame.setAttribute('aria-hidden', 'true');
  frame.inert = true;
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;inset:0 auto auto 0;width:1200px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1';
  frame.src = url;
  document.body.append(frame);
  const keepFocus = focusKeeper(frame);
  try {
    let size = 0;
    let since = Date.now();
    const found = await until(
      () => {
        const doc = frame.contentDocument;
        keepFocus.watch(doc);
        if (doc?.querySelector(ready)) return true;
        const now = doc?.body?.querySelectorAll('*').length ?? 0;
        if (now !== size) since = Date.now();
        size = now;
        // A full page without a post: the class has none.
        return size > 200 && Date.now() - since > EMPTY_MS;
      },
      LOAD_MS,
      signal,
    );
    return found && frame.contentDocument?.querySelector(ready) ? await read(frame.contentDocument) : null;
  } finally {
    keepFocus.stop();
    frame.remove();
  }
}

/**
 * Google focuses what it opens, also in a frame that is inert. The user may be
 * typing, so the focus goes back at once, before the next key.
 */
function focusKeeper(frame: HTMLIFrameElement): { watch(doc: Document | null): void; stop(): void } {
  let mine = document.activeElement;
  let watched: Document | null = null;
  const remember = (): void => {
    if (document.activeElement !== frame) mine = document.activeElement;
  };
  const giveBack = (): void => {
    if (mine instanceof HTMLElement && mine !== document.body && mine.isConnected) mine.focus({ preventScroll: true });
    else frame.blur();
  };
  document.addEventListener('focusin', remember, true);
  return {
    watch: (doc) => {
      if (doc === watched) return;
      watched = doc;
      doc?.addEventListener('focusin', giveBack, true);
    },
    stop: () => document.removeEventListener('focusin', remember, true),
  };
}

export function filesIn(root: ParentNode): KnownFile[] {
  const files = new Map<string, KnownFile>();
  for (const el of findFileElements(root)) {
    const link = fileLinkOf(el);
    if (link && !files.has(link.id)) files.set(link.id, { id: link.id, url: link.href, name: fileTitleOf(el) ?? el.textContent?.trim() ?? '' });
  }
  return [...files.values()];
}

/** "View more" stands right under a list of rows. It has no menu and no state. */
function moreButtons(doc: Document): HTMLElement[] {
  const lists = [...doc.querySelectorAll<HTMLElement>('ol, ul')].filter((list) => list.querySelector(ROW));
  return [...doc.querySelectorAll<HTMLElement>('button:not([aria-haspopup]):not([aria-expanded])')].filter((button) => {
    if (button.offsetWidth === 0 || button.closest(ROW)) return false;
    const box = button.getBoundingClientRect();
    return lists.some((list) => {
      const { bottom, left, right } = list.getBoundingClientRect();
      return box.top >= bottom - 1 && box.top - bottom < 40 && box.left >= left - 1 && box.right <= right + 1;
    });
  });
}

const rowsOf = (doc: Document): HTMLElement[] => [...doc.querySelectorAll<HTMLElement>(ROW)];

/** Google adds the part under the header when the row opens. */
const isFilled = (row: HTMLElement): boolean => [...row.children].slice(1).some((part) => (part.textContent ?? '').trim() !== '');

function open(row: HTMLElement): void {
  const toggle = toggleOf(row);
  // What can not take the focus does not take it from the user.
  toggle?.removeAttribute('tabindex');
  toggle?.click();
}

/**
 * Read the Classwork page. `skip` holds the posts that are known already.
 * `onPosts` hears the posts as soon as they are ready.
 */
export async function readClasswork(
  url: string,
  signal: AbortSignal,
  skip: ReadonlySet<string> = new Set(),
  onPosts: (posts: ReadPost[]) => void = () => undefined,
): Promise<ReadPost[]> {
  const posts = await withFrame(url, ROW, signal, async (doc) => {
    await quiet(() => rowsOf(doc).length, 6000, signal);
    for (let more = moreButtons(doc); more.length > 0; more = moreButtons(doc)) {
      const before = rowsOf(doc).length;
      for (const button of more) button.click();
      if (!(await until(() => rowsOf(doc).length > before, 5000, signal))) break;
      await quiet(() => rowsOf(doc).length, 4000, signal);
    }
    const all: ReadPost[] = [];
    const wanted = rowsOf(doc).filter((row) => !skip.has(postIdOf(row)!));
    const opened = new Map<HTMLElement, { at: number; size: number; since: number; tries: number }>();
    /** The slowest files so far: a slow connection makes the wait longer. */
    let slowest = 0;
    let nextAt = 0;
    const isReady = (row: HTMLElement): boolean => {
      const seen = opened.get(row)!;
      const now = Date.now();
      const size = row.querySelectorAll('*').length;
      if (size !== seen.size) Object.assign(seen, { size, since: now });
      if (!isFilled(row)) {
        if (now - seen.at < EMPTY_ROW_MS) return false;
        if (seen.tries === 3) return true;
        Object.assign(seen, { at: now, tries: seen.tries + 1 });
        open(row);
        return false;
      }
      if (isStateLoading(row)) return now - seen.at > NO_FILES_LIMIT_MS;
      if (filesIn(row).length > 0) {
        if (now - seen.since < FILES_QUIET_MS) return false;
        slowest = Math.max(slowest, seen.since - seen.at);
        return true;
      }
      const patience = Math.min(Math.max(slowest * 2.5, NO_FILES_MS), NO_FILES_LIMIT_MS);
      return now - seen.at > patience && now - seen.since > QUIET_MS;
    };
    while (wanted.length > 0 || opened.size > 0) {
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
      if (wanted.length > 0 && Date.now() >= nextAt) {
        nextAt = Date.now() + NEXT_ROWS_MS;
        for (const row of wanted.splice(0, ROWS_AT_ONCE)) {
          open(row);
          opened.set(row, { at: Date.now(), size: 0, since: Date.now(), tries: 1 });
        }
      }
      await wait(POLL_MS);
      const ready = [...opened.keys()].filter(isReady);
      if (ready.length === 0) continue;
      // An empty row is not a row without files: say nothing about it.
      const posts = ready.filter(isFilled).map(
        (row): ReadPost => ({
          id: postIdOf(row)!,
          title: toggleOf(row)?.getAttribute('aria-label')?.trim() ?? '',
          files: filesIn(row),
          state: readState(row),
        }),
      );
      for (const row of ready) opened.delete(row);
      all.push(...posts);
      onPosts(posts);
    }
    return all;
  });
  return posts ?? [];
}

/** Read every post of the Stream, down to the first one of the class. */
export async function readStream(url: string, signal: AbortSignal, onFiles: (count: number) => void = () => undefined): Promise<ReadPost[]> {
  const files = await withFrame(url, POST, signal, async (doc) => {
    const count = (): number => doc.querySelectorAll(POST).length;
    await quiet(count, 6000, signal);
    for (;;) {
      const before = count();
      const last = [...doc.querySelectorAll<HTMLElement>(POST)].filter((el) => el.offsetHeight > 0).at(-1);
      last?.scrollIntoView({ block: 'end' });
      doc.scrollingElement?.scrollTo(0, doc.scrollingElement.scrollHeight);
      if (!(await until(() => count() > before, 4000, signal))) break;
      onFiles(filesIn(doc).length);
    }
    return filesIn(doc);
  });
  return files ? [{ id: 'stream', title: 'Stream', files, state: null }] : [];
}
