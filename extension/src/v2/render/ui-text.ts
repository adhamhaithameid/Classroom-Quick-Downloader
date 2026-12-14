// filepath: extension/src/v2/render/ui-text.ts
/**
 * Plan P3: the words on the in-page buttons and badges, in the page's
 * language. The content bootstrap installs the shared translation lookup
 * (entrypoints/content/i18n t()) with setUiTranslator, so the default
 * engine's buttons match the student-work buttons on the same page instead
 * of mixing English with the user's language. src/ must not import
 * entrypoints/, hence the injection. Without a translator (tests, early
 * start) the English words below are used.
 *
 * Strings without a translation key yet (for example the "Retry failed"
 * label) stay English in their own modules until the table gains them.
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

export const uiText = {
  download: (): string => word('download'),
  downloading: (): string => word('downloading'),
  trying: (): string => word('trying'),
  downloaded: (): string => word('downloaded'),
  error: (): string => word('error'),
  cancel: (): string => word('cancel'),
  cancelled: (): string => word('cancelled'),
  cancelAll: (): string => word('cancelAll'),
  downloadAll: (): string => word('downloadAll'),
  edited: (): string => word('edited'),
};

/** "1 file" / "3 files" in the page's language. */
export function filesLabel(count: number): string {
  return `${count} ${count === 1 ? word('file') : word('files')}`;
}

/** "1 comment" / "3 comments" in the page's language (never "1 comments"). */
export function commentsLabel(count: number): string {
  return `${count} ${count === 1 ? word('commentSingular') : word('comments')}`;
}

/** Accessible name of a Download all button: "Download all 3 files". */
export function downloadAllLabel(count: number): string {
  return `${word('downloadAll')} ${filesLabel(count)}`;
}
