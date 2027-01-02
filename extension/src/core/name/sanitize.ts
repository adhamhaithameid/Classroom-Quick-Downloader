// filepath: extension/src/core/name/sanitize.ts
/**
 * ============================================================================
 * SANITIZE — the one filename-cleaning pipeline (S7)
 * ============================================================================
 *
 * Order matters: strip the trailing type label first (it can sit between the
 * extension and appended junk), then collapse duplicated text and repeated
 * extensions. Pure string work — no DOM, no imports beyond sibling modules,
 * safe for any caller including the extension bundle's strictest splits.
 */

import { stripTrailingTypeLabel } from './strip';

export { stripTrailingTypeLabel } from './strip';
export { fileNameExtension, hasFileExtension } from './verify';
export { deriveFileNameFromUrl } from './derive';

/**
 * S1 path hardening (audit docs/SECURITY_AUDIT_EXTENSION_2026-09-24.md):
 * page-controlled names must never reach a filesystem sink with traversal
 * capability, regardless of what the browser's download namer does. Strips
 * path separators (including ':' — a separator on macOS and invalid on
 * Windows), control characters, and leading dot/tilde. Interior '..' is
 * inert once separators are gone (no path components left to traverse), so
 * legitimate ellipsis names like "notes...draft.pdf" survive untouched.
 */
export function stripPathCharacters(rawName: string): string {
  // Trim first so padded forms like ' ..hidden' cannot survive the leading
  // dot/tilde strip as '..hidden'.
  let name = rawName.trim().replace(/[/\\:]/g, '');
  // Stripping control characters is the point of this line.
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '');
  // Bidi embedding, override and isolate controls (U+202A–U+202E,
  // U+2066–U+2069). An override such as U+202E makes "Notes\u202Efdp.exe"
  // display as "Notesexe.pdf", hiding the real extension. Plain direction
  // marks (LRM/RLM/ALM) and joiners (ZWJ/ZWNJ, needed in Persian and emoji)
  // cannot reorder text this way and are kept.
  name = name.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
  name = name.replace(/^[.~]+/, '');
  return name.trim();
}

/** Plan R7: a cap that leaves room for the browser's " (1)" suffix and the folder path. */
export const MAX_FILE_NAME_LENGTH = 180;

/**
 * Plan R7: make a name that every desktop file system accepts. The browser
 * rejects a suggested name with characters Windows forbids, and fails a
 * download whose name is too long, so a teacher's title like
 * "Week 3: What is <light>?" or a 300-character title used to fail.
 *
 * - removes  < > " | ? *  (Windows) — ':' '/' '\' are already gone
 * - drops trailing dots and spaces (Windows drops them, so names collide)
 * - shortens long names, keeping the extension and whole characters
 *
 * It only removes characters, never adds or reorders them (the core/name
 * property suite pins that). Device names such as CON are the job of
 * toSavablePath: a start with such a name is refused.
 */
export function toPortableFileName(rawName: string): string {
  let name = rawName.replace(/[<>"|?*]/g, '').trim();
  name = name.replace(/[. ]+$/, '');
  if (!name) return '';

  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && dot < name.length - 1 && name.length - dot <= 11;
  let base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';

  const room = MAX_FILE_NAME_LENGTH - ext.length;
  if (base.length > room) {
    // Array.from splits by code point, so a cut never halves an emoji.
    base = Array.from(base).slice(0, room).join('');
    while (base.length > room) base = Array.from(base).slice(0, -1).join('');
    base = base.replace(/[. ]+$/, '');
  }
  return `${base}${ext}`;
}

/** Names that Windows keeps for devices and for itself, also with an extension: "con.pdf". */
const WINDOWS_NAME = /^(?:(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[1-9\u00b9\u00b2\u00b3]) *(?:\.|$)|(?:desktop\.ini|thumbs\.db)$)/i;
/** Windows opens these by itself, so Chromium saves no file with such an end. */
const SHORTCUT_END = /\.(?:lnk|local|scf|url|\{.*\})$/i;

function toSavablePart(part: string): string {
  const name = part.replace(/^[ .]+|[ .]+$/g, '');
  return `${WINDOWS_NAME.test(name) ? '_' : ''}${name}${SHORTCUT_END.test(name) ? '.download' : ''}`;
}

/**
 * A path that downloads.download() accepts. The browser does not repair a name
 * that it gets before the start: it refuses the whole download. The rules are
 * those of Chromium (net/base/filename_util_icu.cc, base/i18n/file_util_icu.cc),
 * the same on each system, for each part of the path:
 *
 * - no invisible characters (direction marks in Arabic and Hebrew, joiners in
 *   Persian and in emoji), no half emoji, and nothing that Windows forbids;
 * - no dot or space at an end, no device name of Windows, no shortcut;
 * - no "~": Chrome 109 refuses it, and Chrome on Windows refuses "ESSAY~1.PDF".
 *
 * Firefox also refuses special spaces, such as the U+202F before "PM" in every
 * Mac screenshot. The page and the popup keep the full name.
 */
export function toSavablePath(path: string): string {
  return path
    .replace(/[\p{Zs}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Noncharacter_Code_Point}"*:<>?\\|]/gu, '')
    .replace(/~/g, '-')
    .split('/')
    .map(toSavablePart)
    .filter(Boolean)
    .join('/');
}

/**
 * Clean an attachment name: path-harden, strip trailing type labels, collapse
 * a doubled filename ("file.txtfile.txt") and repeated extensions (".pdf.pdf"),
 * then make it portable (plan R7).
 */
export function sanitizeFileName(rawName: string, lang?: string): string {
  if (!rawName) return '';
  let name = stripPathCharacters(rawName);
  if (!name) return '';
  name = stripTrailingTypeLabel(name, lang);
  return toPortableFileName(collapseRepeats(name));
}

function collapseRepeats(name: string): string {
  // Detect duplicated text (e.g., "file.txtfile.txt")
  if (name.length > 0 && name.length % 2 === 0) {
    const mid = name.length / 2;
    if (name.slice(0, mid) === name.slice(mid)) return name.slice(0, mid);
  }

  // Detect repeated extensions (e.g., ".pdf.pdf")
  const repeatRegex = /\.([a-zA-Z0-9]{2,10})\1$/i;
  const repeatMatch = name.match(repeatRegex);
  if (repeatMatch) return name.slice(0, -repeatMatch[1].length).trim();

  return name;
}
