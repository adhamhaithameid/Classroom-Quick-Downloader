// filepath: extension/entrypoints/background/name-template.ts
/**
 * ============================================================================
 * BACKGROUND NAME TEMPLATE — cached settings read + suggestion composition
 * (bead 0h4d.3.1)
 * ============================================================================
 *
 * The onDeterminingFilename listener must call suggest() synchronously, so
 * the template lives in a module-level cache kept fresh by a
 * storage.onChanged watcher (started once with the background). A missed
 * change costs at most one download with the previous template.
 *
 * Render path: composeSuggestedFilename produces the flat base name exactly
 * as before; when a template is active the base becomes the {filename} part
 * and the template supplies the folder shape. Every dynamic segment is
 * hardened per-segment inside renderNamingTemplate (templates compose with
 * the S1 chokepoint, never bypass it).
 */

import { toSavablePath } from '../../src/core/name/sanitize';
import { inFolder, renderNamingTemplate } from '../../src/core/name/template';
import { loadSettings, watchSettings } from '../../src/ui/settings/store';
import { composeSuggestedFilename } from './url-helpers';

let cachedTemplate: string | null = null;
let cachedFolder = '';
let watcherStarted = false;

/** Start the watcher once; safe to call from every background entry path. */
export function startNameTemplateWatcher(): void {
  if (watcherStarted) return;
  watcherStarted = true;
  void loadSettings().then((settings) => {
    cachedTemplate = settings.namingTemplate;
    cachedFolder = settings.downloadFolder;
  }).catch(() => undefined);
  try {
    watchSettings((changed) => {
      cachedTemplate = changed.namingTemplate ?? cachedTemplate;
      cachedFolder = changed.downloadFolder ?? cachedFolder;
    });
  } catch {
    // No storage.onChanged (tests, exotic contexts): the per-call read below
    // still keeps the value fresh.
  }
}

/**
 * SYNC accessor for the onDeterminingFilename listener (suggest() must stay
 * synchronous on the critical download path). Returns the watcher cache;
 * "" (template off) while the first loadSettings is still in flight — the
 * watcher kicks that read at background start, long before a real download
 * settles, so the miss window is a cold-start race measured in milliseconds.
 */
export function getNamingTemplateSync(): string {
  return cachedTemplate ?? '';
}

/** SYNC accessor for the user's download folder ('' = Downloads itself). */
export function getDownloadFolderSync(): string {
  return cachedFolder;
}

/** Read-through async accessor for non-hot-path callers and tests. */
export async function getNamingTemplate(): Promise<string> {
  if (cachedTemplate !== null) return cachedTemplate;
  try {
    const settings = await loadSettings();
    cachedTemplate = settings.namingTemplate;
  } catch {
    cachedTemplate = '';
  }
  return cachedTemplate;
}

export interface TemplateSuggestionInput {
  /** Flat base name from composeSuggestedFilename. */
  baseName: string;
  courseTitle?: string;
  kind?: string;
}

/**
 * Apply the active template to a flat suggestion. Returns the input
 * unchanged when no template is active — the free path (and every
 * template-off user) sees byte-identical behavior.
 */
export function applyNamingTemplate(
  input: TemplateSuggestionInput,
  template: string,
): string {
  if (!template || !template.includes('{')) return input.baseName;
  const index = nextRenderOrdinal();
  return renderNamingTemplate(template, {
    course: input.courseTitle,
    type: input.kind,
    filename: input.baseName,
    index,
  });
}

/** What the background knows about a download before the response arrives. */
export interface DownloadNamingFacts {
  /** Classroom title of the attachment, when the page supplied one. */
  name?: string;
  /** Extension known from the page. */
  ext?: string;
  finalExtension?: string;
  courseTitle?: string;
  kind?: string;
}

/** What only the response can tell: the MIME type and the name the browser suggests. */
export interface DownloadResponseFacts {
  fallbackName?: string;
  mime?: string;
}

/**
 * The one place that turns the facts of a download into the filename the
 * browser receives. Chromium calls it from onDeterminingFilename, where the
 * response facts are known. Firefox has no such event, so the download call
 * passes the result as `filename` with the response facts absent (#940).
 */
export function resolveDownloadFilename(
  facts: DownloadNamingFacts,
  response: DownloadResponseFacts = {},
): string {
  const baseName = composeSuggestedFilename({
    name: facts.name,
    fallbackName: response.fallbackName,
    knownExt: facts.finalExtension || facts.ext,
    mime: response.mime,
  });
  const path = applyNamingTemplate({ baseName, courseTitle: facts.courseTitle, kind: facts.kind }, getNamingTemplateSync());
  return toSavablePath(inFolder(cachedFolder, path));
}

/**
 * {index} ordinal: monotonic per service-worker life. A mid-batch SW
 * restart resets it; download.uniquify absorbs the collision. Documented
 * honestly in the token contract (template.ts).
 */
let renderOrdinal = 0;
function nextRenderOrdinal(): number {
  renderOrdinal += 1;
  return renderOrdinal;
}

/** Test seam: reset the module's cached state. */
export function resetNameTemplateForTests(): void {
  cachedTemplate = null;
  cachedFolder = '';
  watcherStarted = false;
  renderOrdinal = 0;
}
