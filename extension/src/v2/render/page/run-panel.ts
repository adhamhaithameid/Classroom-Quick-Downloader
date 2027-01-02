// filepath: extension/src/v2/render/page/run-panel.ts
/**
 * RUN PANEL: what "Download all" and "Download topic" are doing now. It says the
 * step (scanning, downloading, zipping), and lists every file of the queue with
 * its state, then the topics that wait. Where "Download all" stands, the panel
 * takes its place, small, and its list opens over the page. Else it stands in
 * the corner, so it stays when the user goes to another page of Classroom.
 */
import type { FileMark } from '../../../contracts/zip';
import { isPageDark } from '../../../ui/theme';
import { pageWords, type PageWords } from '../../../ui/page-words';
import { filesLabel, uiText } from '../ui-text';
import { classOf } from './class-data';
import { allRuns, cancelRun, dismissRun, isEnded, onRunChange, scanAgain, wordsOf, type Run, type RunStep } from './class-run';

const PANEL = 'cqd-run-panel';
const STYLE_ID = 'cqd-run-panel-style';
const PHONE = '(max-width: 600px)';
/** The box of "Download all" (page-download.ts). */
const SLOT = 'cqd-page-download-box';
const REPLACED = 'data-cqd-replaced';
/** The user scrolls the list: leave it alone for this long. */
const HANDS_OFF_MS = 4000;
const STEPS: readonly RunStep[] = ['scanning', 'downloading', 'zipping'];

interface Panel {
  root: HTMLElement;
  title: HTMLElement;
  step: HTMLElement;
  count: HTMLElement;
  bars: HTMLElement[];
  fold: HTMLButtonElement;
  close: HTMLButtonElement;
  list: HTMLElement;
  next: HTMLElement;
  note: HTMLElement;
  said: HTMLElement;
  again: HTMLButtonElement;
}

let panel: Panel | null = null;
/** The run whose files are in the list. */
let listed: Run | null = null;
let shownMarks = '';
let touchedAt = 0;
let shownWaiting = '';
let words: PageWords | null = null;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, part: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = `${PANEL}-${part}`;
  el.append(...children);
  return el;
}

const current = (): Run | undefined => allRuns().find((run) => !isEnded(run) && run.step !== 'waiting') ?? allRuns().findLast(isEnded);

function build(): Panel {
  addStyle();
  const [title, step, count, list, next] = [make('div', 'title'), make('span', 'step'), make('span', 'count'), make('ul', 'list'), make('ul', 'next')];
  const bars = STEPS.map(() => make('i', 'bar'));
  const [fold, close, again] = [make('button', 'fold'), make('button', 'close'), make('button', 'again')];
  fold.type = close.type = again.type = 'button';
  const said = make('span', 'why');
  said.setAttribute('role', 'status');
  said.dir = 'auto';
  const note = make('div', 'note', said, again);
  const root = make('section', 'box', make('div', 'head', make('div', 'words', title, make('div', 'status', step, count)), fold, close), make('div', 'bars', ...bars), note, make('div', 'drop', list, next));
  root.classList.add(PANEL);
  root.classList.toggle('cqd-theme-dark', isPageDark());
  root.setAttribute('data-cqd-injected', 'true');
  step.setAttribute('role', 'status');
  // Small until the user asks for the list.
  setOpen(root, fold, false);
  again.addEventListener('click', () => {
    const run = current();
    if (run && isEnded(run)) scanAgain(run);
  });
  fold.addEventListener('click', () => setOpen(root, fold, root.dataset.open !== 'true'));
  close.addEventListener('click', () => {
    const run = current();
    if (run) (isEnded(run) ? dismissRun : cancelRun)(run);
  });
  for (const type of ['wheel', 'touchstart', 'pointerdown']) list.addEventListener(type, () => (touchedAt = Date.now()), { passive: true });
  return { root, title, step, count, bars, fold, close, list, next, note, said, again };
}

function setOpen(root: HTMLElement, fold: HTMLElement, open: boolean): void {
  root.dataset.open = String(open);
  fold.setAttribute('aria-expanded', String(open));
}

const write = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

function fillList({ list }: Panel, run: Run): void {
  listed = run;
  shownMarks = '';
  list.replaceChildren(
    ...run.files.map((file) => {
      const row = make('li', 'file', make('i', 'mark'), make('span', 'name'), make('span', 'folder'), make('span', 'said'));
      row.children[1]!.textContent = file.name || file.url;
      row.children[2]!.textContent = file.folder ?? '';
      return row;
    }),
  );
}

function linkName(name: Element, url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = name.textContent;
  name.replaceChildren(link);
}

function showMarks({ list }: Panel, run: Run): void {
  const { marks } = run;
  if (marks === shownMarks) return;
  const words: Record<FileMark, string> = { '.': uiText.waiting(), '>': uiText.downloading(), '+': uiText.downloaded(), '!': uiText.error(), L: uiText.error() };
  let active: HTMLElement | null = null;
  for (const [i, row] of [...list.children].entries()) {
    const mark = (marks[i] ?? '.') as FileMark;
    if (mark === '>') active ??= row as HTMLElement;
    if (mark === shownMarks[i]) continue;
    (row as HTMLElement).dataset.mark = mark;
    row.lastElementChild!.textContent = words[mark];
    // The user can still open what did not download.
    if (mark === '!' || mark === 'L') linkName(row.children[1]!, run.files[i]!.url);
  }
  shownMarks = marks;
  // Keep the file that is downloading in view, with the one before it.
  if (active && Date.now() - touchedAt > HANDS_OFF_MS) list.scrollTop = active.offsetTop - active.offsetHeight;
}

let missingShown: Run | null = null;

/** Once per run: open the list at the first file that is missing. */
function showMissing({ root, fold, list }: Panel, run: Run): void {
  if (missingShown === run) return;
  missingShown = run;
  setOpen(root, fold, true);
  const first = list.querySelector<HTMLElement>('[data-mark="!"], [data-mark="L"]');
  if (first) list.scrollTop = first.offsetTop;
}

function showBars({ root, bars }: Panel, run: Run): void {
  root.dataset.step = run.step;
  const at = run.step === 'saved' ? STEPS.length : STEPS.indexOf(run.step);
  bars.forEach((bar, i) => {
    const part = run.step === 'downloading' && i === 1 ? (run.done + run.failed) / Math.max(1, run.files.length) : Number(i < at);
    bar.style.setProperty('--part', part.toFixed(3));
    bar.classList.toggle('cqd-now', i === at && run.step !== 'downloading');
  });
}

/** The place of "Download all", when the panel is about the class of this page. */
function slot(): HTMLElement | null {
  const here = classOf(location.pathname)?.id;
  return current()?.where.id === here ? document.getElementById(SLOT) : null;
}

/** Into the column in place of the button, or into the corner. Google redraws the page often. */
function place(root: HTMLElement): void {
  const box = slot();
  const old = document.querySelector(`[${REPLACED}]`);
  if (old && old !== box) old.removeAttribute(REPLACED);
  box?.setAttribute(REPLACED, '');
  root.dataset.place = box ? 'column' : 'corner';
  root.style.maxWidth = box?.style.maxWidth ?? '';
  if (box) {
    if (box.previousElementSibling !== root) box.before(root);
  } else if (root.parentElement !== document.body) document.body.append(root);
}

/** One line for each job that waits, each with its own cross. */
function showWaiting({ next }: Panel, waiting: readonly Run[]): void {
  next.hidden = waiting.length === 0;
  const key = waiting.map((run) => run.id).join();
  if (key === shownWaiting && next.childElementCount === waiting.length) return;
  shownWaiting = key;
  next.replaceChildren(
    ...waiting.map((run) => {
      const name = make('span', 'job');
      name.textContent = `${uiText.waiting()} ${run.topic?.name ?? run.title}`;
      name.dir = 'auto';
      name.title = name.textContent;
      const drop = make('button', 'drop-job');
      drop.type = 'button';
      drop.title = uiText.cancel();
      drop.setAttribute('aria-label', `${uiText.cancel()} ${run.topic?.name ?? run.title}`);
      drop.addEventListener('click', () => cancelRun(run));
      return make('li', 'waiting', name, drop);
    }),
  );
}

/** A class that was not read in full says so, and offers a new read. */
function showNote({ root, note, said, again }: Panel, run: Run): void {
  note.hidden = !run.isPartial;
  // Said as soon as the read ends. A new read waits until this one is over.
  again.hidden = !isEnded(run);
  root.toggleAttribute('data-partial', isEnded(run) && !!run.isPartial);
  if (!run.isPartial) return;
  if (words) {
    write(said, words.notAllRead);
    write(again, words.scanAgain);
  } else {
    void pageWords().then((answer) => {
      words = answer;
      render();
    });
  }
}

export function render(): void {
  const run = current();
  if (!run || run.step === 'cancelled') {
    removePanel();
    return;
  }
  panel ??= build();
  place(panel.root);
  const { root, title, step, count, fold, close } = panel;
  const { label, count: number } = wordsOf(run);
  write(title, run.title || 'Google Classroom');
  title.title = title.textContent!;
  write(step, label);
  write(count, number);
  root.setAttribute('aria-label', `${uiText.downloading()} ${run.title}`);
  const waiting = allRuns().filter((other) => other.step === 'waiting');
  fold.hidden = run.files.length === 0 && waiting.length === 0;
  fold.setAttribute('aria-label', filesLabel(run.files.length));
  close.setAttribute('aria-label', isEnded(run) ? uiText.close() : uiText.cancel());
  close.title = isEnded(run) ? uiText.close() : uiText.cancel();
  if (listed !== run || panel.list.childElementCount !== run.files.length) fillList(panel, run);
  showMarks(panel, run);
  if (isEnded(run) && run.failed > 0) showMissing(panel, run);
  showBars(panel, run);
  showNote(panel, run);
  showWaiting(panel, waiting);
}

export function removePanel(): void {
  document.querySelector(`[${REPLACED}]`)?.removeAttribute(REPLACED);
  panel?.root.remove();
  panel = null;
  listed = null;
}

let stop: (() => void) | null = null;

/** Show the panel for every run, on every page. */
export function installRunPanel(): void {
  stop ??= onRunChange(render);
}
export function uninstallRunPanel(): void {
  stop?.();
  stop = null;
  removePanel();
}

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.append(style);
}

const icon = (path: string): string => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#000' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'><path d='${path}'/></svg>`)}")`;

/* Each pair of text and background is 4.5:1 or more, in light and in dark. */
const CSS_TEXT = `
.${PANEL} {
  --face: #ffffff; --ink: #1f1f1f; --soft: #51565a; --line: #dde1e6; --hover: #eef1f5;
  --blue: #0b57d0; --green: #146c2e; --red: #b3261e; --track: #dfe5ee;
  position: fixed;
  z-index: 10000; /* over the help button of Google */
  bottom: 0;
  inset-inline-end: 88px; /* the help button of Google stands in the corner */
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 340px;
  max-height: min(420px, 70vh);
  border: 1px solid var(--line);
  border-bottom: 0;
  border-radius: 16px 16px 0 0;
  color: var(--ink);
  background: var(--face);
  box-shadow: 0 -2px 16px rgba(31, 31, 31, 0.14);
  font: 400 13px/18px "Google Sans", Roboto, Arial, sans-serif;
  animation: cqd-panel-in 200ms cubic-bezier(0.2, 0, 0, 1);
}
.${PANEL}.cqd-theme-dark {
  --face: #1e1f20; --ink: #e3e3e3; --soft: #b4b8bb; --line: #444746; --hover: #333537;
  --blue: #a8c7fa; --green: #6dd58c; --red: #f2b8b5; --track: #3c4043;
  box-shadow: 0 -2px 16px rgba(0, 0, 0, 0.5);
}
@keyframes cqd-panel-in { from { transform: translateY(24px); opacity: 0; } }
.${PANEL}-head { display: flex; align-items: center; gap: 4px; padding: 10px 8px 8px 16px; }
[dir="rtl"] .${PANEL}-head { padding: 10px 16px 8px 8px; }
.${PANEL}-words { flex: 1; min-width: 0; }
.${PANEL}-title { overflow: hidden; font-weight: 500; font-size: 14px; line-height: 20px; text-overflow: ellipsis; white-space: nowrap; }
.${PANEL}-status { display: flex; gap: 8px; color: var(--soft); font-variant-numeric: tabular-nums; }
.${PANEL}[data-step="saved"] .${PANEL}-step { color: var(--green); }
.${PANEL}[data-step="failed"] .${PANEL}-step { color: var(--red); }
.${PANEL} button {
  position: relative;
  flex: none;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: var(--soft);
  background: none;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.${PANEL} button[hidden], .${PANEL}-next[hidden], .${PANEL}-note[hidden] { display: none; }
.${PANEL} button::before { content: ''; position: absolute; inset: 10px; background: currentColor; }
.${PANEL}-fold::before { mask: ${icon('M6 9l6 6 6-6')} center / contain no-repeat; transition: transform 160ms ease-out; }
.${PANEL}[data-place="corner"][data-open="false"] .${PANEL}-fold::before, .${PANEL}[data-place="column"][data-open="true"] .${PANEL}-fold::before { transform: rotate(180deg); }
.${PANEL}-close::before { mask: ${icon('M6 6l12 12M18 6L6 18')} center / contain no-repeat; }
.${PANEL} button:active { background: var(--hover); }
.${PANEL} button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
@media (hover: hover) { .${PANEL} button:hover { background: var(--hover); } }

/* One part for each step: scanning, downloading, zipping. */
.${PANEL}-bars { display: flex; flex: none; gap: 4px; padding: 0 16px 12px; }
.${PANEL}-bar { position: relative; flex: 1; height: 4px; border-radius: 2px; background: var(--track); overflow: hidden; }
.${PANEL}-bar:nth-child(2) { flex: 3; }
.${PANEL}-bar::before { content: ''; position: absolute; inset: 0; border-radius: 2px; background: var(--blue); transform: scaleX(var(--part, 0)); transform-origin: left; transition: transform 240ms ease-out; }
[dir="rtl"] .${PANEL}-bar::before { transform-origin: right; }
.${PANEL}-bar.cqd-now::before { transform: none; width: 40%; animation: cqd-panel-run 1.1s linear infinite; }
@keyframes cqd-panel-run { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
.${PANEL}[data-step="saved"] .${PANEL}-bar::before { background: var(--green); }

.${PANEL}-drop { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.${PANEL}[data-open="false"] .${PANEL}-drop { display: none; }
.${PANEL}-list { position: relative; flex: 1; min-height: 0; margin: 0; padding: 0 0 8px; overflow-y: auto; overscroll-behavior: contain; list-style: none; border-top: 1px solid var(--line); }
.${PANEL}-list:empty { display: none; }
.${PANEL}-file { display: grid; grid-template-columns: 20px 1fr; column-gap: 12px; align-items: center; box-sizing: border-box; height: 48px; padding: 0 16px; content-visibility: auto; contain-intrinsic-height: 48px; }
.${PANEL}-name { overflow: hidden; align-self: end; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: plaintext; }
.${PANEL}-folder { grid-column: 2; overflow: hidden; align-self: start; color: var(--soft); font-size: 12px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: plaintext; }
.${PANEL}-folder:empty { display: none; }
.${PANEL}-name:has(+ :empty) { grid-row: 1 / 3; align-self: center; }
.${PANEL}-mark { grid-row: 1 / 3; box-sizing: border-box; width: 18px; height: 18px; border: 2px solid var(--track); border-radius: 50%; }
/* The names stand on the side of the page, also a Latin name on a right-to-left one, and the reverse. */
.${PANEL}-name, .${PANEL}-folder { text-align: left; }
[dir="rtl"] .${PANEL}-name, [dir="rtl"] .${PANEL}-folder { text-align: right; }
.${PANEL}-said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.${PANEL}-file[data-mark="."] .${PANEL}-name { color: var(--soft); }
.${PANEL}-file[data-mark=">"] .${PANEL}-mark { border-top-color: var(--blue); animation: cqd-panel-turn 0.7s linear infinite; }
@keyframes cqd-panel-turn { to { transform: rotate(360deg); } }
.${PANEL}-file[data-mark="+"] .${PANEL}-mark { border: 0; background: var(--green); mask: ${icon('M5 12.5l4.5 4.5L19 7.5')} center / contain no-repeat; }
.${PANEL}-file[data-mark="!"] .${PANEL}-mark { border: 0; background: var(--red); mask: ${icon('M12 5v8M12 18v.5')} center / contain no-repeat; }
.${PANEL}-file[data-mark="L"] .${PANEL}-mark { border: 0; border-radius: 0; background: var(--soft); mask: ${icon('M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3')} center / contain no-repeat; }
.${PANEL}-file[data-mark="!"] .${PANEL}-name { color: var(--red); }
.${PANEL}-name a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.${PANEL}-next { flex: none; max-height: 40%; margin: 0; padding: 0; overflow-y: auto; list-style: none; border-top: 1px solid var(--line); color: var(--soft); }
.${PANEL}-waiting { display: flex; align-items: center; gap: 8px; padding: 0 8px; padding-inline-start: 16px; }
.${PANEL}-job { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: start; }
.${PANEL} .${PANEL}-drop-job::before { mask: ${icon('M6 6l12 12M18 6L6 18')} center / contain no-repeat; }
.${PANEL}-note { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 0 16px 12px; }
.${PANEL}-why { flex: 1 1 150px; min-width: 0; color: var(--red); }
.${PANEL} .${PANEL}-again { width: auto; height: 32px; padding: 0 12px; border: 1px solid var(--line); border-radius: 16px; color: var(--blue); font: inherit; font-weight: 500; }
.${PANEL} .${PANEL}-again::before { content: none; }
.${PANEL}[data-partial] .${PANEL}-step { color: var(--ink); }
.${PANEL}[data-partial] .${PANEL}-bar::before { background: var(--red); }

/* In the place of "Download all": as wide as the column, and the list opens over the page. */
.${PANEL}[data-place="column"] { position: relative; inset: auto; z-index: 5; width: 100%; max-height: none; margin: 16px 0; border: 1px solid var(--line); border-radius: 12px; box-shadow: none; animation: none; }
.${PANEL}[data-place="column"] .${PANEL}-drop { position: absolute; top: calc(100% + 4px); inset-inline-start: 0; z-index: 1; box-sizing: border-box; width: max(100%, 300px); max-width: calc(100vw - 32px); max-height: min(360px, 60vh); overflow: hidden; border: 1px solid var(--line); border-radius: 12px; background: var(--face); box-shadow: 0 10px 34px rgba(0, 0, 0, 0.28); }
.${PANEL}[data-place="column"][data-open="false"] .${PANEL}-drop { display: none; }
.${PANEL}[data-place="column"] .${PANEL}-list, .${PANEL}[data-place="column"] .${PANEL}-next:first-child { border-top: 0; }
/* The list is open: it lies over the buttons on the posts too. */
.${PANEL}[data-place="column"][data-open="true"] { z-index: 10000; }
#${SLOT}[${REPLACED}] { display: none; }
/* A narrow column: the title has its own line, and the buttons stand beside the step and the count. */
@media (min-width: 601px) {
  .${PANEL}[data-place="column"] .${PANEL}-head, [dir="rtl"] .${PANEL}[data-place="column"] .${PANEL}-head { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 0; padding: 8px 4px 4px; padding-inline-start: 12px; }
  .${PANEL}[data-place="column"] .${PANEL}-words, .${PANEL}[data-place="column"] .${PANEL}-status { display: contents; }
  .${PANEL}[data-place="column"] .${PANEL}-title { grid-column: 1 / -1; padding-inline-end: 8px; }
  .${PANEL}[data-place="column"] .${PANEL}-step { grid-column: 1; grid-row: 2; align-self: end; }
  .${PANEL}[data-place="column"] .${PANEL}-count { grid-column: 1; grid-row: 3; align-self: start; color: var(--soft); }
  .${PANEL}[data-place="column"] button:not(.${PANEL}-again, .${PANEL}-drop-job) { grid-row: 2 / 4; width: 36px; height: 36px; }
  .${PANEL}[data-place="column"] .${PANEL}-fold { grid-column: 2; }
  .${PANEL}[data-place="column"] .${PANEL}-close { grid-column: 3; }
  .${PANEL}[data-place="column"] .${PANEL}-head button::before { inset: 8px; }
  .${PANEL}[data-place="column"] .${PANEL}-bars { padding: 0 12px 10px; }
  .${PANEL}[data-place="column"] .${PANEL}-note { padding: 0 12px 10px; }
}

@media ${PHONE} {
  .${PANEL}[data-place="column"] { margin: 8px 0 12px; }
  .${PANEL}[data-place="column"] .${PANEL}-drop { width: 100%; max-width: none; }
  .${PANEL} .${PANEL}-again { height: 44px; border-radius: 22px; }
  .${PANEL}[data-place="corner"] { inset-inline: 0; width: auto; max-height: 60vh; max-height: 60dvh; border-inline: 0; padding-bottom: env(safe-area-inset-bottom); }
  .${PANEL} button:not(.${PANEL}-again) { width: 48px; height: 48px; }
  .${PANEL} button::before { inset: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .${PANEL}, .${PANEL} *, .${PANEL} *::before { transition: none !important; }
  .${PANEL} { animation: none; }
  .${PANEL}-bar.cqd-now::before { width: 100%; animation: none; opacity: 0.5; }
  .${PANEL}-mark { animation-duration: 3s !important; }
}
html.cqd-reduce-motion :is(.${PANEL}, .${PANEL}-bar::before) { animation: none; transition: none; }
@media (forced-colors: active) {
  .${PANEL}-bar { border: 1px solid CanvasText; }
  .${PANEL} :is(button, .${PANEL}-bar, .${PANEL}-mark)::before, .${PANEL}-mark { forced-color-adjust: none; }
}
`;
