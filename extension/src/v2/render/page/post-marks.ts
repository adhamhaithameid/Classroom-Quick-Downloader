// filepath: extension/src/v2/render/page/post-marks.ts
/**
 * POST MARKS: small tags beside the title of a Classwork row, or on the page of
 * a post: the state of your work (#1056), and how soon it is due (#1057).
 *
 * The state is Google's own word, copied from the open row, so it is right in
 * every language. A closed row does not hold it: the class reader reads it in
 * a hidden frame (class-reader.ts). No class name of Google is used: they change.
 *
 * A row also shows its flags here, as tags in the same line. The badge of the
 * flag renderer has no place in a row: it stood on the icon of the post.
 */
import { GOOGLE_POST_ATTR, postIdOf } from '../../../detect/structure/post-root';
import { measureAgain } from '../../../ui/download-button/header-place';
import { commentsLabel, uiText } from '../ui-text';
import { dayWords, readDue, timeLeft, urgencyOf, type Due } from './due-date';

export type Tone = 'good' | 'bad' | 'late' | 'plain';
export interface WorkState {
  text: string;
  tone: Tone;
}

const MARKS = 'cqd-marks';
const DUE = 'cqd-due';
const STYLE_ID = 'cqd-post-marks';
const ROW = `li[${GOOGLE_POST_ATTR}]`;
const NOT_TEXT = `button, a, i, h1, .${MARKS}, [data-cqd-injected], [aria-hidden="true"], [role="tooltip"], style, script`;

const states = new Map<string, WorkState>();

/** The class reader knows the state of rows that were never opened. */
export function setWorkState(postId: string, state: WorkState | null): void {
  if (state) states.set(postId, state);
}

function textNodes(root: Element): Text[] {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    const box = text.parentElement?.closest(NOT_TEXT);
    if (text.data.trim() && !(box && root.contains(box))) found.push(text);
  }
  return found;
}

const boxOf = (text: Text): DOMRect => {
  const range = text.ownerDocument.createRange();
  range.selectNodeContents(text);
  return range.getBoundingClientRect();
};

/** Google's color says it: green is done, red is missing. */
export function toneOf(text: string, color: string): Tone {
  if (/\blate\b/i.test(text)) return 'late';
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  if (g > r + 20 && g > b + 10) return 'good';
  if (r > g + 40 && r > b + 30) return 'bad';
  return 'plain';
}

/** The control that opens a row. Its label is the title of the post. */
export const toggleOf = (row: Element): HTMLElement | null => row.querySelector<HTMLElement>('[aria-expanded]:not([aria-haspopup])');

/** Google marks the state of a submission. Hidden words there only hold the width. */
const STATE = '[data-submission-id][data-render-simple-labels]';

/**
 * While Google loads the state it writes "Loading submission details" there.
 * Then the hidden word that holds the width comes first; later it comes last.
 */
export const isStateLoading = (row: Element): boolean => row.querySelector(`${STATE} > [aria-hidden="true"]:first-child`) !== null;

/** Google puts invisible direction marks around a title on a right-to-left page. */
const plain = (text: string | null | undefined): string => (text ?? '').replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').trim();

/**
 * The state of your work in an open row. When the mark of Google is not there,
 * it is the word at the end of the line that starts with the "Posted" date.
 */
export function readState(row: Element): WorkState | null {
  const [header, ...parts] = row.children;
  if (!header || isStateLoading(row)) return null;
  const marked = [...row.querySelectorAll(STATE)].filter((el) => !header.contains(el)).flatMap(textNodes);
  const words = marked.length > 0 ? marked : besideDate(row, parts.flatMap(textNodes));
  const text = [...new Set(words.map((node) => plain(node.data)))].join(', ');
  // A teacher sees numbers there: "12 Turned in".
  if (!text || text.length > 40 || /\p{Nd}/u.test(text)) return null;
  const el = words[0]!.parentElement!;
  return { text, tone: toneOf(text, (el.ownerDocument.defaultView ?? window).getComputedStyle(el).color) };
}

/** The state or the grade in a row of "View your work", as it stands there: "Turned in", "18/20". */
export function readOwnState(row: Element): WorkState | null {
  if (row.tagName === 'LI') return null;
  const words = [...row.querySelectorAll(STATE)].flatMap(textNodes).map((node) => plain(node.data));
  const text = [...new Set(words)].join(', ').slice(0, 60);
  return text ? { text, tone: 'plain' } : null;
}

function besideDate(row: Element, lines: Text[]): Text[] {
  const rtl = getComputedStyle(row).direction === 'rtl';
  const rowBox = row.getBoundingClientRect();
  const middle = rowBox.left + rowBox.width / 2;
  const posted = lines.find((text) => boxOf(text).height > 0);
  // The first line of an open row is the date it was posted.
  if (!posted || !/\p{Nd}/u.test(posted.data)) return [];
  const postedBox = boxOf(posted);
  const beside = lines.filter((text) => {
    const box = boxOf(text);
    if (text === posted || box.height === 0) return false;
    const sameLine = Math.abs(box.top + box.height / 2 - postedBox.top - postedBox.height / 2) < 14;
    return sameLine && (rtl ? box.right < middle : box.left > middle);
  });
  return beside.length === 1 ? beside : [];
}

/**
 * "Assigned" is not worth a tag: nothing happened yet. Google fills the round
 * icon of such work, and draws only an outline when you are done with it.
 */
function isOpenWork(row: Element, { text, tone }: WorkState): boolean {
  if (tone !== 'plain') return false;
  if (/^assigned$/i.test(text)) return true;
  const circle = row.querySelector('i')?.parentElement;
  return !!circle && !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(getComputedStyle(circle).backgroundColor);
}
/** Turned in, graded or missing: there is no deadline to wait for. */
const isOver = ({ text, tone }: WorkState): boolean => tone !== 'plain' || /^(graded|returned)$/i.test(text);

/** The flags of a row, as tags: how many comments, and the pen of an edited post. */
function flagTags(row: Element): HTMLElement[] {
  const badge = row.querySelector('.cqd-flag');
  if (!badge) return [];
  return (['comment', 'edited'] as const).flatMap((kind) => {
    const part = badge.classList.contains('cqd-both-badge')
      ? badge.querySelector(`.cqd-both-icon-${kind}`)?.parentElement
      : badge.classList.contains(`cqd-${kind}-badge`) && badge;
    const icon = part && part.querySelector('svg');
    if (!icon) return [];
    const count = kind === 'comment' ? (part.querySelector('.cqd-flag-text, .cqd-both-value')?.textContent ?? '') : '';
    const el = tag(`cqd-flag-tag cqd-flag-${kind}`, '');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', kind === 'comment' ? commentsLabel(Number(count) || 0) : uiText.edited());
    el.append(icon.cloneNode(true), count);
    return [el];
  });
}

function tag(className: string, text: string): HTMLElement {
  const el = document.createElement('span');
  el.className = `cqd-mark ${className}`;
  el.textContent = text;
  return el;
}

const shown = new WeakMap<Element, string>();

/** Draw the tags after `anchor`, or at the end of its line. False: they were there already, and nothing changed. */
export function draw(anchor: HTMLElement, inLine: boolean, state: WorkState | null, due: Due | null, now: Date, lang: string, flags: HTMLElement[] = []): boolean {
  const tags = [...flags];
  if (state) tags.push(tag(`cqd-state-${state.tone}`, state.text));
  if (due) {
    const left = timeLeft(due, now, lang);
    tags.push(tag(`cqd-due-${urgencyOf(due)}`, [dayWords(due, lang), left].filter(Boolean).join(' · ')));
  }
  const next = inLine ? anchor.lastElementChild : anchor.nextElementSibling;
  let box = next?.classList.contains(MARKS) ? (next as HTMLElement) : null;
  if (tags.length === 0) {
    box?.remove();
    return box !== null;
  }
  const key = tags.map((el) => `${el.className}|${el.textContent}`).join('||');
  if (box && shown.get(box) === key) return false;
  if (!box) {
    box = document.createElement('span');
    box.className = MARKS;
    box.setAttribute('data-cqd-injected', 'true');
    if (inLine) anchor.append(box);
    else anchor.after(box);
  }
  box.replaceChildren(...tags);
  shown.set(box, key);
  return true;
}

/** The color of the date itself. */
export function highlight(dateEl: HTMLElement, due: Due | null): void {
  const want = due ? urgencyOf(due) : null;
  if ((dateEl.getAttribute(`data-${DUE}`) ?? null) === want) return;
  if (want) dateEl.setAttribute(`data-${DUE}`, want);
  else dateEl.removeAttribute(`data-${DUE}`);
}

export interface MarkOptions {
  due: boolean;
  states: boolean;
}

function markRow(row: HTMLElement, options: MarkOptions, now: Date, lang: string): void {
  const header = row.firstElementChild;
  const words = header ? textNodes(header) : [];
  // The first text can be hidden: "Completed Assignment", for the icon.
  const name = plain(toggleOf(row)?.getAttribute('aria-label'));
  const title = (words.find((text) => plain(text.data) === name) ?? words[0])?.parentElement;
  const date = words.findLast((text) => boxOf(text).height > 0) ?? words.at(-1);
  const dateEl = date?.parentElement;
  if (!header || !title || !dateEl || title === dateEl) return;
  // On a phone Google writes the date under the title: the tags follow it there.
  const isUnderTitle = boxOf(date).top >= title.getBoundingClientRect().bottom - 6;
  const anchor = isUnderTitle ? dateEl : title;
  for (const old of row.querySelectorAll<HTMLElement>(`.${MARKS}`)) {
    if (old !== (isUnderTitle ? dateEl.lastElementChild : title.nextElementSibling)) old.remove();
  }

  const id = postIdOf(row)!;
  if (toggleOf(row)?.getAttribute('aria-expanded') === 'true') {
    const state = readState(row);
    if (state) states.set(id, state);
  }
  const state = states.get(id) ?? null;
  const due = state && isOver(state) ? null : readDue(date.data, now, lang);
  highlight(dateEl, options.due ? due : null);
  const isNew = draw(anchor, isUnderTitle, options.states && state && !isOpenWork(row, state) ? state : null, options.due ? due : null, now, lang, flagTags(row));
  if (isNew) measureAgain(row);
}

/** The page of one post: the date stands under the title. */
function markDetails(post: HTMLElement, options: MarkOptions, now: Date, lang: string): void {
  const state = states.get(postIdOf(post)!);
  let found = !options.due || (state !== undefined && isOver(state));
  // The first few texts are the author, the dates and the points.
  for (const el of new Set(textNodes(post).slice(0, 8).map((text) => text.parentElement!))) {
    // One date gets the tag. A date that has passed loses it.
    const due = found ? null : readDue(el.textContent ?? '', now, lang);
    if (due) found = true;
    highlight(el, due);
    draw(el, false, null, due, now, lang);
  }
}

/** Bring all tags on the page up to date. True: a clock is running on one. */
export function markPosts(options: MarkOptions, now = new Date()): boolean {
  if (!options.due && !options.states && !document.querySelector(`${ROW} .cqd-flag`)) {
    clearMarks();
    return false;
  }
  addStyle();
  const lang = document.documentElement.lang || 'en';
  for (const row of document.querySelectorAll<HTMLElement>(ROW)) markRow(row, options, now, lang);
  const title = [...document.querySelectorAll('h1')].find((h1) => h1.closest(`[${GOOGLE_POST_ATTR}]`));
  const post = title?.closest<HTMLElement>(`[${GOOGLE_POST_ATTR}]`);
  if (post) markDetails(post, options, now, lang);
  return document.querySelector(`.${MARKS} [class*="${DUE}-"]`) !== null;
}

export function clearMarks(): void {
  for (const el of document.querySelectorAll(`.${MARKS}`)) el.remove();
  for (const el of document.querySelectorAll(`[data-${DUE}]`)) el.removeAttribute(`data-${DUE}`);
}

export function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/* Each pair of text and background is 4.5:1 or more, in light and in dark. */
const CSS = `
.${MARKS} {
  --good: #0f5223; --good-bg: #dff3e4;
  --bad: #8c1d18; --bad-bg: #fce4e2;
  --warm: #6b3a00; --warm-bg: #ffe8cc;
  --info: #0842a0; --info-bg: #dfeafe;
  --comment: #6a00ae; --comment-bg: #f2e3ff;
  --edited: #00555f; --edited-bg: #d5f0f3;
  --plain: #444746; --plain-bg: #e4e7eb;
  --page: #ffffff;
  display: inline-flex;
  flex: none;
  gap: 6px;
  margin-inline: 10px 4px;
  vertical-align: middle;
  pointer-events: none;
}
html[data-cqd-theme="dark"] .${MARKS} {
  --good: #a5e6b8; --good-bg: #12361f;
  --bad: #f9c8c4; --bad-bg: #4f1714;
  --warm: #ffcf99; --warm-bg: #432600;
  --info: #c3d8fd; --info-bg: #12305f;
  --comment: #e2c4ff; --comment-bg: #3c1558;
  --edited: #94e6f0; --edited-bg: #073b42;
  --plain: #d5d8d6; --plain-bg: #333537;
  --page: #131314;
}
.cqd-mark {
  box-sizing: border-box;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  color: var(--plain);
  background: var(--plain-bg);
  font: 500 12px/22px "Google Sans", Roboto, Arial, sans-serif;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
  white-space: nowrap;
}
.cqd-state-good { color: var(--good); background: var(--good-bg); }
.cqd-state-bad, .cqd-due-today { color: var(--bad); background: var(--bad-bg); }
.cqd-state-late, .cqd-due-soon { color: var(--warm); background: var(--warm-bg); }
.cqd-due-week { color: var(--info); background: var(--info-bg); }
.cqd-flag-comment { color: var(--comment); background: var(--comment-bg); }
.cqd-flag-edited { color: var(--edited); background: var(--edited-bg); }
.cqd-flag-tag { display: inline-flex; align-items: center; gap: 4px; padding: 0 6px; }
.cqd-flag-tag svg { flex: none; width: 14px; height: 14px; }
li:has(.cqd-flag-tag) :is(.cqd-flag, .cqd-overlay-container) { display: none !important; }

[data-${DUE}="today"] { color: #b3261e !important; font-weight: 500; }
[data-${DUE}="soon"] { color: #8a4b00 !important; font-weight: 500; }
[data-${DUE}="week"] { color: #0b57d0 !important; }
html[data-cqd-theme="dark"] [data-${DUE}="today"] { color: #f2b8b5 !important; }
html[data-cqd-theme="dark"] [data-${DUE}="soon"] { color: #ffb86b !important; }
html[data-cqd-theme="dark"] [data-${DUE}="week"] { color: #a8c7fa !important; }

/* A phone: the row is one short line under the title. */
@media (max-width: 600px) {
  /* No room: the tag stays whole at the end of the line, over the end of the date. The date fades out before it. */
  li .${MARKS} { margin-inline: 3px 0; gap: 4px; vertical-align: 1px; position: sticky; inset-inline-end: 0; border-radius: 5px; background: var(--page); box-shadow: 0 0 4px 4px var(--page); }
  li :has(> .${MARKS}:last-child) { text-overflow: clip !important; }
  li .cqd-mark { height: 18px; padding: 0 5px; border-radius: 5px; font-size: 11px; line-height: 18px; }
  li .cqd-flag-tag { gap: 3px; padding: 0 4px; }
  li .cqd-flag-tag svg { width: 12px; height: 12px; }
}
@media (forced-colors: active) { .cqd-mark { border: 1px solid CanvasText; line-height: 20px; } }
`;
