// filepath: extension/src/v2/render/ui-text.ts
/**
 * Plan P3: the words on the in-page buttons and badges, in the page's
 * language. The content bootstrap installs the shared translation lookup
 * (entrypoints/content/i18n t()) with setUiTranslator, so the default
 * engine's buttons match the student-work buttons on the same page instead
 * of mixing English with the user's language. src/ must not import
 * entrypoints/, hence the injection. Without a translator (tests, early
 * start) the English words below are used.
 */

export type UiTextKey =
  | 'download'
  | 'downloading'
  | 'trying'
  | 'downloaded'
  | 'error'
  | 'cancel'
  | 'cancelled'
  | 'cancelAll'
  | 'downloadAll'
  | 'downloadPost'
  | 'downloadClass'
  | 'downloadTopic'
  | 'scanning'
  | 'zipping'
  | 'waiting'
  | 'close'
  | 'tryAgain'
  | 'failed'
  | 'edited'
  | 'file'
  | 'files'
  | 'comments'
  | 'commentSingular';

const ENGLISH: Record<UiTextKey, string> = {
  download: 'Download',
  downloading: 'Downloading…',
  trying: 'Trying…',
  downloaded: 'Downloaded',
  error: 'Error',
  cancel: 'Cancel',
  cancelled: 'Cancelled',
  cancelAll: 'Cancel All',
  downloadAll: 'Download all',
  downloadPost: 'Download post',
  downloadClass: 'Download all classroom',
  downloadTopic: 'Download topic',
  scanning: 'Scanning…',
  zipping: 'Zipping…',
  waiting: 'Waiting…',
  close: 'Close',
  tryAgain: 'Try again',
  failed: 'Download failed.',
  edited: 'Edited',
  file: 'file',
  files: 'files',
  comments: 'comments',
  commentSingular: 'comment',
};

let translate: ((key: UiTextKey) => string) | null = null;

/** Install the page-language lookup. Pass null to go back to English. */
export function setUiTranslator(fn: ((key: UiTextKey) => string) | null): void {
  translate = fn;
}

function word(key: UiTextKey): string {
  try {
    const value = translate?.(key);
    if (typeof value === 'string' && value.length > 0 && value !== key) return value;
  } catch {
    // A broken lookup must never break a button.
  }
  return ENGLISH[key];
}

/** A word that some languages do not have yet, and the one to use there. */
function wordOr(key: UiTextKey, standIn: UiTextKey): string {
  const own = word(key);
  const isEnglishPage = word('download') === ENGLISH.download;
  return own === ENGLISH[key] && !isEnglishPage ? word(standIn) : own;
}

export const uiText = {
  download: (): string => word('download'),
  downloading: (): string => word('downloading'),
  trying: (): string => word('trying'),
  downloaded: (): string => word('downloaded'),
  error: (): string => word('error'),
  cancel: (): string => word('cancel'),
  cancelled: (): string => word('cancelled'),
  cancelAll: (): string => word('cancelAll'),
  tryAgain: (): string => wordOr('tryAgain', 'download'),
  failed: (): string => word('failed'),
  edited: (): string => word('edited'),
  scanning: (): string => wordOr('scanning', 'trying'),
  zipping: (): string => wordOr('zipping', 'downloading'),
  waiting: (): string => wordOr('waiting', 'trying'),
  close: (): string => wordOr('close', 'cancel'),
};

/** "1 file" / "3 files" in the page's language. */
export function filesLabel(count: number): string {
  return `${count} ${count === 1 ? word('file') : word('files')}`;
}

/** "1 comment" / "3 comments" in the page's language (never "1 comments"). */
export function commentsLabel(count: number): string {
  return `${count} ${count === 1 ? word('commentSingular') : word('comments')}`;
}

/**
 * The words on the post button and the classroom button. A language that has no
 * translation for them yet uses its own "Download all", not English.
 */
export const postButtonLabel = (): string => wordOr('downloadPost', 'downloadAll');
export const classButtonLabel = (): string => wordOr('downloadClass', 'downloadAll');
export const topicButtonLabel = (): string => wordOr('downloadTopic', 'downloadAll');
export const pageButtonLabel = (): string => word('downloadAll');
