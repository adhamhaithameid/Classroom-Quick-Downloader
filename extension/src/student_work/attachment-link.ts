// filepath: extension/src/student_work/attachment-link.ts
/** What a link on a student-work page is, and which file name it shows. */

import { fileTitleOf } from '../detect/structure/file-link';
import { extractDriveIdFromClassroomUrl, isStudentWorkAttachmentUrl } from './url-classifier';

/**
 * A student's file. The grading tool has the same kind of link for a student,
 * so the link must also name a file: by its id, or by a label that says more
 * than the text it ends with ("Attachment: PDF: essay.pdf", in any language).
 */
export function isSubmissionAttachment(anchor: HTMLAnchorElement): boolean {
  if (!isStudentWorkAttachmentUrl(anchor.href) || anchor.closest('[role="menu"], [role="menuitem"]')) return false;
  if (extractDriveIdFromClassroomUrl(anchor.href) || anchor.classList.contains('vwNuXe')) return true;
  const label = anchor.getAttribute('aria-label')?.trim() ?? '';
  const title = fileTitleOf(anchor);
  return /attachment/i.test(label) || (title !== null && title !== label);
}

/** The link that opens the Drive folder of the assignment. */
export function isFolderLink(anchor: HTMLAnchorElement): boolean {
  if (anchor.closest('[role="menu"], [role="menuitem"]')) return false;
  return anchor.hostname === 'drive.google.com' && anchor.pathname.includes('/folders/');
}

const isName = (text: string | null | undefined): text is string => !!text && !/^attachment$/i.test(text);

function attachmentName(anchor: HTMLAnchorElement): string | null {
  const title = fileTitleOf(anchor);
  if (isName(title)) return title;
  // No text to compare with: the name is the last part of the label.
  const label = anchor.getAttribute('aria-label')?.split(':').map((part) => part.trim()).filter(Boolean).at(-1);
  return [label, anchor.title.trim(), anchor.textContent?.trim()].find(isName) ?? null;
}

/** Puts the name that Classroom shows in the file details. */
export function applyAttachmentName(meta: { name?: string; ext?: string }, anchor: HTMLAnchorElement): void {
  const name = attachmentName(anchor);
  if (!name) return;
  meta.name = name;
  const ext = name.match(/\.([a-zA-Z0-9]{2,10})$/)?.[1];
  if (ext) meta.ext = ext.toLowerCase();
}
