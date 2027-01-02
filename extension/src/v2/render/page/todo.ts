/**
 * TO-DO PAGE: the lists of all classes (/a/not-turned-in, /a/missing,
 * /a/turned-in). A row gets a due date tag, and a button that saves the files
 * of its post.
 *
 * A row holds the ids of its post and its class, and no files. A click reads the
 * row of that post in Classwork, in a hidden frame (class-reader.ts), and the
 * files go the way of "Download post". Nothing is asked before the click.
 *
 * No flags here: a row does not say how many comments a post has, or that it was
 * edited. To know it, each post of the list would have to be asked for.
 */
import { FOUND_POST_ATTR, GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { bump } from '../../../privacy/daily-bump';
import { reportProblem } from '../../../problems/report-problem';
import { createDownloadButton, isCancelArmed, setDownloadButtonState } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { resolveDownloadUrl } from '../../decision/download-url';
import { getRunFor, handleDownloadAllClickV2, setGroupApiFiles, type GroupApiFile } from '../download-all-controller';
import { filesLabel, uiText } from '../ui-text';
import { classOf, classworkUrl, keepPosts, knownPosts, type ClassPath } from './class-data';
import { readClasswork, type ReadPost } from './class-reader';
import { readDue, readWeekday, type Due } from './due-date';
import { addStyle, draw, highlight } from './post-marks';

export type TodoTab = 'not-turned-in' | 'missing' | 'turned-in';

/** The tab of the To-do page at this path, with or without "/u/1". It ends with "all", or with one class. */
export function todoTabOf(path: string): TodoTab | null {
  return (/^(?:\/u\/\d+)?\/a\/(not-turned-in|missing|turned-in)\/[\w-]+\/?$/.exec(path)?.[1] as TodoTab | undefined) ?? null;
}

const BOX = 'cqd-todo-box';
const ROW_MARK = 'data-cqd-todo';
const STYLE_ID = 'cqd-todo';
const ID = `[${GOOGLE_POST_ATTR}][data-course-id]`;
/** How long "0 files" or "Download failed." stays on the button. */
const RESULT_MS = 3000;
/** Each read is a hidden page of Classroom: this many run, the others wait. */
const READS_AT_ONCE = 2;

interface Row {
  id: string;
  where: ClassPath;
  title: string;
  course: string;
}

interface Read {
  stop: AbortController;
  isWaiting: boolean;
}

/** Posts that are read now, or wait for it. Google can draw a row anew meanwhile. */
const reading = new Map<string, Read>();
/** Take the note of a result off its button. */
const resets = new Map<string, ReturnType<typeof setTimeout>>();
let busy = 0;
const queue: Array<() => void> = [];
const buttons = new Map<string, HTMLButtonElement>();

const own = (el: Element | null | undefined): string =>
  el ? [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim() : '';

/** The parts of a row: the block with the ids holds the title block, and the date when there is one. */
function partsOf(li: Element): { mark: Element; link: HTMLAnchorElement; words: Element[]; dates: Element | undefined } | null {
  const mark = li.querySelector(ID);
  const link = mark?.closest('a');
  const title = mark?.firstElementChild;
  if (!mark || !link || !title || !li.contains(link)) return null;
  // The next block with a paragraph. "Posted Dec 2" is in the title block, and is not a due date.
  const dates = [...mark.children].slice(1).find((part) => part.querySelector(':scope > p'));
  return { mark, link, words: [...title.children].filter((el) => el.tagName === 'P'), dates };
}

/** When the words of a date were seen first: a weekday names a day of that week. */
const seen = new WeakMap<Element, { words: string; at: Date }>();

/**
 * The due date of a row. The first paragraph of the date block holds all of it,
 * also on a phone, where Google shows it in two other lines. A day that passed
 * gives nothing.
 */
function dueOf(dates: Element, tab: TodoTab, now: Date, lang: string): Due | null {
  const line = dates.querySelector(':scope > p');
  if (!line) return null;
  const words = own(line);
  let first = seen.get(line);
  if (first?.words !== words) seen.set(line, (first = { words, at: now }));
  // Closed work: Google adds a line under the date. There is nothing to hurry for.
  const isClosed = [...dates.children].some((el) => el.tagName !== 'P' && !el.querySelector('p') && el.textContent?.trim());
  if (isClosed) return null;
  // On Missing a weekday is a day that passed.
  return readDue(words, now, lang) ?? (tab === 'missing' ? null : readWeekday(words, now, lang, first.at));
}

function markRow(li: Element, tab: TodoTab, isOn: boolean, now: Date, lang: string): void {
  const parts = partsOf(li);
  const title = parts?.words[0];
  const block = parts?.mark.firstElementChild;
  if (!parts || !(title instanceof HTMLElement) || !(block instanceof HTMLElement)) return;
  const due = isOn && parts.dates && tab !== 'turned-in' ? dueOf(parts.dates, tab, now, lang) : null;
  for (const line of parts.dates?.querySelectorAll<HTMLElement>('p') ?? []) highlight(line, due);
  // Google cuts a long title, so the tag stands beside it. A phone shows the date in a second form: there
  // the tag stays in the line of the title.
  const onPhone = !!parts.dates?.querySelector(':scope > div')?.getClientRects().length;
  const place = onPhone ? title.lastElementChild : block.nextElementSibling;
  for (const old of parts.mark.querySelectorAll('.cqd-marks')) if (old !== place) old.remove();
  draw(onPhone ? title : block, onPhone, null, due, now, lang);
}

function rowOf(li: Element): Row | null {
  const parts = partsOf(li);
  if (!parts) return null;
  const where = classOf(new URL(parts.link.href, location.href).pathname);
  const id = parts.mark.getAttribute(GOOGLE_POST_ATTR);
  return where && id ? { id, where, title: own(parts.words[0]), course: own(parts.words[1]) } : null;
}

/** Wait for a free place. A read that is cancelled leaves the queue. */
function turn(signal: AbortSignal): Promise<void> {
  if (busy < READS_AT_ONCE) {
    busy += 1;
    return Promise.resolve();
  }
  return new Promise((go, drop) => {
    const start = (): void => {
      signal.removeEventListener('abort', quit);
      go();
    };
    const quit = (): void => {
      queue.splice(queue.indexOf(start), 1);
      drop(signal.reason);
    };
    queue.push(start);
    signal.addEventListener('abort', quit, { once: true });
  });
}

/** Give the place to the next one. */
function leave(): void {
  const next = queue.shift();
  if (next) next();
  else busy -= 1;
}

const knownPost = ({ id, where }: Row): ReadPost | undefined =>
  knownPosts(where).find((post) => post.id === id && post.files.length > 0);

/** The post with its files: from an earlier read in this tab, or from its row in Classwork. */
async function readPost(row: Row, signal: AbortSignal): Promise<ReadPost> {
  const known = knownPost(row);
  if (known) return known;
  const { posts } = await readClasswork(classworkUrl(row.where), signal, { only: row.id });
  const post = posts.find((found) => found.id === row.id);
  if (!post) throw new Error('the post is not in Classwork');
  keepPosts(row.where, posts);
  return post;
}

/** Take the result of the last click off the button. */
function clearSaid(id: string): void {
  clearTimeout(resets.get(id));
  buttons.get(id)?.removeAttribute('data-cqd-note');
}

/** Show a result, then the button is as before. "0 files" is a note, not a failure. */
function say(id: string, state: 'error' | 'cancelled' | 'idle', message: string): void {
  const button = buttons.get(id);
  if (!button) return;
  clearSaid(id);
  if (state === 'idle') button.setAttribute('data-cqd-note', '');
  setDownloadButtonState(button, state, { message });
  resets.set(id, setTimeout(() => {
    if (reading.has(id) || getRunFor(id)) return;
    clearSaid(id);
    setDownloadButtonState(buttons.get(id) ?? button, 'idle');
  }, RESULT_MS));
}

function showRead(button: HTMLButtonElement, { isWaiting }: Read): void {
  button.removeAttribute('data-cqd-note');
  setDownloadButtonState(button, 'loading', { label: isWaiting ? uiText.waiting() : uiText.scanning(), message: '' });
}

async function onClick(event: MouseEvent, row: Row): Promise<void> {
  // The row opens its post on a click.
  event.preventDefault();
  event.stopPropagation();
  const button = event.currentTarget as HTMLButtonElement;
  // A script on the page must not start a download.
  if (!event.isTrusted) return;
  bump('used.todo');
  const running = reading.get(row.id);
  if (running) {
    if (isCancelArmed(button)) {
      running.stop.abort();
      reading.delete(row.id);
      say(row.id, 'cancelled', '');
    }
    return;
  }
  // A download of this post runs or waits with failed files: the click cancels it, or tries again.
  if (getRunFor(row.id)) {
    handleDownloadAllClickV2(row.id, button);
    return;
  }
  const stop = new AbortController();
  const read: Read = { stop, isWaiting: !knownPost(row) && busy >= READS_AT_ONCE };
  reading.set(row.id, read);
  clearSaid(row.id);
  showRead(button, read);
  let post: ReadPost;
  try {
    await turn(stop.signal);
    try {
      read.isWaiting = false;
      if (!stop.signal.aborted) showRead(buttons.get(row.id) ?? button, read);
      post = await readPost(row, stop.signal);
    } finally {
      leave();
    }
  } catch (error) {
    if (stop.signal.aborted) return;
    reading.delete(row.id);
    reportProblem('page.todo', error);
    say(row.id, 'error', uiText.failed());
    return;
  }
  if (stop.signal.aborted) return;
  reading.delete(row.id);
  if (post.files.length === 0) {
    say(row.id, 'idle', filesLabel(0));
    return;
  }
  const around = { course: row.course, post: post.title || row.title, topic: post.topic };
  setGroupApiFiles(row.id, post.files.map((file): GroupApiFile => ({ fileId: file.id, url: resolveDownloadUrl(file.url), name: file.name, ext: '', around })));
  const now = buttons.get(row.id) ?? button;
  setDownloadButtonState(now, 'idle');
  handleDownloadAllClickV2(row.id, now);
}

function addButton(li: Element): void {
  const row = rowOf(li);
  if (!row || !(li instanceof HTMLElement)) return;
  const known = li.querySelector<HTMLElement>(`:scope > .${BOX}`);
  // A class page removes marks of posts that are not Google's: put it back.
  known?.setAttribute(FOUND_POST_ATTR, row.id);
  if (known?.dataset.cqdTodoPost === row.id) return;
  known?.remove();
  const box = document.createElement('span');
  box.className = BOX;
  box.setAttribute('data-cqd-injected', 'true');
  // The runner of "Download post" looks for files around its button: this box is the post, and holds none.
  box.setAttribute(FOUND_POST_ATTR, row.id);
  box.dataset.cqdTodoPost = row.id;
  const button = createDownloadButton('post', { name: row.title, dark: isPageDark() });
  button.classList.add('cqd-compact');
  button.addEventListener('click', (event) => void onClick(event, row));
  box.append(button);
  li.setAttribute(ROW_MARK, '');
  li.append(box);
  buttons.set(row.id, button);
  const read = reading.get(row.id);
  if (read) showRead(button, read);
}

function removeButtons(): void {
  for (const box of document.querySelectorAll(`.${BOX}`)) box.remove();
  for (const row of document.querySelectorAll(`[${ROW_MARK}]`)) row.removeAttribute(ROW_MARK);
  for (const { stop } of reading.values()) stop.abort();
  for (const id of resets.keys()) clearTimeout(resets.get(id));
  reading.clear();
  buttons.clear();
}

export function clearTodo(): void {
  removeButtons();
  document.getElementById(STYLE_ID)?.remove();
}

/** Call it on each change of the page. Nothing here asks Google for anything. */
export function syncTodo({ due, buttons: isOn }: { due: boolean; buttons: boolean }, path = location.pathname, now = new Date()): void {
  if (!isOn && document.querySelector(`.${BOX}`)) removeButtons();
  const tab = todoTabOf(path);
  if (!tab) return;
  const rows = [...new Set([...document.querySelectorAll(ID)].map((mark) => mark.closest('li')).filter((li): li is HTMLLIElement => li !== null))];
  if (rows.length === 0) return;
  addStyle();
  addTodoStyle();
  const lang = document.documentElement.lang || 'en';
  for (const li of rows) {
    markRow(li, tab, due, now, lang);
    if (isOn) addButton(li);
  }
}

/** The button stands at the end of the row, and the link of the row leaves its place free. */
const CSS_TEXT = `
li[${ROW_MARK}] { position: relative; }
/* The row can be a flex box: its link must be free to become narrower. */
li[${ROW_MARK}] > * { min-width: 0; }
li[${ROW_MARK}] a { padding-inline-end: 60px !important; }
.${BOX} { position: absolute; inset-block: 0; inset-inline-end: 8px; display: flex; align-items: center; pointer-events: none; }
/* Twice: the sheet of the buttons gives a post button a margin at its end. */
.${BOX} > .cqd-btn.cqd-btn { margin: 0; pointer-events: auto; }
/* The tag is a little higher than a line of text: the line stays as high as it was. */
li[${ROW_MARK}] p .cqd-marks, li p > .cqd-marks { margin-block: -4px; }
/* The tag beside the title: the title is cut before it is. */
li[${ROW_MARK}] ${ID} > :first-child { min-width: 0; }
li[${ROW_MARK}] ${ID} > .cqd-marks { flex: none; margin-inline: auto 12px; }
/* The date keeps its width, so it does not wrap and the row keeps its height. */
li[${ROW_MARK}] ${ID} > .cqd-marks ~ * { flex: none; }
/* Without words, the empty part for them still took a gap: the arrow stood off the middle. */
.${BOX} .cqd-download-all-sub:empty { display: none; }
/* Why a download failed: on the button, on every screen. */
.${BOX} > .cqd-btn.cqd-btn[data-cqd-reason]:not([data-cqd-cancelable]) { width: 300px; max-width: calc(100vw - 32px); height: 60px; padding: 6px 12px; justify-content: flex-start; border-radius: 18px; }
.${BOX} > .cqd-btn.cqd-btn[data-cqd-reason] .cqd-download-all-sub { display: block; max-width: 240px; white-space: normal; line-height: 1.2; text-align: start; opacity: 1; }
/* "0 files": a note in a quiet color. */
.${BOX} > .cqd-btn.cqd-btn[data-cqd-note] { --note: #444746; --note-bg: #e4e7eb; padding-inline: 10px; background-color: var(--note-bg) !important; color: var(--note) !important; box-shadow: none !important; }
.${BOX} > .cqd-btn.cqd-btn.cqd-theme-dark[data-cqd-note] { --note: #e3e3e3; --note-bg: #3c4043; }
.${BOX} > .cqd-btn.cqd-btn[data-cqd-note]::before { content: none; }
.${BOX} > .cqd-btn[data-cqd-note] .cqd-icon-wrapper { display: none; }
.${BOX} > .cqd-btn.cqd-btn[data-cqd-note] .cqd-download-all-sub { display: block; max-width: none; margin: 0; opacity: 1; }
@media (max-width: 600px) {
  .${BOX} > .cqd-btn.cqd-btn[data-cqd-note] { padding-inline: 0; }
  li[${ROW_MARK}] a { padding-inline-end: 64px !important; }
  .${BOX} { inset-inline-end: 4px; }
}
`;

function addTodoStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.append(style);
}
