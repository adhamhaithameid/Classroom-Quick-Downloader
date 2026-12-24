/**
 * Classroom driver — runs the REAL v2 renderers against a real captured
 * fixture page inside an iframe.
 *
 * Honesty rules kept here:
 * - Styles come from the REAL injectors (injectStyles / injectButtonSheet /
 *   injectFlagStyles), called on this document and then copied verbatim
 *   into the iframe head. The copied bytes are exactly what production
 *   injects (renderSharedButtonSheet substitution included).
 * - Buttons and badges come from the REAL renderButton /
 *   renderDownloadAllButton / renderFlagBadge with fixture decisions.
 * - State forcing uses the REAL setButtonStateV2 machine.
 * - The one glue addition: body[data-cqd-dir] on the IFRAME mirrors the
 *   production applyDirection output (that helper writes the parent body).
 */

import type { FlagDecision, PlacementDecision, ViewKind } from '../../../extension/src/engines/types';
import { injectStyles } from '../../../extension/entrypoints/content/styles';
import { BUTTON_SHEET_ID, injectButtonSheet } from '../../../extension/src/ui/download-button/sheet';
import {
  renderButton,
  renderDownloadAllButton,
} from '../../../extension/src/v2/render/button-renderer';
import { setDownloadButtonState, type ButtonState } from '../../../extension/src/ui/download-button/button';
import { renderFlagBadge } from '../../../extension/src/v2/render/flag-renderer';
import { injectFlagStyles, removeFlagStyles } from '../../../extension/src/v2/render/flag-styles';
import type { ScannedFile } from '../../../extension/src/v2/model/dom-scanner';
import { ensureCopyrightReminderAcknowledged } from '../../../extension/src/v2/render/copyright-reminder';
import type { ClassroomPage } from './pages';

export { wrapPageHtml } from './page-html';

export type FlagVerdict = 'none' | 'comment' | 'edited' | 'both';

export interface DriverOptions {
  flagVerdict: FlagVerdict;
  flagCommentCount: number;
  renderButtons: boolean;
  renderDownloadAll: boolean;
  legacyV1Sheet: boolean;
}

export const DEFAULT_DRIVER_OPTIONS: DriverOptions = {
  flagVerdict: 'none',
  flagCommentCount: 5,
  renderButtons: false,
  renderDownloadAll: false,
  legacyV1Sheet: false,
};

function styleId(id: string): string {
  return `sim-${id}`;
}

/** Call the REAL injectors here, then copy the injected sheets into the iframe. */
export function injectRealStylesInto(iframeDoc: Document, legacyV1Sheet: boolean): void {
  const head = iframeDoc.head ?? iframeDoc.documentElement;
  if (legacyV1Sheet) {
    injectStyles(); // V1 flag sheet, id cqd-style
    copySheet(iframeDoc, head, 'cqd-style');
  } else {
    iframeDoc.getElementById(styleId('cqd-style'))?.remove();
  }
  injectButtonSheet();
  copySheet(iframeDoc, head, BUTTON_SHEET_ID);
  injectFlagStyles(); // V2_FLAG_CSS, id cqd-v2-flag-styles
  copySheet(iframeDoc, head, 'cqd-v2-flag-styles');
}

/** Restore the pre-simulator document (style nodes back out of this doc). */
export function removeSimulatorStyles(): void {
  removeFlagStyles();
  document.getElementById('cqd-style')?.remove();
  document.getElementById(BUTTON_SHEET_ID)?.remove();
}

function copySheet(iframeDoc: Document, head: HTMLElement, sourceId: string): void {
  const targetId = styleId(sourceId);
  iframeDoc.getElementById(targetId)?.remove();
  const source = document.getElementById(sourceId);
  if (!source) return;
  const style = iframeDoc.createElement('style');
  style.id = targetId;
  style.textContent = source.textContent;
  head.appendChild(style);
}

/** Outermost post roots — the same skip rules capture-fixtures.ts applies. */
export function findPosts(iframeDoc: Document): HTMLElement[] {
  const all = Array.from(iframeDoc.querySelectorAll<HTMLElement>('[data-stream-item-id]'));
  return all.filter((el) => {
    if (el.hasAttribute('data-role')) return false;
    if (el.getAttribute('jscontroller') === 'h38nBf') return false;
    const parent = el.parentElement?.closest('[data-stream-item-id]');
    return !parent;
  });
}

export function findAttachmentAnchors(iframeDoc: Document): HTMLAnchorElement[] {
  // Mirror production discovery: attachment cards (aria-labelled) and
  // data-drive-id hosts are downloadable; in-body links are not.
  const anchors = Array.from(
    iframeDoc.querySelectorAll<HTMLAnchorElement>(
      'a[aria-label^="Attachment"], [data-drive-id] a',
    ),
  );
  const seen = new Set<HTMLAnchorElement>();
  return anchors.filter((anchor) => {
    if (seen.has(anchor)) return false;
    seen.add(anchor);
    return true;
  });
}

function fileFromAnchor(anchor: HTMLAnchorElement, index: number): ScannedFile {
  const label = anchor.getAttribute('aria-label') ?? '';
  const fallbackName = (anchor.textContent ?? '').trim() || 'attachment';
  const name = label.replace(/^Attachment:\s*[A-Za-z]+:\s*/, '') || fallbackName;
  const extMatch = /\.([a-z0-9]{1,6})\s*$/i.exec(name);
  return {
    canonicalId: `fixture-file-${index}`,
    element: anchor,
    idSource: 'url-parse',
    name,
    ext: extMatch?.[1]?.toLowerCase() ?? 'pdf',
    downloadUrl: anchor.href,
  };
}

export function renderButtonsIn(
  iframeDoc: Document,
  options: Pick<DriverOptions, 'renderButtons' | 'renderDownloadAll'>,
): HTMLButtonElement[] {
  const anchors = findAttachmentAnchors(iframeDoc);
  const files: ScannedFile[] = [];
  const rendered: HTMLButtonElement[] = [];

  anchors.forEach((anchor, index) => {
    const file = fileFromAnchor(anchor, index);
    files.push(file);
    if (!options.renderButtons) return;
    const decision: PlacementDecision = {
      fileId: file.canonicalId,
      targetElement: anchor,
      insertionPoint: 'append',
      anchorSelector: 'a',
      confidence: 1,
      reasonCodes: ['SIMULATOR_FIXTURE'],
      fallbackUsed: false,
    };
    const button = renderButton(decision, file, false);
    if (button) rendered.push(button);
  });

  if (options.renderDownloadAll) {
    for (const post of findPosts(iframeDoc)) {
      const postId = post.getAttribute('data-stream-item-id') ?? 'fixture-post';
      const header = post.querySelector('header') ?? post.firstElementChild;
      if (!header) continue;
      const decision: PlacementDecision = {
        fileId: `download-all:${postId}`,
        targetElement: header as HTMLElement,
        insertionPoint: 'before',
        anchorSelector: 'header',
        confidence: 1,
        reasonCodes: ['DOWNLOAD_ALL_BUTTON', 'SIMULATOR_FIXTURE'],
        fallbackUsed: false,
        attachmentCount: files.length,
      };
      const button = renderDownloadAllButton(decision, files, false);
      if (button) rendered.push(button);
    }
  }

  return rendered;
}

export function renderFlagVerdictIn(iframeDoc: Document, options: DriverOptions): void {
  for (const post of findPosts(iframeDoc)) {
    const postId = post.getAttribute('data-stream-item-id') ?? 'fixture-post';
    const decision: FlagDecision = {
      postId,
      commentScore:
        options.flagVerdict === 'comment' || options.flagVerdict === 'both' ? 0.9 : 0,
      editedScore:
        options.flagVerdict === 'edited' || options.flagVerdict === 'both' ? 0.9 : 0,
      commentCount:
        options.flagVerdict === 'comment' || options.flagVerdict === 'both'
          ? options.flagCommentCount
          : null,
      editedDiff:
        options.flagVerdict === 'edited' || options.flagVerdict === 'both'
          ? 'Edited Mar 10'
          : null,
      exclusionPenalties: [],
      finalVerdict: options.flagVerdict,
      confidence: 'high',
      trace: {
        postId,
        timestamp: Date.now(),
        viewKind: 'stream' as ViewKind,
        layers: [],
        exclusions: [],
        finalScore: 0.9,
        duration_ms: 0,
      },
    };
    renderFlagBadge(decision, post);
    // Mirror production's applyDirection output on the iframe body: the real
    // helper writes the PARENT document, so the simulator applies the same
    // attribute the badge CSS reads.
    const docDir = iframeDoc.documentElement?.dir || iframeDoc.body?.dir;
    iframeDoc.body?.setAttribute('data-cqd-dir', docDir === 'rtl' ? 'rtl' : 'ltr');
  }
}

export function forceButtonState(
  iframeDoc: Document,
  state: ButtonState,
  message?: string,
): void {
  const buttons = iframeDoc.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-injected]',
  );
  for (const button of buttons) {
    setDownloadButtonState(button, state, { message });
  }
}

export function forceGroupProgress(iframeDoc: Document, progressPercent: number): void {
  const buttons = iframeDoc.querySelectorAll<HTMLButtonElement>('.cqd-download-all-btn');
  for (const button of buttons) {
    setDownloadButtonState(button, 'loading', { done: Math.max(0, Math.min(100, progressPercent)), total: 100 });
  }
}

export function clearGroupProgress(iframeDoc: Document): void {
  const buttons = iframeDoc.querySelectorAll<HTMLButtonElement>('.cqd-download-all-btn');
  for (const button of buttons) {
    setDownloadButtonState(button, 'idle');
  }
}

/** The REAL copyright gate (legal round 2 surface 04): dialog + persistence. */
export async function runCopyrightGate(iframeDoc: Document): Promise<boolean> {
  const anchor = findPosts(iframeDoc)[0] ?? iframeDoc.body;
  return ensureCopyrightReminderAcknowledged(anchor);
}
