// filepath: extension/src/detect/structure/file-link.ts
/**
 * FILE LINK: is this element a file the extension can download, and what is
 * its name?
 *
 * The one part of a Classroom page that Google cannot change freely is the
 * link itself: a Drive or Docs URL with a file id. V4 reads files from that
 * and from nothing else, so class names, data attributes and the page
 * language do not matter. Forms, folders and other links have no file bytes,
 * so they are not files.
 */

import { extractDriveFileId, toDownloadUrlFrom } from '../../core/acquire/download-url';

/** Google wraps some links as google.com/url?q=<real link>. */
function unwrap(href: string): string {
  try {
    const url = new URL(href);
    if (/^(www\.)?google\.com$/.test(url.hostname) && url.pathname === '/url') {
      return url.searchParams.get('q') ?? url.searchParams.get('url') ?? href;
    }
  } catch {
    // Not an absolute URL: no file.
  }
  return href;
}

export interface FileLink {
  /** Drive file id: the same file always has the same id. */
  id: string;
  /** The page link, without Google's redirect wrapper. */
  href: string;
}

/** Read a page link as a downloadable file, or null. */
export function parseFileLink(rawHref: string): FileLink | null {
  const href = unwrap(rawHref);
  const target = toDownloadUrlFrom(href, null);
  if (target === href) return null;
  const id = extractDriveFileId(target);
  return id ? { id, href } : null;
}

export function isFileLink(el: Element): boolean {
  return el.tagName === 'A' && parseFileLink((el as HTMLAnchorElement).href) !== null;
}

/** The file an element stands for: its own link, or its data-drive-id. */
export function fileLinkOf(el: HTMLElement): FileLink | null {
  if (el.tagName === 'A') return parseFileLink((el as HTMLAnchorElement).href);
  const id = el.getAttribute('data-drive-id');
  return id ? { id, href: `https://drive.google.com/file/d/${encodeURIComponent(id)}/view` } : null;
}

/** Every element under root that stands for a file, in page order. */
export function findFileElements(root: ParentNode): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('a[href*="google.com"], [data-drive-id]'))) {
    if (el.closest('[data-cqd-injected], [contenteditable="true"]')) continue;
    if (el.tagName !== 'A' && (el.closest('a') || el.querySelector('a[href*="google.com"]'))) continue;
    if (fileLinkOf(el)) out.push(el);
  }
  return out;
}

/**
 * The file title Classroom shows. The label for screen readers reads
 * "Attachment: PDF: essay.pdf", in the page language, and ends with the title;
 * the title is also its own piece of text in the link. The piece the label
 * ends with is therefore the title in every language.
 */
export function fileTitleOf(el: Element): string | null {
  const label = el.getAttribute('aria-label')?.trim();
  if (!label) return null;
  let title: string | null = null;
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue?.trim();
    if (!text || node.parentElement?.closest('[data-cqd-injected]')) continue;
    if (label.endsWith(text) && text.length > (title?.length ?? 0)) title = text;
  }
  return title;
}

