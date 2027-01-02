// filepath: extension/src/v2/render/page/file-picker.ts
/**
 * FILE PICKER: choose files before "Download all". The chevron beside the button
 * opens it, and so does holding the button, which is the way on a phone. The
 * class is read while the list is open. class-run.ts downloads what is ticked.
 */
import type { KnownFile } from '../../../engines/known-files';
import { reportProblem } from '../../../problems/report-problem';
import { getDownloadButtonState } from '../../../ui/download-button/button';
import { IMAGES, kindOf, OTHER } from '../../../ui/file-types';
import { isPageDark } from '../../../ui/theme';
import { fill, pageWords, type PageWords } from '../../../ui/page-words';
import { ensureCopyrightReminderAcknowledged } from '../copyright-reminder';
import { filesLabel, uiText, pageButtonLabel } from '../ui-text';
import type { ReadPost } from './class-reader';
import { addRun, readTarget, type Target } from './class-run';
import { bump } from '../../../privacy/daily-bump';

const PICKER = 'cqd-picker';
const STYLE_ID = `${PICKER}-style`;
const HOLD_MS = 450;
const WIDTH = 420;
const GAP = 8;

const DOC_KINDS: Readonly<Record<string, string>> = { document: 'docx', spreadsheets: 'xlsx', presentation: 'pptx' };

/** A Google file has no extension in its name, but its address says what it is. */
export function kindOfFile({ name, url }: KnownFile): string {
  const doc = /docs\.google\.com\/(\w+)\//.exec(url)?.[1];
  return kindOf((doc && DOC_KINDS[doc]) ?? /\.([^.\s]+)$/.exec(name)?.[1]).name;
}

interface Item {
  file: KnownFile;
  group: string;
  kind: string;
}

/** Each file once, in the order of the class. */
export function itemsOf(posts: readonly ReadPost[]): Item[] {
  const items = new Map<string, Item>();
  for (const post of posts) for (const file of post.files) if (!items.has(file.id)) items.set(file.id, { file, group: post.topic || post.title, kind: kindOfFile(file) });
  return [...items.values()];
}

/** The posts, with only the chosen files. */
export const chosenPosts = (posts: readonly ReadPost[], chosen: ReadonlySet<string>): ReadPost[] =>
  posts.flatMap((post) => {
    const files = post.files.filter(({ id }) => chosen.has(id));
    return files.length > 0 ? [{ ...post, files }] : [];
  });

function make<K extends keyof HTMLElementTagNameMap>(tag: K, part: string, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = `${PICKER}-${part}`;
  if (text) el.textContent = text;
  if (el instanceof HTMLButtonElement) el.type = 'button';
  return el;
}

let close: (() => void) | null = null;
export const closePicker = (): void => close?.();

class Picker {
  private posts: ReadPost[] = [];
  private items: Item[] = [];
  /** What the user took out. So a file that comes later is in. */
  private readonly out = new Set<string>();
  /** Null: all kinds. */
  private kind: string | null = null;
  private isComplete = false;
  /** Nothing proves that the list holds every file of the class. */
  private isPartial = false;
  private stop = new AbortController();
  private readonly bars = make('div', 'bars');
  private readonly note = make('div', 'note');
  private readonly why = make('span', 'why');
  private readonly again = make('button', 'again');
  /** For screen readers: the start and the end of a scan, not each file. */
  private readonly said = make('span', 'said');
  private readonly root = make('section', 'box');
  private readonly chips = make('div', 'chips');
  private readonly list = make('div', 'list');
  private readonly count = make('span', 'count');
  private readonly go = make('button', 'go');
  private readonly back: Element | null = document.activeElement;

  constructor(
    private readonly anchor: HTMLElement,
    private readonly target: Target,
    private readonly words: PageWords,
  ) {
    const shut = make('button', 'close');
    shut.setAttribute('aria-label', uiText.close());
    shut.addEventListener('click', () => this.close());
    const head = make('div', 'head');
    head.append(make('h2', 'title', words.chooseFiles), shut);
    const foot = make('div', 'foot');
    foot.append(this.count, this.go);
    this.said.setAttribute('role', 'status');
    this.bars.setAttribute('aria-hidden', 'true');
    this.bars.append(make('i', 'bar'), make('i', 'bar'), make('i', 'bar'));
    this.again.textContent = words.scanAgain;
    this.again.addEventListener('click', () => {
      shut.focus({ preventScroll: true });
      void this.read(true);
    });
    this.why.dir = 'auto';
    this.note.append(this.why, this.again);
    this.go.addEventListener('click', (event) => void this.download(event));
    this.root.classList.add(PICKER);
    this.root.classList.toggle('cqd-theme-dark', isPageDark());
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', words.chooseFiles);
    this.root.setAttribute('data-cqd-injected', 'true');
    this.root.append(head, this.bars, this.chips, this.list, this.note, foot, this.said);
    addStyle();
    document.body.append(this.root);
    this.place();
    shut.focus({ preventScroll: true });
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', this.onOutside, true);
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.place);
    void this.read();
  }

  close(): void {
    this.stop.abort();
    this.root.remove();
    this.anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', this.onOutside, true);
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.place);
    if (this.back instanceof HTMLElement && this.back.isConnected) this.back.focus({ preventScroll: true });
    close = null;
  }

  private readonly onOutside = (event: Event): void => {
    const at = event.target as Node;
    if (!this.root.contains(at) && !this.anchor.contains(at)) this.close();
  };

  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    this.close();
  };

  /** Under the button. CSS puts it at the bottom of a phone. */
  private readonly place = (): void => {
    const box = this.anchor.getBoundingClientRect();
    const isRtl = getComputedStyle(document.documentElement).direction === 'rtl' || document.documentElement.dir === 'rtl';
    const left = Math.max(GAP, Math.min(isRtl ? box.right - WIDTH : box.left, window.innerWidth - WIDTH - GAP));
    const below = window.innerHeight - box.bottom - GAP * 2;
    const isAbove = below < 320 && box.top > below;
    const { style } = this.root;
    style.left = `${left}px`;
    style.top = isAbove ? 'auto' : `${box.bottom + GAP}px`;
    style.bottom = isAbove ? `${window.innerHeight - box.top + GAP}px` : 'auto';
    style.maxHeight = `${Math.min(560, isAbove ? box.top - GAP * 2 : below)}px`;
    style.transformOrigin = `${box.left + box.width / 2 - left}px ${isAbove ? '100%' : '0'}`;
  };

  private async read(again = false): Promise<void> {
    this.stop.abort();
    const { signal } = (this.stop = new AbortController());
    this.isComplete = this.isPartial = false;
    this.said.textContent = uiText.scanning();
    this.show();
    try {
      const read = this.target.posts ? { posts: this.target.posts, isWhole: true } : await readTarget({ ...this.target, again }, signal, (found) => this.take(found));
      this.isComplete = true;
      this.isPartial = !read.isWhole;
      this.take(read.posts);
    } catch (error) {
      if (signal.aborted) return;
      reportProblem('page.choose-files', error);
      this.isComplete = this.isPartial = true;
      this.show();
    }
    if (!signal.aborted) this.said.textContent = [this.isPartial ? this.words.notAllRead : '', filesLabel(this.items.length)].join(' ').trim();
  }

  private take(posts: readonly ReadPost[]): void {
    if (this.stop.signal.aborted) return;
    this.posts = [...posts];
    this.items = itemsOf(posts);
    this.show();
  }

  private get shown(): Item[] {
    return this.items.filter(({ kind }) => this.kind === null || kind === this.kind);
  }

  private get chosen(): Item[] {
    return this.shown.filter(({ file }) => !this.out.has(file.id));
  }

  private async download(event: MouseEvent): Promise<void> {
    if (!event.isTrusted) return;
    const posts = chosenPosts(this.posts, new Set(this.chosen.map(({ file }) => file.id)));
    this.close();
    if (await ensureCopyrightReminderAcknowledged(this.anchor)) {
      bump('used.choose');
      addRun({ ...this.target, posts });
    }
  }

  private show(): void {
    this.showChips();
    this.showList();
    this.showFoot();
  }

  private showFoot(): void {
    const [chosen, shown] = [this.chosen.length, this.shown.length];
    this.count.textContent = this.isComplete ? fill(this.words.filesOf, { count: chosen, total: shown }) : `${uiText.scanning()} ${filesLabel(shown)}`;
    this.go.textContent = [uiText.download(), chosen || ''].join(' ').trim();
    this.go.disabled = !this.isComplete || chosen === 0;
    this.root.toggleAttribute('data-reading', !this.isComplete);
    this.bars.hidden = this.isComplete;
    this.note.hidden = !this.isComplete || !!this.target.posts;
    this.why.textContent = this.isPartial ? this.words.notAllRead : '';
  }

  private showChips(): void {
    const counts = new Map<string, number>();
    for (const { kind } of this.items) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const names: Record<string, string> = { [IMAGES.name]: this.words.images, [OTHER.name]: this.words.other };
    const chip = (kind: string | null, text: string): HTMLButtonElement => {
      const el = make('button', 'chip', text);
      el.setAttribute('aria-pressed', String(this.kind === kind));
      el.addEventListener('click', () => {
        this.kind = this.kind === kind ? null : kind;
        this.show();
      });
      return el;
    };
    const focused = [...this.chips.children].indexOf(document.activeElement!);
    // One kind: there is nothing to choose.
    this.chips.hidden = counts.size < 2;
    this.chips.replaceChildren(
      chip(null, filesLabel(this.items.length)),
      ...[...counts].sort((a, b) => b[1] - a[1]).map(([kind, count]) => chip(kind, `${names[kind] ?? kind} ${count}`)),
    );
    (this.chips.children[focused] as HTMLElement | undefined)?.focus({ preventScroll: true });
  }

  private showList(): void {
    const groups = new Map<string, Item[]>();
    for (const item of this.shown) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
    const scroll = this.list.scrollTop;
    // Grey rows until the first file comes.
    const waiting = !this.isComplete && this.items.length === 0 ? [1, 2, 3].map(() => make('div', 'ghost')) : [];
    this.list.replaceChildren(...waiting, ...[...groups].flatMap(([name, items]) => this.group(name, items)));
    this.list.scrollTop = scroll;
  }

  private group(name: string, items: Item[]): HTMLElement[] {
    const all = this.line('group', name);
    const boxes = items.map(({ file }) => {
      const line = this.line('file', file.name);
      line.box.checked = !this.out.has(file.id);
      line.box.addEventListener('change', () => {
        if (line.box.checked) this.out.delete(file.id);
        else this.out.add(file.id);
        update();
      });
      return line;
    });
    const number = make('span', 'number');
    all.row.append(number);
    const update = (): void => {
      const count = boxes.filter(({ box }) => box.checked).length;
      all.box.checked = count === items.length;
      all.box.indeterminate = count > 0 && count < items.length;
      number.textContent = `${count} / ${items.length}`;
      this.showFoot();
    };
    all.box.addEventListener('change', () => {
      for (const [i, { box }] of boxes.entries()) {
        box.checked = all.box.checked;
        if (all.box.checked) this.out.delete(items[i]!.file.id);
        else this.out.add(items[i]!.file.id);
      }
      update();
    });
    update();
    return [all.row, ...boxes.map(({ row }) => row)];
  }

  private line(part: 'group' | 'file', text: string): { row: HTMLElement; box: HTMLInputElement } {
    const row = make('label', part);
    const box = make('input', 'check');
    box.type = 'checkbox';
    const name = make('span', 'name', text);
    name.dir = 'auto';
    name.title = text;
    row.append(box, name);
    return { row, box };
  }
}

/** Open it, or close it when it is open for this button. */
async function toggle(anchor: HTMLElement, target: () => Target | null): Promise<void> {
  const isOpen = anchor.getAttribute('aria-expanded') === 'true';
  closePicker();
  const wanted = isOpen ? null : target();
  if (!wanted) return;
  const words = await pageWords();
  closePicker();
  const picker = new Picker(anchor, wanted, words);
  close = () => picker.close();
}

/** Hold the button to choose files. A short press stays a download. */
export function holdToChoose(button: HTMLButtonElement, target: () => Target | null): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isHeld = false;
  const end = (): void => clearTimeout(timer);
  button.addEventListener('pointerdown', (event) => {
    isHeld = false;
    end();
    if (!event.isTrusted || event.button !== 0 || getDownloadButtonState(button) !== 'idle') return;
    timer = setTimeout(() => {
      isHeld = true;
      void toggle(button, target);
    }, HOLD_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, end);
  // The long press ends with a click, and on a phone with a menu.
  button.addEventListener('click', (event) => {
    if (!isHeld) return;
    isHeld = false;
    event.stopImmediatePropagation();
    event.preventDefault();
  });
  button.addEventListener('contextmenu', (event) => {
    if (isHeld) event.preventDefault();
  });
}

/** The button with a chevron at its end, in one box. */
export function withChevron(button: HTMLButtonElement, target: () => Target | null): HTMLElement {
  addStyle();
  const split = make('div', 'split');
  const more = make('button', 'more');
  split.setAttribute('data-cqd-injected', 'true');
  more.setAttribute('aria-haspopup', 'dialog');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', pageButtonLabel());
  void pageWords().then(({ chooseFiles }) => {
    more.setAttribute('aria-label', chooseFiles);
    more.title = chooseFiles;
  });
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    if (event.isTrusted) void toggle(more, target);
  });
  split.append(button, more);
  return split;
}

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.append(style);
}

const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`;
const CROSS = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 6l12 12M18 6L6 18'/%3E%3C/svg%3E")`;

/* Each pair of text and background is 4.5:1 or more, in light and in dark. */
const CSS_TEXT = `
.${PICKER}-split { display: inline-flex; align-items: stretch; }
.${PICKER}-more { display: none; position: relative; flex: none; width: 36px; padding: 0; border: 0; border-start-end-radius: 20px; border-end-end-radius: 20px; background: var(--cqd-more, #005DD7); color: #ffffff; cursor: pointer; }
.${PICKER}-more::before { content: ''; position: absolute; inset-block: 9px; inset-inline-start: 0; width: 1px; background: rgba(255, 255, 255, 0.4); }
.${PICKER}-more::after { content: ''; position: absolute; inset: 0; margin: auto; width: 18px; height: 18px; background: currentColor; mask: ${CHEVRON} center / contain no-repeat; transition: transform 160ms ease-out; }
.${PICKER}-more[aria-expanded="true"]::after { transform: rotate(180deg); }
.${PICKER}-more:hover { filter: brightness(1.12); }
.${PICKER}-more:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
.${PICKER}-split:has(> [data-state="idle"]) > .${PICKER}-more { display: block; }
.${PICKER}-split > .cqd-btn { margin: 0 !important; }
.${PICKER}-split > .cqd-btn[data-state="idle"] { border-start-end-radius: 0 !important; border-end-end-radius: 0 !important; padding-inline-end: 12px; }
/* The same pair as the dark "Download all" (sheet.ts). */
.cqd-theme-dark + .${PICKER}-more { --cqd-more: #5C9DFF; color: #06101F; }
.cqd-theme-dark + .${PICKER}-more::before { background: rgba(6, 16, 31, 0.4); }

.${PICKER} {
  --back: #ffffff; --ink: #1f1f1f; --soft: #5f6368; --line: #dadce0; --over: #f1f3f4; --tone: #d3e3fd; --tone-ink: #0842a0; --act: #0b57d0; --bad: #b3261e;
  position: fixed; z-index: 2147482000; box-sizing: border-box; display: flex; flex-direction: column;
  width: ${WIDTH}px; max-width: calc(100vw - ${GAP * 2}px); overflow: hidden;
  border: 1px solid var(--line); border-radius: 14px; background: var(--back); color: var(--ink);
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.28);
  font: 400 14px/20px "Google Sans", Roboto, Arial, sans-serif; letter-spacing: 0;
  animation: cqd-picker-in 160ms ease-out;
}
.${PICKER}.cqd-theme-dark { --back: #232527; --ink: #e3e3e3; --soft: #c4c7c5; --line: #3c4043; --over: #303336; --tone: #0f3a73; --tone-ink: #d3e3fd; --act: #5C9DFF; --bad: #f2b8b5; color-scheme: dark; }
@keyframes cqd-picker-in { from { opacity: 0; transform: scale(0.97); } }
.${PICKER} button { font: inherit; color: inherit; cursor: pointer; }
.${PICKER} :is(button, input):focus-visible { outline: 2px solid var(--act); outline-offset: 2px; }
.${PICKER}-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 8px 4px 16px; }
[dir="rtl"] .${PICKER}-head { padding: 10px 16px 4px 8px; }
.${PICKER}-title { margin: 0; font: 600 15px/20px "Google Sans", Roboto, Arial, sans-serif; }
.${PICKER}-close { width: 40px; height: 40px; border: 0; border-radius: 50%; background: none; }
.${PICKER}-close::before { content: ''; display: block; width: 20px; height: 20px; margin: auto; background: var(--soft); mask: ${CROSS} center / contain no-repeat; }
.${PICKER}-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 16px 10px; }
.${PICKER}-chips[hidden] { display: none; }
.${PICKER} .${PICKER}-chip { height: 30px; padding: 0 11px; border: 1px solid var(--line); border-radius: 8px; background: none; font-size: 13px; font-variant-numeric: tabular-nums; }
.${PICKER} .${PICKER}-chip[aria-pressed="true"] { border-color: transparent; background: var(--tone); color: var(--tone-ink); font-weight: 600; }
.${PICKER}-list { flex: 1; min-height: 60px; overflow-y: auto; overscroll-behavior: contain; padding: 4px 0; border-block: 1px solid var(--line); }
.${PICKER}-group, .${PICKER}-file { display: flex; align-items: center; gap: 11px; min-height: 36px; padding: 3px 16px; cursor: pointer; content-visibility: auto; contain-intrinsic-height: 36px; }
.${PICKER}-group { font-weight: 600; }
.${PICKER}-file { padding-inline-start: 44px; }
:is(.${PICKER}-group, .${PICKER}-file, .${PICKER}-close, .${PICKER}-chip):hover { background: var(--over); }
.${PICKER}-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: plaintext; text-align: left; }
[dir="rtl"] .${PICKER}-name { text-align: right; }
.${PICKER}-number { color: var(--soft); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
.${PICKER}-check { flex: none; width: 17px; height: 17px; margin: 0; accent-color: var(--act); cursor: pointer; }
.${PICKER}-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px 10px 16px; }
[dir="rtl"] .${PICKER}-foot { padding: 10px 16px 10px 12px; }
.${PICKER}-count { color: var(--soft); font-variant-numeric: tabular-nums; }
.${PICKER}-bars { display: flex; flex: none; gap: 4px; padding: 0 16px 10px; }
.${PICKER}-bars[hidden], .${PICKER}-note[hidden] { display: none; }
.${PICKER}-bar { position: relative; flex: 1; height: 4px; overflow: hidden; border-radius: 2px; background: var(--line); }
.${PICKER}-bar:nth-child(2) { flex: 3; }
.${PICKER}-bar:first-child::before { content: ''; position: absolute; inset: 0; width: 40%; border-radius: 2px; background: var(--act); animation: cqd-picker-run 1.1s linear infinite; }
@keyframes cqd-picker-run { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
.${PICKER}-ghost { display: flex; align-items: center; gap: 11px; height: 36px; padding: 0 16px; }
.${PICKER}-ghost::before, .${PICKER}-ghost::after { content: ''; height: 16px; border-radius: 4px; background: var(--over); }
.${PICKER}-ghost::before { width: 17px; }
.${PICKER}-ghost::after { width: 62%; }
.${PICKER}-ghost:nth-child(2)::after { width: 48%; }
.${PICKER}-ghost:nth-child(3)::after { width: 55%; }
.${PICKER}-note { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px 12px; padding: 8px 12px 0 16px; }
[dir="rtl"] .${PICKER}-note { padding: 8px 16px 0 12px; }
.${PICKER}-why { flex: 1 1 180px; min-width: 0; color: var(--bad); }
.${PICKER}-why:empty { display: none; }
.${PICKER} .${PICKER}-again { height: 32px; padding: 0 12px; border: 1px solid var(--line); border-radius: 16px; background: none; font-size: 13px; }
.${PICKER}-said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.${PICKER} .${PICKER}-go { flex: none; height: 36px; padding: 0 18px; border: 0; border-radius: 18px; background: var(--act); color: #ffffff; font-weight: 600; font-variant-numeric: tabular-nums; }
.${PICKER}.cqd-theme-dark .${PICKER}-go:enabled { color: #06101F; }
.${PICKER} .${PICKER}-go:disabled { background: var(--over); color: var(--soft); cursor: default; }

/* A phone: a sheet at the bottom, with room for a finger. */
@media (max-width: 600px) {
  .${PICKER} { left: 0 !important; right: 0; top: auto !important; bottom: 0 !important; width: 100%; max-width: none; max-height: 78vh !important; border-width: 1px 0 0; border-radius: 18px 18px 0 0; animation-name: cqd-picker-up; }
  @keyframes cqd-picker-up { from { opacity: 0; transform: translateY(40%); } }
  .${PICKER}-group, .${PICKER}-file { min-height: 46px; }
  .${PICKER} .${PICKER}-chip { height: 38px; }
  .${PICKER} .${PICKER}-go { height: 44px; border-radius: 22px; }
  .${PICKER} .${PICKER}-again { height: 44px; border-radius: 22px; }
}
html.cqd-reduce-motion :is(.${PICKER}, .${PICKER}-bar::before, .${PICKER}-more::after) { animation: none; transition: none; }
html.cqd-reduce-motion .${PICKER}-bar::before { width: 100%; opacity: 0.5; }
@media (prefers-reduced-motion: reduce) {
  :is(.${PICKER}, .${PICKER}-more::after) { animation: none !important; transition: none !important; }
  .${PICKER}-bar:first-child::before { width: 100%; opacity: 0.5; animation: none !important; }
}
`;
