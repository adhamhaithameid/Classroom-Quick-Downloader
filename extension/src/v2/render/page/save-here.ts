// filepath: extension/src/v2/render/page/save-here.ts
/**
 * SAVE HERE: Firefox for Android has a downloads API that never answers, so the
 * background fetches the file and the page saves it, with a link that it clicks.
 * Firefox then asks the user where to save it.
 */
import { SAVE_HERE, type SaveHere } from '../../../contracts/save-here';

/** The dialog of Firefox can stay open for a long time before the user answers. */
const KEEP_MS = 30 * 60_000;

function save({ name, blob, url }: SaveHere): boolean {
  const isExport = url !== undefined && url.startsWith('https://docs.google.com/');
  if (!blob && !isExport) return false;
  // Firefox opens a PDF in its viewer, also from a download link and as "octet-stream". It saves this type.
  const address = blob ? URL.createObjectURL(blob.slice(0, blob.size, 'application/x-download')) : url!;
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.hidden = true;
  link.setAttribute('data-cqd-injected', 'true');
  document.body.append(link);
  link.click();
  link.remove();
  if (blob) setTimeout(() => URL.revokeObjectURL(address), KEEP_MS);
  return true;
}

export function installSaveHere(): void {
  chrome.runtime.onMessage.addListener((message, sender, answer) => {
    if (message?.type !== SAVE_HERE || sender.id !== chrome.runtime.id) return false;
    answer(save(message as SaveHere));
    return false;
  });
}
