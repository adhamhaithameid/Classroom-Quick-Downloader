// filepath: extension/src/contracts/zip.ts
/** "Download all" of a class: the page asks, the background saves one zip. */

export interface ZipFile {
  url: string;
  name: string;
  ext?: string;
  /** The title of the post: its files go into one folder. */
  folder?: string;
  /** The topic of the post: a folder around that one. */
  topic?: string;
}

export interface ZipJob {
  id: string;
  /** The class: the name of the zip. */
  title: string;
  files: ZipFile[];
  /** A text file that we wrote, such as the grades. */
  note?: { name: string; text: string };
  /** Google files as PDF. */
  asPdf?: boolean;
  /** Files that load at the same time. */
  atOnce?: number;
  /** The tab that asked. It hears the progress. */
  tabId?: number;
}

/** One letter per file, in the order of the job: waiting, active, done, failed, locked by its owner. */
export type FileMark = '.' | '>' | '+' | '!' | 'L';

export type ZipProgress =
  | { state: 'running'; step: 'download' | 'zip'; done: number; failed: number; total: number; files: string }
  | { state: 'saved'; done: number; failed: number; total: number }
  | { state: 'cancelled' }
  | { state: 'failed' };

/** Page → background. */
export const ZIP_START = 'CQD_ZIP_START';
export const ZIP_CANCEL = 'CQD_ZIP_CANCEL';
/** Background → page. */
export const ZIP_PROGRESS = 'CQD_ZIP_PROGRESS';
/** Background ↔ the hidden page that packs the files (Chromium only). */
export const ZIP_RUN = 'CQD_ZIP_RUN';
export const ZIP_STOP = 'CQD_ZIP_STOP';
export const ZIP_REPORT = 'CQD_ZIP_REPORT';
export const ZIP_SAVE = 'CQD_ZIP_SAVE';
