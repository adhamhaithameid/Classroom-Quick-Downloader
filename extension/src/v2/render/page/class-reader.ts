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
import { isStateLoading, readOwnState, readState, toggleOf, type WorkState } from './post-marks';

export interface ReadPost {
  id: string;
  title: string;
  files: KnownFile[];
  /** Student only. */
  state: WorkState | null;
  /** The name of its topic in Classwork. */
  topic?: string;
}

/** Google marks each topic of Classwork, on every page and in every language. Its menu has the mark too, so ask for the region. */
export const TOPIC_ATTR = 'data-topic-id';
const topicElement = (doc: Document, topic: string): Element | null => doc.querySelector(`[role="region"][${TOPIC_ATTR}="${CSS.escape(topic)}"]`);

/** The name of a topic is the first text of its header that is not a control. */
export function topicNameOf(header: Element): string {
  const walker = header.ownerDocument.createTreeWalker(header, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (text.data.trim() && !text.parentElement?.closest('button, i, [role="button"], [aria-hidden="true"], [data-cqd-injected]')) return text.data.trim();
  }
  return '';
}

const ROW = `li[${GOOGLE_POST_ATTR}]`;
/** A row of "View your work". It opens like a row of Classwork, and holds only what the student turned in. */
export const OWN_ROW = '[data-expandable-row-id]';
const POST = `[${GOOGLE_POST_ATTR}]`;
const LOAD_MS = 25_000;
/** A full page that shows no post and no spinner for this long has none. */
const EMPTY_MS = 2000;
const POLL_MS = 80;
/** Rows that wait for Google at the same time. */
const ROWS_AT_ONCE = 60;
/** The frame shares the thread of the page: open rows for this long, then let the page work. */
const SLICE_MS = 10;
/** No new row for this long: the list is complete. */
const LIST_QUIET_MS = 300;
/** "View more" gives its rows in this time. */
const MORE_ROWS_MS = 4000;
/** Files of a row come all together. */
const FILES_QUIET_MS = 200;
/** Without files, nothing says that a row is ready. Give the files this long at least, and until Google is quiet. */
const NO_FILES_MS = 2000;
const CALM_MS = 800;
const ROW_LIMIT_MS = 12_000;
/** A row that is still empty after this did not hear the click. */
const EMPTY_ROW_MS = 2500;
/** The Stream shows a spinner while it loads more posts. */
const STREAM_END_MS = 600;
const STREAM_LIMIT_MS = 10_000;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until `ready`, or until the time is over. */
async function until(ready: () => boolean, ms: number, signal: AbortSignal): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(POLL_MS)) {
    if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
    if (ready()) return true;
  }
  return ready();
}

/** Google shows a spinner. The page always holds some that are hidden. */
const isLoading = (doc: Document): boolean => [...doc.querySelectorAll<HTMLElement>('[role="progressbar"]')].some((bar) => bar.offsetHeight > 0);

/**
 * When the last answer of Google came, and how long to wait for one more: an
 * answer can start the next question, and a slow connection needs more time.
 */
function answers(doc: Document): { last: number; patience: number; isBroken: boolean } {
  const clock = doc.defaultView?.performance;
  let last = 0;
  let slowest = 0;
  let isBroken = false;
  for (const { responseEnd, duration, initiatorType, responseStatus, name } of (clock?.getEntriesByType?.('resource') ?? []) as PerformanceResourceTiming[]) {
    if (initiatorType !== 'xmlhttprequest' && initiatorType !== 'fetch') continue;
    last = Math.max(last, responseEnd);
    slowest = Math.max(slowest, duration);
    // Classroom itself did not answer. (Old browsers do not say it: undefined.)
    if ((responseStatus === 0 || responseStatus >= 500) && name.startsWith(location.origin)) isBroken = true;
  }
  return { last: last && clock!.timeOrigin + last, patience: Math.max(CALM_MS, Math.min(slowest * 1.5, ROW_LIMIT_MS / 2)), isBroken };
}

/**
 * A page of Classroom behind the real one. It has a real size, because Google
 * loads by what is in view, and it is inert, so it can never take the focus.
 * Null: the page did not load. `empty`: it loaded, and the class has no posts.
 */
async function withFrame<T>(url: string, ready: string, signal: AbortSignal, empty: T, read: (doc: Document) => Promise<T>): Promise<T | null> {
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
        if (keepFocus.watch(doc)) doc?.defaultView?.performance.setResourceTimingBufferSize?.(10_000);
        if (doc?.querySelector(ready)) return true;
        const now = doc?.body?.querySelectorAll('*').length ?? 0;
        if (now !== size || (doc && isLoading(doc))) since = Date.now();
        size = now;
        // A full page without a post: the class has none.
        return size > 200 && Date.now() - since > EMPTY_MS;
      },
      LOAD_MS,
      signal,
    );
    if (!found) return null;
    return frame.contentDocument?.querySelector(ready) ? await read(frame.contentDocument) : empty;
  } finally {
    keepFocus.stop();
    frame.remove();
  }
}

/**
 * Google focuses what it opens, also in a frame that is inert. The user may be
 * typing, so the focus goes back at once, before the next key.
 */
function focusKeeper(frame: HTMLIFrameElement): { watch(doc: Document | null): boolean; stop(): void } {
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
      if (doc === watched) return false;
      watched = doc;
      doc?.addEventListener('focusin', giveBack, true);
      return true;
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
export function moreButtons(doc: Document, topic?: string): HTMLElement[] {
  const part = partOf(doc, topic);
  const lists = [...part.querySelectorAll<HTMLElement>('ol, ul')].filter((list) => list.querySelector(ROW));
  return [...part.querySelectorAll<HTMLElement>('button:not([aria-haspopup]):not([aria-expanded])')].filter((button) => {
    if (button.offsetWidth === 0 || button.closest(ROW)) return false;
    const box = button.getBoundingClientRect();
    return lists.some((list) => {
      const { bottom, left, right } = list.getBoundingClientRect();
      return box.top >= bottom - 1 && box.top - bottom < 40 && box.left >= left - 1 && box.right <= right + 1;
    });
  });
}

/** A topic, or the whole page. */
const partOf = (doc: Document, topic?: string): ParentNode => (topic ? (topicElement(doc, topic) ?? doc.createDocumentFragment()) : doc);
const rowsOf = (doc: Document, { topic, rows = ROW }: ReadOptions): HTMLElement[] => [...partOf(doc, topic).querySelectorAll<HTMLElement>(rows)];

/** Google adds the part under the header when the row opens. */
const isFilled = (row: HTMLElement): boolean => (row.matches(ROW) ? [...row.children].slice(1) : [...row.querySelectorAll('[role="region"]')]).some((part) => (part.textContent ?? '').trim() !== '');

const titleOf = (row: HTMLElement): string => toggleOf(row)?.getAttribute('aria-label')?.trim() ?? '';

function open(row: HTMLElement): void {
  const toggle = toggleOf(row);
  // What can not take the focus does not take it from the user.
  toggle?.removeAttribute('tabindex');
  toggle?.click();
}

/** A connection can break while a page loads: open the page again, this many times. */
const PASSES = 4;
const NEXT_PASS_MS = 1500;

export interface ReadOptions {
  /** Posts that are known already. */
  skip?: ReadonlySet<string>;
  /** Read the rows of this topic only. */
  topic?: string;
  /** What a row is, on a page that is not Classwork. */
  rows?: string;
  /** Collects every post of the list, also the ones that `skip` names. */
  seen?: Set<string>;
  /** Hears the posts as soon as they are ready. */
  onPosts?: (posts: ReadPost[]) => void;
  /** Hears the state of a post, which comes before its files. */
  onState?: (id: string, state: WorkState) => void;
}

interface OpenRow {
  /** The last click on it. */
  at: number;
  size: number;
  changedAt: number;
  tries: number;
  told: boolean;
}

/** Opens the rows of one Classwork page and says when each one is complete. */
class RowReader {
  private readonly waiting: HTMLElement[] = [];
  private readonly known = new Set<HTMLElement>();
  private readonly opened = new Map<HTMLElement, OpenRow>();
  private changedAt = Date.now();
  /** Rows that gave no sure answer, because the connection broke. */
  readonly doubtful: HTMLElement[] = [];
  /** When the last new row came. */
  listChangedAt = Date.now();

  constructor(
    private readonly doc: Document,
    private readonly options: ReadOptions,
  ) {}

  get isIdle(): boolean {
    return this.waiting.length === 0 && this.opened.size === 0;
  }

  /** More rows can open now: do not wait for the next look. */
  get isBusyOpening(): boolean {
    return this.waiting.length > 0 && this.opened.size < ROWS_AT_ONCE;
  }

  findRows(): void {
    for (const row of rowsOf(this.doc, this.options)) {
      if (this.known.has(row)) continue;
      this.known.add(row);
      this.listChangedAt = Date.now();
      const id = postIdOf(row)!;
      this.options.seen?.add(id);
      if (!this.options.skip?.has(id)) this.waiting.push(row);
    }
  }

  openRows(): void {
    const end = performance.now() + SLICE_MS;
    while (this.waiting.length > 0 && this.opened.size < ROWS_AT_ONCE && performance.now() < end) {
      const row = this.waiting.shift()!;
      open(row);
      const now = Date.now();
      this.opened.set(row, { at: now, size: 0, changedAt: now, tries: 1, told: false });
    }
  }

  takeReady(): ReadPost[] {
    for (const [row, seen] of this.opened) {
      const size = row.querySelectorAll('*').length;
      if (size === seen.size) continue;
      seen.size = size;
      seen.changedAt = this.changedAt = Date.now();
    }
    let calmAt: number | null = null;
    const isCalm = (): boolean => {
      if (calmAt === null) {
        const { last, patience } = answers(this.doc);
        calmAt = Math.max(last, this.changedAt) + patience;
      }
      return Date.now() >= calmAt;
    };
    const posts: ReadPost[] = [];
    for (const [row, seen] of this.opened) {
      if (!this.isReady(row, seen, isCalm)) continue;
      this.opened.delete(row);
      const files = filesIn(row);
      // An empty row is not a row without files. Neither is one whose files did not load.
      if (!isFilled(row) || (files.length === 0 && answers(this.doc).isBroken)) {
        this.doubtful.push(row);
        continue;
      }
      const header = row.closest(`[role="region"][${TOPIC_ATTR}]`)?.firstElementChild;
      const topic = header ? topicNameOf(header) : '';
      posts.push({ id: postIdOf(row)!, title: titleOf(row), files, state: readState(row) ?? readOwnState(row), ...(topic && { topic }) });
    }
    return posts;
  }

  private isReady(row: HTMLElement, seen: OpenRow, isCalm: () => boolean): boolean {
    const age = Date.now() - seen.at;
    if (!isFilled(row)) {
      if (age < EMPTY_ROW_MS) return false;
      if (seen.tries === 3) return true;
      Object.assign(seen, { at: Date.now(), tries: seen.tries + 1 });
      open(row);
      return false;
    }
    if (isStateLoading(row)) return age > ROW_LIMIT_MS;
    this.tellState(row, seen);
    if (filesIn(row).length > 0) return Date.now() - seen.changedAt >= FILES_QUIET_MS;
    return age > ROW_LIMIT_MS || (age > NO_FILES_MS && isCalm());
  }

  private tellState(row: HTMLElement, seen: OpenRow): void {
    if (seen.told || !this.options.onState) return;
    const state = readState(row);
    if (!state) return;
    seen.told = true;
    this.options.onState(postIdOf(row)!, state);
  }
}

export interface ClassworkRead {
  posts: ReadPost[];
  /** Posts that Google did not show after several passes. */
  unread: Array<{ id: string; title: string }>;
}

/** Read the Classwork page: all rows, or only the ones that `options` names. */
export async function readClasswork(url: string, signal: AbortSignal, options: ReadOptions = {}): Promise<ClassworkRead> {
  const posts: ReadPost[] = [];
  const skip = new Set(options.skip);
  let unread: ClassworkRead['unread'] = [];
  for (let pass = 1; pass <= PASSES; pass += 1) {
    if (pass > 1) await wait(NEXT_PASS_MS);
    const read = await readPage(url, signal, { ...options, skip });
    if (!read) continue;
    posts.push(...read.posts);
    for (const { id } of read.posts) skip.add(id);
    // The page loads, and these rows still say nothing: more passes will not help.
    const isStuck = pass > 1 && read.posts.length === 0 && read.unread.length === unread.length;
    unread = read.unread;
    if (unread.length === 0 || isStuck) return { posts, unread };
  }
  // The page never loaded: that is not a class without posts.
  if (posts.length === 0 && unread.length === 0) throw new Error('Classwork did not load');
  return { posts, unread };
}

function readPage(url: string, signal: AbortSignal, options: ReadOptions): Promise<ClassworkRead | null> {
  return withFrame<ClassworkRead>(url, options.rows ?? ROW, signal, { posts: [], unread: [] }, async (doc) => {
    const reader = new RowReader(doc, options);
    const all: ReadPost[] = [];
    /** The last click on "View more". */
    let moreAt = 0;
    for (;;) {
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
      reader.findRows();
      reader.openRows();
      const ready = reader.takeReady();
      if (ready.length > 0) {
        all.push(...ready);
        options.onPosts?.(ready);
      }
      const quietFor = Date.now() - Math.max(reader.listChangedAt, moreAt);
      if (quietFor > (moreAt > reader.listChangedAt ? MORE_ROWS_MS : LIST_QUIET_MS)) {
        // The last click brought nothing: the button is not for more rows.
        const more = moreAt > reader.listChangedAt ? [] : moreButtons(doc, options.topic);
        for (const button of more) button.click();
        if (more.length > 0) moreAt = Date.now();
        else if (reader.isIdle && !isLoading(doc)) {
          return { posts: all, unread: reader.doubtful.map((row) => ({ id: postIdOf(row)!, title: titleOf(row) })) };
        }
      }
      await wait(reader.isBusyOpening ? 0 : POLL_MS);
    }
  });
}

/** Read every post of the Stream, down to the first one of the class. */
export async function readStream(url: string, signal: AbortSignal, onFiles: (files: KnownFile[]) => void = () => undefined): Promise<ReadPost[]> {
  const readAll = async (doc: Document): Promise<KnownFile[]> => {
    const count = (): number => doc.querySelectorAll(POST).length;
    for (;;) {
      const before = count();
      const last = [...doc.querySelectorAll<HTMLElement>(POST)].filter((el) => el.offsetHeight > 0).at(-1);
      last?.scrollIntoView({ block: 'end' });
      doc.scrollingElement?.scrollTo(0, doc.scrollingElement.scrollHeight);
      let busyAt = Date.now();
      await until(
        () => {
          if (isLoading(doc)) busyAt = Date.now();
          return count() > before || Date.now() - busyAt > STREAM_END_MS;
        },
        STREAM_LIMIT_MS,
        signal,
      );
      if (count() === before) break;
      onFiles(filesIn(doc));
    }
    // The files of the last posts come after the posts.
    const from = Date.now();
    await until(
      () => {
        const { last, patience } = answers(doc);
        return Date.now() >= Math.max(last, from) + patience;
      },
      ROW_LIMIT_MS,
      signal,
    );
    return filesIn(doc);
  };
  for (let pass = 1; pass <= PASSES; pass += 1) {
    if (pass > 1) await wait(NEXT_PASS_MS);
    const files = await withFrame(url, POST, signal, [], readAll);
    if (files) return files.length > 0 ? [{ id: 'stream', title: 'Stream', files, state: null }] : [];
  }
  throw new Error('the Stream did not load');
}
