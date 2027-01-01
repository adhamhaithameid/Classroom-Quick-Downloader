// filepath: extension/src/v2/render/page/run-panel.ts
/**
 * RUN PANEL: what "Download all" and "Download topic" are doing now. It says the
 * step (scanning, downloading, zipping), and lists every file of the queue with
 * its state, then the topics that wait. It stays when the user goes to another
 * page of Classroom, where the button is gone.
 */
import type { FileMark } from '../../../contracts/zip';
import { isPageDark } from '../../../ui/theme';
import { filesLabel, uiText } from '../ui-text';
import { allRuns, cancelRun, dismissRun, isEnded, onRunChange, wordsOf, type Run, type RunStep } from './class-run';

const PANEL = 'cqd-run-panel';
const STYLE_ID = 'cqd-run-panel-style';
const PHONE = '(max-width: 600px)';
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
}

let panel: Panel | null = null;
/** The run whose files are in the list. */
let listed: Run | null = null;
let shownMarks = '';
let touchedAt = 0;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, part: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = `${PANEL}-${part}`;
  el.append(...children);
  return el;
}

const current = (): Run | undefined => allRuns().find((run) => !isEnded(run) && run.step !== 'waiting') ?? allRuns().findLast(isEnded);

function build(): Panel {
  addStyle();
  const [title, step, count, list, next] = [make('div', 'title'), make('span', 'step'), make('span', 'count'), make('ul', 'list'), make('div', 'next')];
  const bars = STEPS.map(() => make('i', 'bar'));
  const [fold, close] = [make('button', 'fold'), make('button', 'close')];
  fold.type = close.type = 'button';
  const root = make('section', 'box', make('div', 'head', make('div', 'words', title, make('div', 'status', step, count)), fold, close), make('div', 'bars', ...bars), list, next);
  root.classList.add(PANEL);
  root.classList.toggle('cqd-theme-dark', isPageDark());
  root.setAttribute('data-cqd-injected', 'true');
  step.setAttribute('role', 'status');
  // A phone has no room for the list until the user asks for it.
  setOpen(root, fold, !matchMedia(PHONE).matches);
  fold.addEventListener('click', () => setOpen(root, fold, root.dataset.open !== 'true'));
  close.addEventListener('click', () => {
    const run = current();
    if (run) (isEnded(run) ? dismissRun : cancelRun)(run);
  });
  for (const type of ['wheel', 'touchstart', 'pointerdown']) list.addEventListener(type, () => (touchedAt = Date.now()), { passive: true });
  document.body.append(root);
  return { root, title, step, count, bars, fold, close, list, next };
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

export function render(): void {
  const run = current();
  if (!run || run.step === 'cancelled') {
    removePanel();
    return;
  }
  if (panel && !panel.root.isConnected) document.body.append(panel.root);
  panel ??= build();
  const { root, title, step, count, fold, close, next } = panel;
  const words = wordsOf(run);
  write(title, run.title || 'Google Classroom');
  write(step, words.label);
  write(count, words.count);
  root.setAttribute('aria-label', `${uiText.downloading()} ${run.title}`);
  fold.hidden = run.files.length === 0;
  fold.setAttribute('aria-label', filesLabel(run.files.length));
  close.setAttribute('aria-label', isEnded(run) ? uiText.close() : uiText.cancel());
  close.title = isEnded(run) ? uiText.close() : uiText.cancel();
  if (listed !== run || panel.list.childElementCount !== run.files.length) fillList(panel, run);
  showMarks(panel, run);
  if (isEnded(run) && run.failed > 0) showMissing(panel, run);
  showBars(panel, run);
  const waiting = allRuns().filter((other) => other.step === 'waiting');
  next.hidden = waiting.length === 0;
  write(next, waiting.length > 0 ? `${uiText.waiting()} ${waiting.map((other) => other.topic?.name ?? other.title).join(', ')}` : '');
}

export function removePanel(): void {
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
.${PANEL} button[hidden], .${PANEL}-next[hidden] { display: none; }
.${PANEL} button::before { content: ''; position: absolute; inset: 10px; background: currentColor; }
.${PANEL}-fold::before { mask: ${icon('M6 9l6 6 6-6')} center / contain no-repeat; transition: transform 160ms ease-out; }
.${PANEL}[data-open="false"] .${PANEL}-fold::before { transform: rotate(180deg); }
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

.${PANEL}-list { position: relative; flex: 1; min-height: 0; margin: 0; padding: 0 0 8px; overflow-y: auto; overscroll-behavior: contain; list-style: none; border-top: 1px solid var(--line); }
.${PANEL}-list:empty, .${PANEL}[data-open="false"] .${PANEL}-list { display: none; }
.${PANEL}-file { display: grid; grid-template-columns: 20px 1fr; column-gap: 12px; align-items: center; box-sizing: border-box; height: 48px; padding: 0 16px; content-visibility: auto; contain-intrinsic-height: 48px; }
.${PANEL}-name { overflow: hidden; align-self: end; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: plaintext; text-align: start; }
.${PANEL}-folder { grid-column: 2; overflow: hidden; align-self: start; color: var(--soft); font-size: 12px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.${PANEL}-folder:empty { display: none; }
.${PANEL}-name:has(+ :empty) { grid-row: 1 / 3; align-self: center; }
.${PANEL}-mark { grid-row: 1 / 3; box-sizing: border-box; width: 18px; height: 18px; border: 2px solid var(--track); border-radius: 50%; }
.${PANEL}-said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.${PANEL}-file[data-mark="."] .${PANEL}-name { color: var(--soft); }
.${PANEL}-file[data-mark=">"] .${PANEL}-mark { border-top-color: var(--blue); animation: cqd-panel-turn 0.7s linear infinite; }
@keyframes cqd-panel-turn { to { transform: rotate(360deg); } }
.${PANEL}-file[data-mark="+"] .${PANEL}-mark { border: 0; background: var(--green); mask: ${icon('M5 12.5l4.5 4.5L19 7.5')} center / contain no-repeat; }
.${PANEL}-file[data-mark="!"] .${PANEL}-mark { border: 0; background: var(--red); mask: ${icon('M12 5v8M12 18v.5')} center / contain no-repeat; }
.${PANEL}-file[data-mark="L"] .${PANEL}-mark { border: 0; border-radius: 0; background: var(--soft); mask: ${icon('M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3')} center / contain no-repeat; }
.${PANEL}-file[data-mark="!"] .${PANEL}-name { color: var(--red); }
.${PANEL}-name a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.${PANEL}-next { flex: none; padding: 10px 16px; border-top: 1px solid var(--line); color: var(--soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media ${PHONE} {
  .${PANEL} { inset-inline: 0; width: auto; max-height: 60vh; max-height: 60dvh; border-inline: 0; padding-bottom: env(safe-area-inset-bottom); }
  .${PANEL} button { width: 48px; height: 48px; }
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
