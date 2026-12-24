// filepath: extension/src/v2/render/button-renderer.ts
/**
 * ============================================================================
 * BUTTON RENDERER — Idempotent Download Button Injection
 * ============================================================================
 *
 * This replaces V1's createDownloadButton() and injectButtonIntoAttachment().
 *
 * The key improvements:
 *
 * 1. TEMPLATE CLONING: V1 created 3 child elements per button with
 *    createElement. V2 pre-builds a template once and uses cloneNode(true)
 *    for each button. This is ~10× faster on large pages.
 *
 * 2. DELEGATED EVENTS: V1 attached mouseenter, mouseleave, click, and
 *    auxclick handlers to EVERY button. V2 uses a single delegated click
 *    handler on the post root. Mouse events are handled purely in CSS.
 *
 * 3. CSS-ONLY HOVER: V1 swapped textContent, backgroundImage, and className
 *    on every mouseenter. V2 uses CSS pseudo-classes and ::after content —
 *    zero JS on hover. See button-styles.ts for the CSS.
 *
 * 4. IDEMPOTENT: Safe to call renderButton() multiple times for the same
 *    file. Uses data-cqd-file-id to prevent duplicates.
 *
 * 5. PLACEMENT-AGNOSTIC: The renderer doesn't decide WHERE to put buttons.
 *    It receives PlacementDecisions from file-placement.ts and follows them.
 *
 * @author Adham — cloneNode(true) was the best perf win I've ever had
 * @since v4.0.0
 */

import type { PlacementDecision } from '../../engines/types';
import type { ScannedFile } from '../model/dom-scanner';
import { getFileIdAttr, getInjectedAttr } from '../decision/file-placement';
import { createDownloadButton, setDownloadButtonState, settleOnCard } from '../../ui/download-button/button';
import { findMenu, findMenuBefore, placeInHeader } from '../../ui/download-button/header-place';
import { resolveDownloadUrl } from '../decision/download-url';
import { POST_ROOT_SELECTOR } from '../../detect/structure/post-root';

/**
 * The user-facing markup contract (z57 S1): v2 buttons carry the SAME class
 * names and inner structure V1's renderer produced — `button.cqd-download-btn`
 * with .cqd-download-icon / .cqd-label / .cqd-error-detail, and
 * `button.cqd-download-all-btn` with .cqd-download-all-main /
 * .cqd-download-all-sub — because that surface is the product contract the QA
 * journeys pin (qa-01/02/05/06 SELECTORS). V2 ownership of the pipeline does
 * not change the user-visible button.
 */

/** Selector the delegated click dispatcher matches buttons by. */
export const V2_BUTTON_SELECTOR = '.cqd-download-btn, .cqd-download-all-btn';

// ============================================================================
// HELPERS — CSS.escape polyfill for jsdom
// ============================================================================

/**
 * Safe CSS.escape fallback for jsdom environments.
 * Same pattern used in file-placement.ts — jsdom doesn't provide CSS.escape.
 */
function safeCssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) {
    return CSS.escape(value);
  }
  return value.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
}

// ============================================================================
// DARK MODE — Detect once, apply to all buttons
// ============================================================================

/**
 * Detect if the page is using dark mode.
 *
 * We check multiple signals:
 * 1. Google's own dark mode class on <body> or <html>
 * 2. The prefers-color-scheme media query
 * 3. Background color brightness analysis
 *
 * This is checked once per render batch, not per button.
 */
export function detectDarkMode(): boolean {
  if (typeof document === 'undefined') return false;

  // Google Classroom adds a specific attribute when in dark mode
  const body = document.body;
  if (!body) return false;

  // Check for Google's dark mode attribute
  if (body.getAttribute('data-theme') === 'dark') return true;

  // Check for common dark mode class names
  const darkClasses = ['dark-theme', 'dark-mode', 'theme-dark'];
  for (const cls of darkClasses) {
    if (body.classList.contains(cls) || document.documentElement.classList.contains(cls)) {
      return true;
    }
  }

  // Check prefers-color-scheme
  if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches) {
    // Also check that the page is actually using dark colors
    // (user might prefer dark but page might not support it)
    const bg = getComputedStyle(body).backgroundColor;
    if (bg) {
      const match = bg.match(/\d+/g);
      if (match && match.length >= 3) {
        const brightness = (parseInt(match[0]) + parseInt(match[1]) + parseInt(match[2])) / 3;
        if (brightness < 128) return true;
      }
    }
  }

  return false;
}

// ============================================================================
// RENDER API — Creating and injecting buttons
// ============================================================================

/**
 * Placed buttons by file id, read once per batch. renderBatch passes it so
 * each duplicate check is a map lookup, not a subtree query: a post-level
 * target's parent is the whole stream, and one query per post made a full
 * scan quadratic in the number of posts.
 */
type PlacedIndex = Map<string, Element[]>;

const INDEX_MIN_DECISIONS = 8;

function indexPlacedButtons(): PlacedIndex {
  const index: PlacedIndex = new Map();
  const attr = getFileIdAttr();
  for (const el of document.querySelectorAll(`[${attr}]`)) {
    const id = el.getAttribute(attr)!;
    const list = index.get(id);
    if (list) list.push(el);
    else index.set(id, [el]);
  }
  return index;
}

/** True when a button for `fileId` already sits inside `scope` (not on it). */
function hasPlacedButton(scope: Element, fileId: string, index?: PlacedIndex): boolean {
  // The index holds only attached buttons, so a detached scope queries itself.
  if (!index || !scope.isConnected) {
    return scope.querySelector(`[${getFileIdAttr()}="${safeCssEscape(fileId)}"]`) !== null;
  }
  return index.get(fileId)?.some((el) => el !== scope && scope.contains(el)) ?? false;
}

function recordPlaced(index: PlacedIndex | undefined, fileId: string, btn: Element): void {
  if (!index) return;
  const list = index.get(fileId);
  if (list) list.push(btn);
  else index.set(fileId, [btn]);
}

/**
 * Render a single download button for a file.
 *
 * Creates a button from the template, sets the file-specific data attributes,
 * and inserts it into the DOM at the position specified by the PlacementDecision.
 *
 * @param decision - Where to place the button (from file-placement.ts)
 * @param file - The file this button is for
 * @param isDark - Whether dark mode is active (detected once per batch)
 * @returns The created button element, or null if already placed
 */
export function renderButton(
  decision: PlacementDecision,
  file: ScannedFile,
  isDark: boolean = false,
  placed?: PlacedIndex,
): HTMLButtonElement | null {
  // Idempotent check — don't create duplicate buttons. The scope is the
  // target's PARENT because buttons may land as siblings of the anchor
  // (header 'before', anchor 'after'), where a query on the target misses them.
  const dedupeScope = decision.targetElement.parentElement ?? decision.targetElement;
  if (hasPlacedButton(dedupeScope, file.canonicalId, placed)) return null;

  const btn = createDownloadButton('file', { name: file.name, dark: isDark });
  btn.setAttribute(getInjectedAttr(), 'true');
  btn.setAttribute(getFileIdAttr(), file.canonicalId);

  // Store file metadata on the button for the click handler. The URL is the
  // CONVERTED direct-download URL (qa-01 pins data-cqd-url on docs buttons as
  // drive.usercontent.google.com/download?id=…); resolveDownloadUrl is
  // idempotent, so an already-converted discovery URL passes through.
  btn.dataset.cqdUrl = file.downloadUrl ? resolveDownloadUrl(file.downloadUrl) : '';
  btn.dataset.cqdExt = file.ext || '';

  // Insert at the position specified by the decision. V1 outcome parity:
  // a button never lands INSIDE an <a> (nested interactive content) — an
  // append-onto an anchor degrades to insert-after, keeping the button inside
  // the attachment container like V1's injectButtonIntoAttachment.
  const point =
    decision.insertionPoint === 'append' &&
    decision.targetElement.tagName === 'A'
      ? 'after'
      : decision.insertionPoint;
  insertAtPosition(btn, decision.targetElement, point);
  settleOnCard(btn);
  recordPlaced(placed, file.canonicalId, btn);

  return btn;
}

/**
 * Render a batch of buttons for multiple files.
 *
 * More efficient than calling renderButton() in a loop because:
 * 1. Dark mode detection happens once for the batch
 * 2. Style injection is guaranteed before any buttons
 * 3. Uses DocumentFragment for batched DOM insertion where possible
 *
 * @param decisions - Placement decisions from file-placement.ts
 * @param files - Map of canonical file ID → ScannedFile (page-wide)
 * @param postFilesById - Optional map of post ID → that post's own files.
 *   Download All decisions resolve their file list/count through it so the
 *   button reflects THE POST, not the page (bug 2.1: the page-wide map made
 *   every group button report the whole page's file count). Callers that
 *   don't supply it keep the legacy page-wide behavior.
 * @returns Array of created button elements
 */
export function renderBatch(
  decisions: PlacementDecision[],
  files: Map<string, ScannedFile>,
  postFilesById?: Map<string, ScannedFile[]>,
): HTMLButtonElement[] {
  if (decisions.length === 0) return [];

  // Detect dark mode once for the whole batch
  const isDark = detectDarkMode();
  // Building the index reads the whole page once, which only pays off when
  // the batch would otherwise run many subtree queries.
  const placed = decisions.length >= INDEX_MIN_DECISIONS ? indexPlacedButtons() : undefined;

  const rendered: HTMLButtonElement[] = [];

  for (const decision of decisions) {
    // Check if this is a Download All decision
    const isDownloadAll = decision.fileId.startsWith('download-all:');

    if (isDownloadAll) {
      const postId = decision.fileId.replace('download-all:', '');
      const postFiles = postFilesById?.get(postId) ?? Array.from(files.values());
      const btn = renderDownloadAllButton(decision, postFiles, isDark, placed);
      if (btn) rendered.push(btn);
    } else {
      const file = files.get(decision.fileId);
      if (file) {
        const btn = renderButton(decision, file, isDark, placed);
        if (btn) rendered.push(btn);
      }
    }
  }

  return rendered;
}

/**
 * Render a "Download All" button for a post.
 *
 * @param decision - Placement decision from file-placement.ts
 * @param files - All files in the post
 * @param isDark - Whether dark mode is active
 * @returns The created button element, or null if already placed
 */
export function renderDownloadAllButton(
  decision: PlacementDecision,
  files: ScannedFile[],
  isDark: boolean = false,
  placed?: PlacedIndex,
): HTMLButtonElement | null {
  // Idempotent check (parent scope — the button may be a header SIBLING when
  // the recipe inserts 'before', so a query on the target alone misses it).
  const dedupeScope = decision.targetElement.parentElement ?? decision.targetElement;
  if (hasPlacedButton(dedupeScope, decision.fileId, placed)) return null;

  // Set attributes. The count shown is the DOWNLOADABLE-attachment count the
  // decision threshold used (V1 parity: the group button reports exactly the
  // set its group machine counts) — falling back to discovery's file list
  // for decisions that predate attachmentCount.
  const count = decision.attachmentCount ?? files.length;
  const btn = createDownloadButton('post', { count, dark: isDark });
  btn.setAttribute(getInjectedAttr(), 'true');
  btn.setAttribute(getFileIdAttr(), decision.fileId);

  // Insert at the position specified by the decision
  insertAtPosition(btn, decision.targetElement, decision.insertionPoint);
  const { targetElement } = decision;
  const underFiles = decision.reasonCodes.includes('UNDER_FILES');
  const menu = underFiles
    ? findMenuBefore(targetElement)
    : (findMenu(targetElement) ?? findMenu(targetElement.closest('[data-stream-item-id]') ?? targetElement));
  if (!placeInHeader(btn, menu) && underFiles) btn.classList.add('cqd-under-files');
  recordPlaced(placed, decision.fileId, btn);

  return btn;
}

/**
 * The "Download post" button of a post. On a post's own page the button is in
 * the page header, outside the element that holds the files. Google keeps
 * earlier pages in the document, so the search stays in the same main part.
 */
export function findGroupButton(postEl: HTMLElement, postId: string): HTMLButtonElement | null {
  const selector = `[${getFileIdAttr()}="${safeCssEscape(`download-all:${postId}`)}"]`;
  const inside = postEl.querySelector<HTMLButtonElement>(selector);
  if (inside) return inside;
  const page = postEl.closest('main, [role="main"]') ?? document.body;
  return [...page.querySelectorAll<HTMLButtonElement>(selector)].find((btn) => !btn.closest(POST_ROOT_SELECTOR)) ?? null;
}

/**
 * Sync an already-placed Download All button with a FRESH decision count
 * (round-1 stale-count fix): data-cqd-group-count used to be written once at
 * render, and the placement engine's isAlreadyPlaced check blocks re-render,
 * so a post whose attachments changed kept the old count — the button label,
 * its aria/title, and the hotkey's eligibility all read it.
 *
 * Called from the engine's render seam (cleanupAndWirePosts) with the same
 * count the placement decision uses (countSingleButtonEligibleFiles), so the
 * label and eligibility stay truthful after every scan. Mirrors V1's
 * updateGroupState (src/download-all/refresh.ts): below the threshold the
 * group button is REMOVED; otherwise the count surfaces are rewritten.
 *
 * Never CREATES a button — the no-duplicates guarantee is untouched; a
 * removed group button returns only when placement emits a fresh decision.
 *
 * @param postEl - The post root to search for the group button
 * @param postId - The post id (button file id is `download-all:{postId}`)
 * @param count - The fresh decision count
 * @param minFilesForDownloadAll - The recipe's group threshold
 * @param deferVisuals - True while a group run is busy: the sub-text is
 *   owned by the run machine (progress / cancel affordance), so only the
 *   dataset is updated — the post-run reset restores the idle label from
 *   it. aria-label and title are never run-owned and stay truthful.
 * @param matchWithoutInjectedMarker - v3-base only. The student-work sidecar
 *   (cleanupStudentWorkFlags) strips data-cqd-injected from every element on
 *   each scan, so on those routes the button is found by its file-id seam
 *   alone. The default (false) keeps the exact pre-v3-base selector.
 */
export function syncDownloadAllCount(
  postEl: HTMLElement,
  postId: string,
  count: number,
  minFilesForDownloadAll: number,
  deferVisuals: boolean = false,
  matchWithoutInjectedMarker: boolean = false,
): void {
  const btn = findGroupButton(postEl, postId);
  if (!btn || !(matchWithoutInjectedMarker || btn.hasAttribute(getInjectedAttr()))) return;

  // V1 refresh parity: below the threshold the group button goes away.
  if (count < minFilesForDownloadAll) {
    btn.remove();
    return;
  }

  const recorded = Number(btn.getAttribute('data-cqd-group-count'));
  if (recorded === count) return;

  // The dataset is the hotkey's eligibility record AND the post-run reset's
  // label source — always kept fresh.
  btn.dataset.cqdGroupCount = String(count);
  if (!deferVisuals) setDownloadButtonState(btn, 'idle');
}

/**
 * Remove stale buttons from a post.
 *
 * Called when files are removed or when a post is re-scanned.
 * Removes any button whose file ID is not in the valid set.
 *
 * @param postEl - The post element to clean up
 * @param validFileIds - Set of canonical file IDs that should have buttons
 */
export function removeStaleButtons(
  postEl: HTMLElement,
  validFileIds: Set<string>,
): void {
  const allButtons = postEl.querySelectorAll<HTMLButtonElement>(
    `[${getInjectedAttr()}][${getFileIdAttr()}]`,
  );

  for (const btn of allButtons) {
    const fileId = btn.getAttribute(getFileIdAttr());
    if (fileId && !validFileIds.has(fileId)) {
      btn.remove();
    }
  }
}

/**
 * Remove ALL V2-injected buttons from the document or a subtree.
 *
 * Called on engine destroy or mode switch. Scoped to buttons carrying the
 * v2 file-id attribute (plus the retired `.cqd-v2-btn` marker) — V1's own
 * buttons share the `cqd-download-btn` class in shadow mode and must survive
 * a v2 teardown.
 */
export function removeAllV2Buttons(scope: HTMLElement | Document = document): void {
  const allButtons = scope.querySelectorAll<HTMLElement>(
    `[${getInjectedAttr()}][${getFileIdAttr()}], .cqd-v2-btn`,
  );
  for (const btn of allButtons) {
    btn.remove();
  }
}

// ============================================================================
// DELEGATED EVENT HANDLING
// ============================================================================

/** Set of post roots that already have delegated handlers */
const delegatedRoots = new WeakSet<HTMLElement>();

/**
 * Set up a delegated click handler on a post root.
 *
 * Instead of attaching click handlers to every button, we attach ONE handler
 * to the post root and use event delegation. When a v2 download button
 * (.cqd-download-btn / .cqd-download-all-btn) is clicked, we extract the file
 * data from the button's dataset and dispatch accordingly.
 *
 * @param postEl - The post element to set up delegation on
 * @param onSingleClick - Callback for single file download clicks
 * @param onDownloadAllClick - Callback for Download All clicks
 */
export function setupDelegatedClickHandler(
  postEl: HTMLElement,
  onSingleClick: (fileId: string, url: string, name: string, ext: string, button: HTMLButtonElement) => void,
  onDownloadAllClick: (postId: string, button: HTMLButtonElement) => void,
): void {
  // Skip if already set up (using WeakSet so cleanup is automatic via GC)
  if (delegatedRoots.has(postEl)) return;

  postEl.addEventListener('click', (e: Event) => {
    const target = e.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>(V2_BUTTON_SELECTOR);
    if (!button) return;

    // Prevent the click from propagating to Google's UI
    e.preventDefault();
    e.stopPropagation();

    const fileId = button.getAttribute(getFileIdAttr());
    if (!fileId) return;

    if (fileId.startsWith('download-all:')) {
      const postId = fileId.replace('download-all:', '');
      onDownloadAllClick(postId, button);
    } else {
      const url = button.dataset.cqdUrl || '';
      const name = button.dataset.cqdName || '';
      const ext = button.dataset.cqdExt || '';
      onSingleClick(fileId, url, name, ext, button);
    }
  });

  delegatedRoots.add(postEl);
}

// ============================================================================
// HELPERS — DOM insertion
// ============================================================================

/**
 * Insert an element at a specific position relative to a target.
 *
 * @param element - The element to insert
 * @param target - The reference element
 * @param position - Where to insert relative to target
 */
function insertAtPosition(
  element: HTMLElement,
  target: HTMLElement,
  position: PlacementDecision['insertionPoint'],
): void {
  // Plan U7: a button inside a link is invalid HTML; screen readers read it
  // as part of the link and a click can follow the link. When the slot is
  // inside a link, place the button right after that link instead.
  const host = position === 'append' || position === 'prepend' ? target : target.parentElement;
  const link = host?.closest('a');
  if (link && link.parentElement) {
    link.parentElement.insertBefore(element, link.nextSibling);
    return;
  }
  switch (position) {
    case 'append':
      target.appendChild(element);
      break;
    case 'prepend':
      target.insertBefore(element, target.firstChild);
      break;
    case 'before':
      target.parentElement?.insertBefore(element, target);
      break;
    case 'after':
      target.parentElement?.insertBefore(element, target.nextSibling);
      break;
  }
}
