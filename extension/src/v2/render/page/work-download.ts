// filepath: extension/src/v2/render/page/work-download.ts
/**
 * WORK DOWNLOAD: one button beside the topic filter of Classwork. It saves what
 * the filter shows: "Download all" for all topics (Classwork, not the Stream),
 * and "Download topic" when the user picked one. On "View your work" it saves
 * what the student turned in. class-run.ts does the work.
 */
import { createDownloadButton } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { classOf } from './class-data';
import { onRunChange, runFor, scopeOf, showRun, type Target } from './class-run';
import { holdToChoose, withChevron } from './file-picker';
import { onRunClick, titleOfClass } from './page-download';

const ID = 'cqd-work-download';
const ALL = /\/w\/[^/]+\/t\/all\/?$/;
/** The address of one topic holds its number, in base 64. */
const ONE = /\/w\/[^/]+\/tc\/([\w-]+)=*\/?$/;

/** "View your work": the class, the student, and the two filters of the page. */
const OWN = /\/c\/[^/]+\/sp\/[^/]+(?:\/[\w-]+){0,2}\/?$/;

let button: HTMLButtonElement | null = null;
/** The button with its chevron. */
let box: HTMLElement | null = null;
let stopRuns: (() => void) | null = null;

/** Null: this page shows no Classwork list. */
function filterOf(path: string): { topicId?: string; isOwn?: boolean } | null {
  if (ALL.test(path)) return {};
  if (OWN.test(path)) return { isOwn: true };
  const code = ONE.exec(path)?.[1];
  if (!code) return null;
  try {
    const topicId = atob(code.replaceAll('-', '+').replaceAll('_', '/'));
    return /^\d+$/.test(topicId) ? { topicId } : null;
  } catch {
    return null;
  }
}

/** The only list box of the page that is not in a post or a topic. */
const findFilter = (): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('[role="combobox"][aria-haspopup="listbox"]')].find(
    (el) => el.offsetWidth > 0 && !el.closest('li, [role="region"], [role="dialog"], form'),
  );

/** What the filter shows: its last text. The first ones are its name. */
function choiceOf(filter: Element): string {
  const walker = document.createTreeWalker(filter, NodeFilter.SHOW_TEXT);
  let last = '';
  while (walker.nextNode()) last = (walker.currentNode as Text).data.trim() || last;
  return last;
}

/** "View your work" shows the name of the student above the filter: the last text before it. */
function studentName(): string {
  const filter = findFilter();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let name = '';
  for (let node = walker.nextNode() as Text | null; node && filter && !filter.contains(node); node = walker.nextNode() as Text | null) {
    const parent = node.parentElement!;
    if (node.data.trim() && parent.offsetWidth > 0 && !parent.closest('nav, header, button, i, script, style, [data-cqd-injected]')) name = node.data.trim();
  }
  return name;
}

function targetNow(): Target | null {
  const where = classOf(location.pathname);
  const shown = filterOf(location.pathname);
  if (!where || !shown) return null;
  const title = titleOfClass(where);
  if (shown.isOwn) return { where, title: [title, studentName()].filter(Boolean).join(' - '), ownWork: location.pathname + location.search };
  if (!shown.topicId) return { where, title, isWorkOnly: true };
  const filter = findFilter();
  const name = filter ? choiceOf(filter) : '';
  return { where, title: [title, name].filter(Boolean).join(' - '), topic: { id: shown.topicId, name } };
}

function show(): void {
  const target = targetNow();
  if (button && target) showRun(button, runFor(target.where.id, scopeOf(target)));
}

export function removeWorkButton(): void {
  box?.remove();
  button = box = null;
  stopRuns?.();
  stopRuns = null;
}

export function syncWorkButton(on: boolean, path = location.pathname): void {
  const shown = on ? filterOf(path) : null;
  // Google keeps the list box in two boxes. The outer one stands in a flex row.
  const filter = shown && findFilter()?.parentElement?.parentElement;
  if (!filter?.parentElement) {
    removeWorkButton();
    return;
  }
  const covers = shown!.topicId ? 'topic' : 'work';
  if (button?.isConnected && box?.previousElementSibling === filter && button.dataset.cqdCovers === covers) return;
  removeWorkButton();
  addStyle();
  button = createDownloadButton('post', { dark: isPageDark(), covers });
  button.id = ID;
  button.setAttribute('data-cqd-injected', 'true');
  const own = button;
  holdToChoose(button, targetNow);
  button.addEventListener('click', (event) => void onRunClick(event, own, targetNow));
  box = withChevron(button, targetNow);
  box.id = `${ID}-box`;
  filter.after(box);
  stopRuns = onRunChange(show);
  show();
}

function addStyle(): void {
  if (document.getElementById(`${ID}-style`)) return;
  const style = document.createElement('style');
  style.id = `${ID}-style`;
  // The list box is 56px high. It keeps its width, and on a phone it makes room.
  style.textContent = `
#${ID}-box { flex: none; align-self: flex-start; height: 40px; margin: 8px 0 0; margin-inline-start: 12px; }
:has(> #${ID}-box) > :first-child { flex-shrink: 0; }
@media (max-width: 600px) {
  #${ID}-box { height: 44px; margin-block-start: 6px; margin-inline-start: 4px; }
  /* An icon here: hold it to choose files. */
  #${ID}-box > button + button { display: none; }
  #${ID}[data-state="idle"] { border-radius: 9999px !important; padding-inline-end: 0; }
  :has(> #${ID}-box) > :first-child { flex: 1 1 0; min-width: 0; }
}
`;
  document.head.append(style);
}
