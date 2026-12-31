// filepath: extension/src/v2/render/page/page-download.ts
/**
 * PAGE DOWNLOAD (#1059): one "Download all" button under the "Upcoming" card of
 * the Stream. It saves every file of the class in one zip: first it reads all
 * of Classwork and the whole Stream in hidden frames (class-reader.ts), then
 * the background fetches the files and packs them (src/zip). It needs
 * no Google permission. After the read, the tab can go to another page.
 *
 * The card is found by its place: the narrow column beside the posts. A phone
 * has no such column, so the button stands above the posts there.
 */
import { ZIP_CANCEL, ZIP_PROGRESS, ZIP_START, type ZipFile, type ZipProgress } from '../../../contracts/zip';
import { GOOGLE_POST_ATTR } from '../../../detect/structure/post-root';
import { reportProblem } from '../../../problems/report-problem';
import { askRuntime } from '../../../shared/ask-runtime';
import { createDownloadButton, isCancelArmed, setDownloadButtonState } from '../../../ui/download-button/button';
import { isPageDark } from '../../../ui/theme';
import { ensureCopyrightReminderAcknowledged } from '../copyright-reminder';
import { filesLabel } from '../ui-text';
import { classOf, classworkUrl, keepPosts, knownPosts, streamUrl, type ClassPath } from './class-data';
import { readClasswork, readStream, type ReadPost } from './class-reader';

const BUTTON_ID = 'cqd-page-download';
const STREAM = /\/c\/[^/]+\/?$/;
/** How long a result stays on the button. */
const RESULT_MS = 5000;

interface Run {
  id: string;
  /** The class it belongs to: another class has a button of its own. */
  classId: string;
  stop: AbortController;
  show: (button: HTMLButtonElement) => void;
}

let button: HTMLButtonElement | null = null;
let run: Run | null = null;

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
  const cards = [...column.children].filter((el) => el.id !== BUTTON_ID && el.getBoundingClientRect().height > 40);
  // Google wraps the cards: go in while there is one box only.
  return cards.length === 1 && cards[0]!.getBoundingClientRect().width === column.getBoundingClientRect().width && getComputedStyle(cards[0]!).borderTopWidth === '0px' && cards[0]!.children.length > 0
    ? lastCard(cards[0]!)
    : (cards.at(-1) ?? column);
}

/** One file can be in many posts. It goes into the folder of the first one. */
export function filesForZip(posts: readonly ReadPost[], account: string): ZipFile[] {
  const seen = new Set<string>();
  const user = /\d+/.exec(account)?.[0];
  return posts.flatMap((post) =>
    post.files.flatMap((file): ZipFile[] => {
      if (seen.has(file.id)) return [];
      seen.add(file.id);
      const url = new URL(file.url);
      if (user) url.searchParams.set('authuser', user);
      return [{ url: url.toString(), name: file.name, folder: post.title }];
    }),
  );
}

function update(current: Run, show: Run['show']): void {
  if (run !== current) return;
  current.show = show;
  if (button?.dataset.cqdClass === current.classId) show(button);
}

function finish(current: Run, show: Run['show']): void {
  update(current, show);
  setTimeout(() => {
    if (run !== current) return;
    run = null;
    if (button) setDownloadButtonState(button, 'idle');
  }, RESULT_MS);
}

async function start(where: ClassPath, title: string): Promise<void> {
  const current: Run = { id: crypto.randomUUID(), classId: where.id, stop: new AbortController(), show: () => undefined };
  run = current;
  const { signal } = current.stop;
  try {
    const counts = { work: 0, stream: 0 };
    const reading = (): void => update(current, (el) => setDownloadButtonState(el, 'loading', { message: filesLabel(counts.work + counts.stream), total: 1 }));
    reading();
    const known = knownPosts(where);
    const add = (posts: readonly ReadPost[]): void => {
      counts.work += posts.reduce((sum, post) => sum + post.files.length, 0);
      reading();
    };
    add(known);
    const [work, stream] = await Promise.all([
      readClasswork(classworkUrl(where), signal, {
        skip: new Set(known.map((post) => post.id)),
        onPosts: (posts) => {
          keepPosts(where, posts);
          add(posts);
        },
      }),
      readStream(streamUrl(where), signal, (count) => {
        counts.stream = count;
        reading();
      }),
    ]);
    const files = filesForZip([...known, ...work, ...stream], where.account);
    if (files.length === 0) {
      finish(current, (el) => setDownloadButtonState(el, 'error', { message: filesLabel(0) }));
      return;
    }
    update(current, (el) => setDownloadButtonState(el, 'loading', { done: 0, total: files.length }));
    const accepted = await askRuntime({ type: ZIP_START, id: current.id, title, files });
    if (accepted !== true) throw new Error('the background did not take the class');
  } catch (error) {
    if (signal.aborted) return;
    reportProblem('page.download-class', error);
    finish(current, (el) => setDownloadButtonState(el, 'error', { message: '' }));
  }
}

function onProgress(message: { type?: string; id?: string; progress?: ZipProgress }): void {
  if (message?.type !== ZIP_PROGRESS || !run || message.id !== run.id || !message.progress) return;
  // A message that was on its way when the user cancelled.
  if (run.stop.signal.aborted) return;
  const progress = message.progress;
  switch (progress.state) {
    case 'running':
      update(run, (el) => setDownloadButtonState(el, 'loading', progress));
      break;
    case 'saved':
      finish(run, (el) => setDownloadButtonState(el, 'success', progress));
      break;
    case 'cancelled':
      finish(run, (el) => setDownloadButtonState(el, 'cancelled'));
      break;
    case 'failed':
      finish(run, (el) => setDownloadButtonState(el, 'error', { message: '' }));
  }
}

function cancel(current: Run): void {
  current.stop.abort();
  void askRuntime({ type: ZIP_CANCEL, id: current.id }).catch(() => undefined);
  finish(current, (el) => setDownloadButtonState(el, 'cancelled'));
}

async function onClick(event: MouseEvent): Promise<void> {
  // A script on the page must not start the download of a whole class.
  if (!event.isTrusted || !button) return;
  if (run) {
    if (isCancelArmed(button)) cancel(run);
    return;
  }
  const where = classOf(location.pathname);
  if (!where || !(await ensureCopyrightReminderAcknowledged(button)) || run) return;
  await start(where, titleOfClass());
}

/** "Biology - Google Classroom" without the last part, which changes with the language. */
function titleOfClass(): string {
  const cut = document.title.lastIndexOf(' - ');
  return cut > 0 ? document.title.slice(0, cut).trim() : '';
}

let listening = false;

export function removePageButton(): void {
  button?.remove();
  button = null;
}

export function syncPageButton(on: boolean, path = location.pathname): void {
  const where = classOf(path);
  const place = on && where && STREAM.test(path) ? findPlace() : null;
  if (!place || !where) {
    removePageButton();
    return;
  }
  if (!listening) {
    listening = true;
    chrome.runtime.onMessage.addListener(onProgress);
  }
  if (button?.isConnected && button.dataset.cqdClass === where.id) return;
  removePageButton();
  addStyle();
  button = createDownloadButton('post', { dark: isPageDark(), wholePage: true });
  button.id = BUTTON_ID;
  button.dataset.cqdClass = where.id;
  button.setAttribute('data-cqd-injected', 'true');
  button.addEventListener('click', (event) => void onClick(event));
  place(button);
  // Google redraws the page often: a run that goes on shows on the new button.
  if (run?.classId === where.id) run.show(button);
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

function addStyle(): void {
  if (document.getElementById(`${BUTTON_ID}-style`)) return;
  const style = document.createElement('style');
  style.id = `${BUTTON_ID}-style`;
  // As wide as the card above it, and the number of files is always there.
  style.textContent = `
#${BUTTON_ID} { display: flex; width: 100%; height: 44px; margin: 16px 0; border-radius: 12px; }
#${BUTTON_ID} .cqd-download-all-sub:not(:empty) { max-width: 260px; margin-inline-start: 4px; opacity: 0.9; }
`;
  document.head.append(style);
}
