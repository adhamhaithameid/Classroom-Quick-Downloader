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
import { DEFAULT_SETTINGS, loadSettings, watchSettings, type Settings } from '../../src/ui/settings/store';
import { composeSuggestedFilename } from './url-helpers';

let cached: Settings = DEFAULT_SETTINGS;
let watcherStarted = false;
let ready: Promise<unknown> = Promise.resolve();

/** Start the watcher once; safe to call from every background entry path. */
export function startNameTemplateWatcher(): void {
  if (watcherStarted) return;
  watcherStarted = true;
  // A change can come while the first read is on its way: it is newer than the answer.
  let newer: Partial<Settings> = {};
  watchSettings((changed) => {
    newer = { ...newer, ...changed };
    cached = { ...cached, ...changed };
  });
  ready = loadSettings().then((settings) => (cached = { ...settings, ...newer })).catch(() => undefined);
}

/** A message can wake a stopped worker. Wait for this before `cachedSettings`, or they are the default ones. */
export const settingsReady = (): Promise<unknown> => ready;

/** The settings without a wait, for code that must answer at once. */
export const cachedSettings = (): Settings => cached;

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
  const path = applyNamingTemplate({ baseName, courseTitle: facts.courseTitle, kind: facts.kind }, cached.namingTemplate);
  return toSavablePath(inFolder(cached.downloadFolder, path));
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
  cached = DEFAULT_SETTINGS;
  watcherStarted = false;
  renderOrdinal = 0;
}
