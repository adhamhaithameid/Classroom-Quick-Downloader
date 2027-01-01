/** Background → page, Firefox for Android: save this file from the page. */
export const SAVE_HERE = 'CQD_SAVE_HERE';

export interface SaveHere {
  type: typeof SAVE_HERE;
  /** The name in the download folder, without a path. */
  name: string;
  /** The file itself. Firefox can send a Blob in a message. */
  blob?: Blob;
  /** Or an export address of Google Docs, which only the browser may read. */
  url?: string;
}
