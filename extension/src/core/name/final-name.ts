// filepath: extension/src/core/name/final-name.ts
/**
 * ============================================================================
 * FINAL NAME — the one filename the new download engine hands the browser
 * ============================================================================
 *
 * New download engine, step 3. The old flow named files in two places:
 * Chromium in onDeterminingFilename (after the response), Firefox up front
 * (#940), with only the title and page extension. Firefox therefore saved
 * native Docs with no extension, and both lost the course and type tokens
 * when the V2 bridge sent only {ext, name}.
 *
 * The new engine names every file once, before the start, from what the
 * job already knows: the page title, the page extension, and the extension
 * the resolver expects the endpoint to serve (docx for an exported Doc).
 * The browser adapters pass this name to the browser as is. Chromium may
 * still add an extension from the response MIME when the name has none
 * (withResponseExtension), which is the only response fact naming needs.
 *
 * Pure: the clock and the render ordinal are parameters.
 */

import { inFolder, renderNamingTemplate } from './template';
import { deriveFileNameFromUrl, fileNameExtension, sanitizeFileName, toSavablePath } from './sanitize';

export const FALLBACK_BASE_NAME = 'classroom_download';

export interface FinalNameInput {
  /** Classroom title of the attachment. */
  name?: string;
  /** Extension the page knows. */
  ext?: string;
  /** Set for native Docs: the format the export endpoint serves (docx…). */
  exportExt?: string;
  /** The page URL, used only when there is no title. */
  url?: string;
  course?: string;
  topic?: string;
  post?: string;
  kind?: string;
  /** Naming template from settings; '' means flat names. */
  template: string;
  /** The user's folder inside Downloads. */
  folder?: string;
  /** Render ordinal for {index}. */
  index?: number;
  /** Render time for {date}. */
  now: Date;
  /** UI language for type-label stripping. */
  lang?: string;
}

/** Extensions Drive shows for native files that have no bytes of their own. */
const NATIVE_PLACEHOLDER_EXTS = new Set(['gdoc', 'gsheet', 'gslides', 'gdraw']);

function cleanExt(ext: string | undefined | null): string | undefined {
  const value = ext?.trim().replace(/^\./, '').toLowerCase();
  return value && /^[a-z0-9]{1,10}$/.test(value) ? value : undefined;
}

/** The flat file name (no folders), with an extension whenever one is known. */
export function baseFileName(input: Omit<FinalNameInput, 'template' | 'folder' | 'now' | 'index'>): string {
  const fromTitle = input.name ? toSavablePath(sanitizeFileName(input.name, input.lang)) : '';
  const fromUrl = !fromTitle && input.url ? deriveFileNameFromUrl(input.url) : null;
  const base = fromTitle || (fromUrl ? sanitizeFileName(fromUrl, input.lang) : '') || FALLBACK_BASE_NAME;
  const present = cleanExt(fileNameExtension(base));

  // Exported Docs always end in the export format: "Essay" and
  // "Essay.gdoc" both become "Essay.docx", and "Week 1.2" stays readable as
  // "Week 1.2.docx" instead of passing for a ".2" file.
  const exportExt = cleanExt(input.exportExt);
  if (exportExt) {
    if (present === exportExt) return base;
    if (present && NATIVE_PLACEHOLDER_EXTS.has(present)) {
      return `${base.slice(0, -(present.length + 1))}.${exportExt}`;
    }
    return `${base}.${exportExt}`;
  }

  // Binaries: a title that already has an extension keeps it.
  if (present) return base;
  const pageExt = cleanExt(input.ext);
  return pageExt ? `${base}.${pageExt}` : base;
}

/** The final relative path: template folders + the flat file name. */
export function finalFileName(input: FinalNameInput): string {
  const base = baseFileName(input);
  const inside = (path: string): string => toSavablePath(inFolder(input.folder ?? '', path));
  if (!input.template || !input.template.includes('{')) return inside(base);
  return inside(
    renderNamingTemplate(input.template, {
      course: input.course,
      topic: input.topic,
      post: input.post,
      type: input.kind,
      filename: base,
      now: input.now,
      index: input.index,
    }) || base,
  );
}

/**
 * Chromium only: when the planned name has no extension and the response
 * names its type, add that extension. Folders in the path are kept.
 */
export function withResponseExtension(planned: string, mimeExt: string | undefined): string {
  const ext = cleanExt(mimeExt);
  if (!ext) return planned;
  const slash = planned.lastIndexOf('/');
  const leaf = planned.slice(slash + 1);
  if (fileNameExtension(leaf)) return planned;
  return `${planned}.${ext}`;
}
