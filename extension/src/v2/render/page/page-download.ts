// filepath: extension/src/v2/render/page/page-download.ts
/**
 * PAGE DOWNLOAD (#1059): one "Download all" button under the "Upcoming" card of
 * the Stream. It saves the files of every post that is on the page now, with
 * the same run as "Download post". It needs no Google permission. When the user
 * scrolls and more posts load, the number on the button grows.
 *
 * The card is found by its place: the narrow column beside the posts.
 */
import { GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { createDownloadButton, setDownloadButtonState } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { bindGroupButton } from '../download-controller';
import { isGroupRunBusy, MIN_FILES_FOR_DOWNLOAD_ALL, PAGE_GROUP } from '../download-all-controller';

const BUTTON_ID = 'cqd-page-download';
const STREAM = /\/c\/[^/]+\/?$/;

let button: HTMLButtonElement | null = null;

/** The column beside the posts, and the box that holds the posts. */
function findColumn(): { column: Element; posts: HTMLElement } | null {
  const post = [...document.querySelectorAll<HTMLElement>(`[${GOOGLE_POST_ATTR}]`)].find((el) => el.offsetWidth > 0);
  if (!post) return null;
  const postBox = post.getBoundingClientRect();
  for (let el: HTMLElement = post; el.parentElement && el.parentElement !== document.body; el = el.parentElement) {
    for (const column of el.parentElement.children) {
      if (column === el || column.contains(post)) continue;
      const box = column.getBoundingClientRect();
      const isBeside = box.right <= postBox.left + 1 || box.left >= postBox.right - 1;
      if (isBeside && box.width >= 140 && box.width <= 420 && box.height > 40 && column.querySelector('h2, h3, [role="heading"], a')) {
        return { column, posts: el };
      }
    }
    if (el.matches('main, [role="main"]')) return null;
  }
  return null;
}

/** The last card in the column. Its box is the size that the button takes. */
function lastCard(column: Element): Element {
  const cards = [...column.children].filter((el) => el.id !== BUTTON_ID && el.getBoundingClientRect().height > 40);
  // Google wraps the cards: go in while there is one box only.
  return cards.length === 1 && cards[0]!.getBoundingClientRect().width === column.getBoundingClientRect().width && getComputedStyle(cards[0]!).borderTopWidth === '0px' && cards[0]!.children.length > 0
    ? lastCard(cards[0]!)
    : (cards.at(-1) ?? column);
}

export function removePageButton(): void {
  button?.remove();
  button = null;
}

export function syncPageButton(on: boolean, path = location.pathname): void {
  const place = on && STREAM.test(path) ? findColumn() : null;
  const files = new Set([...(place?.posts.querySelectorAll('.cqd-download-btn') ?? [])].map((el) => el.getAttribute('data-cqd-file-id')));
  if (!place || files.size < MIN_FILES_FOR_DOWNLOAD_ALL) {
    // A run that is going on keeps its button: Google redraws the page often.
    if (!(button?.isConnected && isGroupRunBusy(PAGE_GROUP))) removePageButton();
    return;
  }
  if (!button?.isConnected) {
    removePageButton();
    addStyle();
    button = createDownloadButton('post', { count: files.size, dark: isPageDark(), wholePage: true });
    button.id = BUTTON_ID;
    button.dataset.cqdFileId = `download-all:${PAGE_GROUP}`;
    button.setAttribute('data-cqd-injected', 'true');
    lastCard(place.column).after(button);
  }
  bindGroupButton(button, place.posts);
  if (button.dataset.cqdGroupCount === String(files.size) && button.dataset.state) return;
  button.dataset.cqdGroupCount = String(files.size);
  if (!isGroupRunBusy(PAGE_GROUP) && button.dataset.state === 'idle') setDownloadButtonState(button, 'idle');
}

function addStyle(): void {
  if (document.getElementById(`${BUTTON_ID}-style`)) return;
  const style = document.createElement('style');
  style.id = `${BUTTON_ID}-style`;
  // As wide as the card above it, and the number of files is always there.
  style.textContent = `
#${BUTTON_ID} { display: flex; width: 100%; max-width: none; height: 44px; margin: 16px 0; border-radius: 12px; }
#${BUTTON_ID} .cqd-download-all-sub:not(:empty) { max-width: 260px; margin-inline-start: 4px; opacity: 0.9; }
`;
  document.head.append(style);
}
