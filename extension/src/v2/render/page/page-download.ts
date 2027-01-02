// filepath: extension/src/v2/render/page/page-download.ts
/**
 * PAGE DOWNLOAD (#1059): one "Download all" button under the "Upcoming" card of
 * the Stream. It saves every file of the class in one zip (class-run.ts), and
 * needs no Google permission. After the read, the tab can go to another page.
 *
 * The card is found by its place: the narrow column beside the posts. A phone
 * has no such column, so the button stands above the posts there.
 */
import { GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { createDownloadButton, isCancelArmed } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { ensureCopyrightReminderAcknowledged } from '../copyright-reminder';
import { classOf, type ClassPath } from './class-data';
import { holdToChoose, withChevron } from './file-picker';
import { addRun, cancelRun, isEnded, onRunChange, runFor, scopeOf, showRun, type Target } from './class-run';

const BUTTON_ID = 'cqd-page-download';
const STREAM = /\/c\/[^/]+\/?$/;

let button: HTMLButtonElement | null = null;
/** The button with its chevron. */
let box: HTMLElement | null = null;
let stopRuns: (() => void) | null = null;

const shownPost = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(`[${GOOGLE_POST_ATTR}]`)].find((el) => el.offsetWidth > 0);

/** The column beside the posts. */
function findColumn(): Element | null {
  const post = shownPost();
  if (!post) return null;
  const postBox = post.getBoundingClientRect();
  for (let el: HTMLElement = post; el.parentElement && el.parentElement !== document.body; el = el.parentElement) {
    for (const column of el.parentElement.children) {
      if (column === el || column.contains(post)) continue;
      const box = column.getBoundingClientRect();
      const isBeside = box.right <= postBox.left + 1 || box.left >= postBox.right - 1;
      if (isBeside && box.width >= 140 && box.width <= 420 && box.height > 40 && column.querySelector('h2, h3, [role="heading"], a')) {
        return column;
      }
    }
    if (el.matches('main, [role="main"]')) return null;
  }
  return null;
}

/** The last card in the column. Its box is the size that the button takes. */
function lastCard(column: Element): Element {
  const cards = [...column.children].filter((el) => !el.hasAttribute('data-cqd-injected') && el.getBoundingClientRect().height > 40);
  // Google wraps the cards: go in while there is one box only.
  return cards.length === 1 && cards[0]!.getBoundingClientRect().width === column.getBoundingClientRect().width && getComputedStyle(cards[0]!).borderTopWidth === '0px' && cards[0]!.children.length > 0
    ? lastCard(cards[0]!)
    : (cards.at(-1) ?? column);
}

/** A click on "Download all" or "Download topic": start, or cancel what runs. */
export async function onRunClick(event: MouseEvent, button: HTMLButtonElement, target: () => Target | null): Promise<void> {
  // A script on the page must not start the download of a whole class.
  if (!event.isTrusted) return;
  event.stopPropagation();
  const wanted = target();
  if (!wanted) return;
  const run = runFor(wanted.where.id, scopeOf(wanted));
  if (run && !isEnded(run)) {
    if (isCancelArmed(button)) cancelRun(run);
    return;
  }
  if (await ensureCopyrightReminderAcknowledged(button)) addRun(wanted);
}

function targetOfPage(): Target | null {
  const where = classOf(location.pathname);
  return where && { where, title: titleOfClass(where) };
}

function show(): void {
  if (button) showRun(button, runFor(button.dataset.cqdClass!));
}

/**
 * The link to the class in the top bar holds its name and its section. The title
 * of the browser tab is the second choice: on Classwork it says "Classwork for".
 */
export function titleOfClass({ id }: ClassPath): string {
  for (const link of document.querySelectorAll(`nav a[href$="/c/${CSS.escape(id)}"]`)) {
    const words = [...link.querySelectorAll('span')].filter((el) => el.childElementCount === 0).map((el) => el.textContent.trim()).filter(Boolean);
    if (words.length > 0) return words.join(' ');
  }
  const cut = document.title.lastIndexOf(' - ');
  return cut > 0 ? document.title.slice(0, cut).trim() : '';
}

export function removePageButton(): void {
  box?.remove();
  button = box = null;
  stopRuns?.();
  stopRuns = null;
}

export function syncPageButton(on: boolean, path = location.pathname): void {
  const where = classOf(path);
  const place = on && where && STREAM.test(path) ? findPlace() : null;
  if (!place || !where) {
    removePageButton();
    return;
  }
  if (button?.isConnected && button.dataset.cqdClass === where.id) return;
  removePageButton();
  addStyle();
  button = createDownloadButton('post', { dark: isPageDark(), covers: 'page' });
  button.id = BUTTON_ID;
  button.dataset.cqdClass = where.id;
  button.setAttribute('data-cqd-injected', 'true');
  const own = button;
  holdToChoose(button, targetOfPage);
  button.addEventListener('click', (event) => void onRunClick(event, own, targetOfPage));
  box = withChevron(button, targetOfPage);
  box.id = `${BUTTON_ID}-box`;
  place(box);
  fitWords(own);
  // Google redraws the page often: a run that goes on shows on the new button.
  stopRuns = onRunChange(show);
  show();
}

/** Where the button goes: under the last card beside the posts, or above the posts. */
function findPlace(): ((el: HTMLElement) => void) | null {
  const found = findColumn();
  if (found) {
    return (el) => {
      const card = lastCard(found);
      card.after(el);
      // Google gives the column a gap at the side of the card.
      const drawn = [card, ...card.querySelectorAll('*')].find((box) => getComputedStyle(box).borderTopWidth !== '0px') ?? card;
      el.style.maxWidth = `${drawn.getBoundingClientRect().width}px`;
    };
  }
  const post = shownPost();
  return post ? (el) => post.parentElement!.before(el) : null;
}

const NO_ICON = 'cqd-no-icon';

/** Look again each time the button or its words change size: another language, another column. */
function fitWords(own: HTMLButtonElement): void {
  if (typeof ResizeObserver === 'undefined') return;
  const sizes = new ResizeObserver(() => {
    own.classList.remove(NO_ICON);
    if (own.scrollWidth > own.clientWidth) own.classList.add(NO_ICON);
  });
  for (const el of [own, ...own.querySelectorAll('.cqd-download-all-main, .cqd-download-all-sub')]) sizes.observe(el);
}

function addStyle(): void {
  if (document.getElementById(`${BUTTON_ID}-style`)) return;
  const style = document.createElement('style');
  style.id = `${BUTTON_ID}-style`;
  // As wide as the card above it, and the number of files is always there.
  style.textContent = `
#${BUTTON_ID}-box { display: flex; width: 100%; margin: 16px 0; }
#${BUTTON_ID} { display: flex; flex: 1; min-width: 0; max-width: none; height: 44px; border-radius: 12px; }
#${BUTTON_ID} + button { border-start-end-radius: 12px; border-end-end-radius: 12px; }
#${BUTTON_ID} .cqd-download-all-sub:not(:empty) { max-width: 260px; margin-inline-start: 4px; opacity: 0.9; }
/* The column is narrow: long words need the room. If they still do not fit, the icon goes, not a word. */
@media (min-width: 601px) { #${BUTTON_ID} { padding-inline: 8px; } }
#${BUTTON_ID}.${NO_ICON} .cqd-icon-wrapper { display: none; }
/* A phone: the size and the shape of "New announcement", which stands above it. */
@media (max-width: 600px) {
  #${BUTTON_ID}-box { width: fit-content; max-width: 100% !important; margin: 8px 0 12px; }
  #${BUTTON_ID} { height: 44px; padding-inline: 20px 16px; border-radius: 9999px; }
  #${BUTTON_ID} + button { width: 44px; border-start-end-radius: 22px; border-end-end-radius: 22px; }
}
`;
  document.head.append(style);
}
