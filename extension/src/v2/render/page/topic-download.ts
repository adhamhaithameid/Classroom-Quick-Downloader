// filepath: extension/src/v2/render/page/topic-download.ts
/**
 * TOPIC DOWNLOAD: "Download topic" in the header of each topic of Classwork. It
 * saves the files of all posts of the topic in one zip (class-run.ts). When the
 * class reader knows every row already, nothing is read again.
 */
import { postIdOf, GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { knownFileIds } from '../../../engines/known-files';
import { createDownloadButton } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { classOf, knownPosts } from './class-data';
import { moreButtons, TOPIC_ATTR } from './class-reader';
import { onRunChange, runFor, showRun, type Target } from './class-run';
import { onRunClick, titleOfClass } from './page-download';

const TOPIC = `[role="region"][${TOPIC_ATTR}]`;
const buttons = new Map<Element, HTMLButtonElement>();
let stopRuns: (() => void) | null = null;

/** The name is the first text of the header that is not a control. */
function nameOf(header: Element): string {
  const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (text.data.trim() && !text.parentElement?.closest('button, i, [role="button"], [aria-hidden="true"], [data-cqd-injected]')) return text.data.trim();
  }
  return '';
}

/** Before the fold arrow. Google puts the arrow and the menu in one flex row, for every width. */
function placeIn(header: Element, button: HTMLButtonElement): boolean {
  let slot = header.querySelector('[aria-expanded]:not([aria-haspopup])');
  while (slot?.parentElement && slot !== header && !getComputedStyle(slot.parentElement).display.endsWith('flex')) slot = slot.parentElement;
  if (!slot || slot === header) return false;
  slot.before(button);
  return true;
}

const postsIn = (topic: Element): string[] => [...topic.querySelectorAll(`li[${GOOGLE_POST_ATTR}]`)].map((row) => postIdOf(row)!);

/** All rows of the topic are on the page. Google can hide some under "View more", or fold the topic. */
const isWhole = (topic: Element): boolean => {
  const list = topic.querySelector<HTMLElement>(`:is(ol, ul):has(> li[${GOOGLE_POST_ATTR}])`);
  return !!list && list.offsetHeight > 0 && moreButtons(document, topic.getAttribute(TOPIC_ATTR)!).length === 0;
};

function targetOf(topic: Element): Target | null {
  const where = classOf(location.pathname);
  if (!where || !topic.firstElementChild) return null;
  const name = nameOf(topic.firstElementChild);
  const ids = postsIn(topic);
  const known = new Map(knownPosts(where).map((post) => [post.id, post]));
  const posts = isWhole(topic) && ids.every((id) => known.has(id)) ? ids.map((id) => known.get(id)!) : undefined;
  return { where, title: [titleOfClass(where), name].filter(Boolean).join(' - '), topic: { id: topic.getAttribute(TOPIC_ATTR)!, name, posts } };
}

function show(): void {
  const where = classOf(location.pathname);
  for (const [topic, button] of buttons) {
    const run = where ? runFor(where.id, topic.getAttribute(TOPIC_ATTR)!) : undefined;
    const files = postsIn(topic).map(knownFileIds);
    const isKnown = files.length > 0 && !files.includes(undefined);
    // One file can be in many posts. The zip holds it once.
    const total = isKnown ? new Set(files.flat()).size : 0;
    // Nothing to download: no button. The topic can still have posts under "View more".
    button.hidden = !run && isKnown && total === 0 && isWhole(topic);
    if (total > 0) button.dataset.cqdGroupCount = String(total);
    else delete button.dataset.cqdGroupCount;
    showRun(button, run);
  }
}

export function removeTopicButtons(): void {
  for (const button of buttons.values()) button.remove();
  buttons.clear();
  stopRuns?.();
  stopRuns = null;
}

export function syncTopicButtons(on: boolean, path = location.pathname): void {
  if (!on || !/\/w\//.test(path)) {
    removeTopicButtons();
    return;
  }
  for (const [topic, button] of buttons) {
    if (topic.isConnected && button.isConnected) continue;
    button.remove();
    buttons.delete(topic);
  }
  for (const topic of document.querySelectorAll(TOPIC)) {
    const header = topic.firstElementChild;
    if (buttons.has(topic) || !header || postsIn(topic).length === 0) continue;
    const button = createDownloadButton('post', { dark: isPageDark(), covers: 'topic' });
    button.setAttribute('data-cqd-injected', 'true');
    if (!placeIn(header, button)) continue;
    button.addEventListener('click', (event) => void onRunClick(event, button, () => targetOf(topic)));
    buttons.set(topic, button);
  }
  stopRuns ??= onRunChange(show);
  show();
}
