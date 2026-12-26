import { subscribeToGlobalState } from './content/flags';
import { installReduceMotion } from './content/reduce-motion';
import { extractFileMeta } from './content/file-meta';
import { applyAttachmentName, isFolderLink, isSubmissionAttachment } from '../src/student_work/attachment-link';
import { createStudentWorkButton } from '../src/student_work/button';
import { settleOnCard } from '../src/ui/download-button/button';
import {
  extractAuthUserFromClassroomPath,
  buildDriveDownloadUrl,
  extractDriveIdFromClassroomUrl,
} from '../src/student_work/url-classifier';
import { registerButtonsInSubtree } from '../src/download-all/group-manager';
import { scheduleRefresh } from '../src/download-all/refresh';
import { getPageDomPort } from '../src/adapters/dom/mutation-observer-dom-port';
import { cleanupFlagArtifacts } from './content/cleanup-flag-artifacts';

const BY_STATUS_ROUTE_RE =
  /^\/(?:u\/\d+\/)?c\/[^/]+\/a\/[^/]+\/submissions\/by-status\/and-sort-name\/[^/]+\/[^/]+/;

const SCAN_DEBOUNCE_MS = 120;
const SIDE_CAR_ATTR = 'data-cqd-sw-bs-processed';
const DOWNLOAD_ALL_HOST_ATTR = 'data-cqd-sw-bs-host';
const DOWNLOAD_ALL_HEADER_ATTR = 'data-cqd-sw-bs-header';
const DOWNLOAD_ALL_GROUP_ID = 'cqd-sw-bs-host';
/**
 * Student Work production-note (2026-03):
 * 1) Random-file bug: broad/shared containers can map every button to one file.
 *    Guarded by per-card scoped Drive ID resolution + multi-file carrier skip.
 * 2) Stuck "Downloading…": Student Work buttons now depend on bundle-local
 *    status handling in src/student_work/button.ts (do not remove).
 * 3) Sidecar overlap: by-status owns this route; sidecar must stay isolated.
 */

let running = false;
// S10 3b: rides the shared page DomPort (one platform observer per page).
// The 2000ms rescan interval is deleted — mutation, scroll, and the debounced
// scan cover rescan duty.
let portUnsubscribe: (() => void) | null = null;
let pendingScanTimer: number | null = null;

function isByStatusRoute(pathname: string): boolean {
  return BY_STATUS_ROUTE_RE.test(pathname);
}

function getAuthUserParam(): string | null {
  try {
    const parsed = new URL(window.location.href);
    const queryAuthUser = parsed.searchParams.get('authuser');
    if (queryAuthUser && queryAuthUser.trim().length > 0) return queryAuthUser.trim();
    return extractAuthUserFromClassroomPath(parsed.pathname);
  } catch {
    return null;
  }
}

function hasLocalAttachmentMarker(container: HTMLElement): boolean {
  const anchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]'));
  return anchors.some((anchor) => isSubmissionAttachment(anchor)) ||
    container.hasAttribute('data-drive-id');
}

function countAttachmentMarkers(container: HTMLElement): number {
  let count = 0;

  if (container instanceof HTMLAnchorElement && container.href) {
    if (isSubmissionAttachment(container)) count += 1;
  }

  if (container.hasAttribute('data-drive-id') && hasLocalAttachmentMarker(container)) count += 1;

  const anchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]'));
  for (const anchor of anchors) {
    if (anchor.href && isSubmissionAttachment(anchor)) count += 1;
  }

  if (hasLocalAttachmentMarker(container)) {
    count += container.querySelectorAll('[data-drive-id]').length;
  }
  return count;
}

function findNearestAttachmentContainer(element: HTMLElement): HTMLElement {
  let current: HTMLElement | null = element;

  while (current && current !== document.body && current !== document.documentElement) {
    if (current.tagName.toLowerCase() === 'a') {
      current = current.parentElement;
      continue;
    }

    const markerCount = countAttachmentMarkers(current);
    if (markerCount >= 1) return current;
    current = current.parentElement;
  }

  return element.parentElement ?? element;
}

function resolveContainer(element: HTMLElement): HTMLElement {
  const candidates = [
    element,
    element.closest<HTMLElement>('div[jsaction*="x2MKlc"]'),
    element.closest<HTMLElement>('[data-submission-attachment-id]'),
    element.closest<HTMLElement>('[data-drive-id]'),
    element.closest<HTMLElement>('[data-item-id]'),
    element.closest<HTMLElement>('.nQ1Fvb'),
    element.closest<HTMLElement>('.ndfuHe'),
    element.closest<HTMLElement>('.KlRXdf'),
    element.closest<HTMLElement>('.luto0c'),
    element.closest<HTMLElement>('.gmNu1d'),
    element.closest<HTMLElement>('[data-stream-item-id]'),
    element.closest<HTMLElement>('[role="listitem"]'),
    element.parentElement,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    return findNearestAttachmentContainer(candidate);
  }

  return findNearestAttachmentContainer(element);
}

function getSourceUrlForButton(button: HTMLButtonElement): string {
  return (button.dataset.cqdSwSourceUrl || '').trim();
}

function hasButtonForAnchor(container: HTMLElement, anchor: HTMLAnchorElement): boolean {
  const buttons = container.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw-bs="true"]',
  );
  for (const button of buttons) {
    if (getSourceUrlForButton(button) === anchor.href) return true;
  }
  return false;
}

function hasButtonForSourceUrl(container: HTMLElement, sourceUrl: string): boolean {
  const buttons = container.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw-bs="true"]',
  );
  for (const button of buttons) {
    if (getSourceUrlForButton(button) === sourceUrl) return true;
  }
  return false;
}

function hasButtonForDriveId(container: HTMLElement, fileId: string): boolean {
  const buttons = container.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw-bs="true"]',
  );
  for (const button of buttons) {
    if ((button.dataset.cqdSwFileId || '').trim() === fileId) return true;
  }
  return false;
}

function cleanupLegacyButtons(root: ParentNode = document): void {
  const legacyButtons = root.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw="true"]:not([data-cqd-sw-bs="true"])',
  );
  legacyButtons.forEach((button) => button.remove());
}

function ensurePositionedContainer(element: HTMLElement): void {
  const computed = window.getComputedStyle(element);
  if (computed.position === 'static' || !computed.position) {
    element.style.position = 'relative';
  }
}

function resolveButtonHost(
  container: HTMLElement,
  anchor: HTMLAnchorElement | null,
): HTMLElement {
  if (anchor) {
    const card = anchor.closest<HTMLElement>(
      '.WkZsyc, [data-submission-attachment-id], div[jsaction*="x2MKlc"], [data-drive-id], [data-item-id]'
    );
    if (card && container.contains(card)) return card;
  }

  const fallbackCard = container.closest<HTMLElement>(
    '.WkZsyc, [data-submission-attachment-id], div[jsaction*="x2MKlc"], [data-item-id], [role="listitem"]',
  );
  if (fallbackCard) return fallbackCard;

  return container;
}

function deriveByStatusButtonFileKey(
  host: HTMLElement,
  sourceUrl: string,
  fallbackId?: string,
): string {
  const scopedId =
    host.getAttribute('data-submission-attachment-id') ||
    host.getAttribute('data-item-id') ||
    host.getAttribute('data-drive-id') ||
    fallbackId ||
    host.getAttribute('aria-label') ||
    '';
  return scopedId ? `${sourceUrl}::${scopedId}` : sourceUrl;
}

function collectScopedDriveIds(scope: ParentNode): string[] {
  const ids = new Set<string>();

  if (scope instanceof HTMLElement) {
    const ownId = scope.getAttribute('data-drive-id')?.trim() || '';
    if (ownId) ids.add(ownId);
  }

  const descendants = Array.from(scope.querySelectorAll<HTMLElement>('[data-drive-id]'));
  for (const element of descendants) {
    const id = element.getAttribute('data-drive-id')?.trim() || '';
    if (id) ids.add(id);
  }

  return Array.from(ids);
}

function resolveDriveIdForAnchor(anchor: HTMLAnchorElement, container: HTMLElement): string | null {
  const fromUrl = extractDriveIdFromClassroomUrl(anchor.href);
  if (fromUrl) return fromUrl;

  const anchorCarrier = anchor.closest<HTMLElement>('[data-drive-id]');
  if (anchorCarrier && container.contains(anchorCarrier)) {
    const anchorCarrierId = anchorCarrier.getAttribute('data-drive-id')?.trim() || '';
    if (anchorCarrierId) return anchorCarrierId;
  }

  const scopedCard = anchor.closest<HTMLElement>(
    '.WkZsyc, [data-submission-attachment-id], [data-item-id], div[jsaction*="x2MKlc"], [role="listitem"]',
  );
  if (scopedCard) {
    const scopedIds = collectScopedDriveIds(scopedCard);
    if (scopedIds.length === 1) return scopedIds[0];
  }

  const containerIds = collectScopedDriveIds(container);
  if (containerIds.length === 1) return containerIds[0];

  return null;
}

function placeButton(
  container: HTMLElement,
  anchor: HTMLAnchorElement | null,
  button: HTMLButtonElement,
): void {
  button.dataset.cqdSwBs = 'true';
  const host = resolveButtonHost(container, anchor);
  host.appendChild(button);
  settleOnCard(button);
}

function getAttachmentCards(root: ParentNode): HTMLElement[] {
  const cards = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter(isSubmissionAttachment)
    .map((anchor) => anchor.closest<HTMLElement>('.WkZsyc') ?? anchor.parentElement!);
  return [...new Set(cards)];
}

function findCommonAncestor(nodes: HTMLElement[]): HTMLElement | null {
  if (nodes.length === 0) return null;
  let current: HTMLElement | null = nodes[0];
  while (current) {
    if (nodes.every((node) => current && current.contains(node))) return current;
    current = current.parentElement;
  }
  return null;
}

function resolveDownloadAllHost(
  root: ParentNode,
): { host: HTMLElement; insertBefore: HTMLElement | null } | null {
  const cards = getAttachmentCards(root);
  const initialHost = findCommonAncestor(cards);
  if (!initialHost) return null;
  const host = expandHostForByStatusControls(initialHost, cards);
  const parent = cards[0].parentElement;
  return { host, insertBefore: cards.every((card) => card.parentElement === parent) ? parent : null };
}

function hasByStatusFolderControlBeforeCards(container: HTMLElement, cards: HTMLElement[]): boolean {
  const folderAnchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter((anchor) => isFolderLink(anchor));
  if (folderAnchors.length === 0) return false;
  if (cards.length === 0) return true;

  const firstCard = cards[0];
  return folderAnchors.some((anchor) => {
    if (!container.contains(anchor)) return false;
    if (anchor.contains(firstCard) || firstCard.contains(anchor)) return false;
    const rel = anchor.compareDocumentPosition(firstCard);
    return !!(rel & Node.DOCUMENT_POSITION_FOLLOWING);
  });
}

function expandHostForByStatusControls(initialHost: HTMLElement, cards: HTMLElement[]): HTMLElement {
  let current: HTMLElement | null = initialHost;
  while (current && current !== document.body && current !== document.documentElement) {
    if (hasByStatusFolderControlBeforeCards(current, cards)) {
      return current;
    }
    current = current.parentElement;
  }
  return initialHost;
}

function findByStatusControlsRow(host: HTMLElement): HTMLElement | null {
  const cards = getAttachmentCards(host);
  if (cards.length === 0) return null;

  const folderAnchors = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter((anchor) => isFolderLink(anchor));
  for (const anchor of folderAnchors) {
    let node: HTMLElement | null =
      anchor.closest<HTMLElement>('.pYTkkf-Bz112c-LgbsSe') ||
      anchor.parentElement;
    let fallback: HTMLElement | null = null;

    while (node && node !== host) {
      const containsCard = cards.some((card) => node?.contains(card));
      if (containsCard) {
        break;
      }
      fallback = node;
      node = node.parentElement;
    }

    if (fallback) {
      return fallback;
    }
  }

  return null;
}

function ensureDownloadAllHeader(
  host: HTMLElement,
  insertBefore: HTMLElement | null,
  controlsRow: HTMLElement | null,
): HTMLElement {
  const searchRoot = controlsRow || host;
  const existing = searchRoot.querySelector<HTMLElement>(`[${DOWNLOAD_ALL_HEADER_ATTR}="true"]`);
  if (existing) return existing;

  const header = document.createElement('div');
  header.dataset.cqdSwBsHeader = 'true';
  header.className = 'N5dSp';
  if (controlsRow) {
    ensurePositionedContainer(controlsRow);
    header.style.position = 'absolute';
    header.style.top = '50%';
    header.style.left = '50%';
    header.style.transform = 'translate(-50%, -50%)';
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'center';
    header.style.width = 'max-content';
    header.style.zIndex = '7';
    controlsRow.appendChild(header);
  } else {
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'center';
    header.style.width = '100%';
    header.style.margin = '4px 0 8px';

    if (insertBefore && insertBefore.parentElement === host) {
      host.insertBefore(header, insertBefore);
    } else {
      host.insertBefore(header, host.firstChild);
    }
  }
  return header;
}

function cleanupStaleByStatusDownloadAllHosts(activeHost: HTMLElement): void {
  const staleHosts = Array.from(
    document.querySelectorAll<HTMLElement>(`[${DOWNLOAD_ALL_HOST_ATTR}="true"]`),
  ).filter((host) => host !== activeHost);

  for (const staleHost of staleHosts) {
    staleHost.removeAttribute(DOWNLOAD_ALL_HOST_ATTR);
    if (staleHost.getAttribute('data-stream-item-id') === DOWNLOAD_ALL_GROUP_ID) {
      staleHost.removeAttribute('data-stream-item-id');
    }
    const staleHeader = staleHost.querySelector<HTMLElement>(`[${DOWNLOAD_ALL_HEADER_ATTR}="true"]`);
    if (staleHeader) staleHeader.remove();
    const staleButtons = staleHost.querySelectorAll<HTMLButtonElement>('.cqd-download-all-btn');
    staleButtons.forEach((button) => button.remove());
  }
}

function dedupeDownloadAllButtons(host: HTMLElement): void {
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.cqd-download-all-btn'));
  if (buttons.length <= 1) return;
  for (let i = 1; i < buttons.length; i += 1) {
    buttons[i].remove();
  }
}

function ensureDownloadAllForByStatus(root: ParentNode = document): void {
  const resolved = resolveDownloadAllHost(root);
  if (!resolved) return;
  const { host, insertBefore } = resolved;
  const controlsRow = findByStatusControlsRow(host);

  cleanupStaleByStatusDownloadAllHosts(host);
  host.setAttribute(DOWNLOAD_ALL_HOST_ATTR, 'true');
  if (!host.hasAttribute('data-stream-item-id')) {
    host.setAttribute('data-stream-item-id', DOWNLOAD_ALL_GROUP_ID);
  }

  ensureDownloadAllHeader(host, insertBefore, controlsRow);
  dedupeDownloadAllButtons(host);
  registerButtonsInSubtree(host);
  scheduleRefresh();
}

export function scanStudentWorkByStatus(root: ParentNode = document): void {
  if (!running) return;
  if (!isByStatusRoute(window.location.pathname)) return;

  cleanupLegacyButtons(root);
  cleanupFlagArtifacts(document);

  const anchors = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'));
  const authUser = getAuthUserParam();
  for (const anchor of anchors) {
    if (!anchor.href) continue;
    if (!isSubmissionAttachment(anchor)) continue;
    const container = resolveContainer(anchor);
    if (!container) continue;

    const resolvedDriveId = resolveDriveIdForAnchor(anchor, container);
    const sourceUrl = resolvedDriveId
      ? buildDriveDownloadUrl(resolvedDriveId, authUser)
      : anchor.href;
    // The button sits on the card, which can be outside of the attachment's own box.
    const host = resolveButtonHost(container, anchor);
    const hasButton = resolvedDriveId
      ? (hasButtonForDriveId(host, resolvedDriveId) || hasButtonForSourceUrl(host, sourceUrl))
      : (hasButtonForAnchor(host, anchor) || hasButtonForSourceUrl(host, sourceUrl));

    if (anchor.getAttribute(SIDE_CAR_ATTR) === 'true') {
      if (hasButton) continue;
      anchor.removeAttribute(SIDE_CAR_ATTR);
    }
    if (hasButton) {
      anchor.setAttribute(SIDE_CAR_ATTR, 'true');
      continue;
    }

    const fileMeta = extractFileMeta(container, sourceUrl);
    applyAttachmentName(fileMeta, anchor);
    const button = createStudentWorkButton(sourceUrl, fileMeta);
    button.dataset.cqdSwSourceUrl = sourceUrl;
    button.dataset.cqdSwOriginalSourceUrl = anchor.href;
    if (resolvedDriveId) button.dataset.cqdSwFileId = resolvedDriveId;
    button.dataset.cqdName = sourceUrl;
    button.dataset.cqdFileKey = deriveByStatusButtonFileKey(host, sourceUrl, resolvedDriveId || undefined);
    placeButton(container, anchor, button);

    anchor.setAttribute(SIDE_CAR_ATTR, 'true');
  }

  const driveIdElements = Array.from(root.querySelectorAll<HTMLElement>('[data-drive-id]'));
  for (const element of driveIdElements) {
    const fileId = element.getAttribute('data-drive-id')?.trim();
    if (!fileId) continue;
    if (collectScopedDriveIds(element).length > 1) {
      element.setAttribute(SIDE_CAR_ATTR, 'true');
      continue;
    }
    if (!hasLocalAttachmentMarker(element)) {
      element.setAttribute(SIDE_CAR_ATTR, 'true');
      continue;
    }

    const container = resolveContainer(element);
    if (!container) continue;
    const host = resolveButtonHost(container, null);
    const hasButton = hasButtonForDriveId(container, fileId) || hasButtonForDriveId(host, fileId);
    if (element.getAttribute(SIDE_CAR_ATTR) === 'true') {
      if (hasButton) continue;
      element.removeAttribute(SIDE_CAR_ATTR);
    }
    if (hasButton) {
      element.setAttribute(SIDE_CAR_ATTR, 'true');
      continue;
    }

    const downloadUrl = buildDriveDownloadUrl(fileId, getAuthUserParam());
    const fileMeta = extractFileMeta(host, downloadUrl);
    const button = createStudentWorkButton(downloadUrl, fileMeta);
    button.dataset.cqdSwSourceUrl = downloadUrl;
    button.dataset.cqdSwFileId = fileId;
    button.dataset.cqdName = downloadUrl;
    button.dataset.cqdFileKey = deriveByStatusButtonFileKey(host, downloadUrl, fileId);
    placeButton(host, null, button);

    element.setAttribute(SIDE_CAR_ATTR, 'true');
  }

  ensureDownloadAllForByStatus(document);
}

export function setStudentWorkByStatusRunningForTest(value: boolean): void {
  running = value;
}

export function resetStudentWorkByStatusForTest(): void {
  running = false;
  clearPendingScan();
  if (portUnsubscribe) {
    portUnsubscribe();
    portUnsubscribe = null;
  }

  const sidecarButtons = document.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw-bs="true"]',
  );
  sidecarButtons.forEach((button) => button.remove());

  const processedMarkers = document.querySelectorAll<HTMLElement>(`[${SIDE_CAR_ATTR}="true"]`);
  processedMarkers.forEach((element) => element.removeAttribute(SIDE_CAR_ATTR));
}

function clearPendingScan(): void {
  if (pendingScanTimer != null) {
    window.clearTimeout(pendingScanTimer);
    pendingScanTimer = null;
  }
}

function scheduleScan(): void {
  clearPendingScan();
  pendingScanTimer = window.setTimeout(() => {
    pendingScanTimer = null;
    scanStudentWorkByStatus(document);
  }, SCAN_DEBOUNCE_MS);
}

function startSidecar(): void {
  if (running) return;
  running = true;

  // z57 tail: scoped sheet — the full V1 sheet would restyle V2's own
  // .cqd-download-btn buttons (shared markup contract) and make neighbors
  // intercept each other's clicks.
  installReduceMotion();
  scanStudentWorkByStatus(document);

  portUnsubscribe = getPageDomPort().observe(
    {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href', 'class', SIDE_CAR_ATTR],
    },
    (mutations) => {
      if (!running) return;
      let shouldScan = false;

      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          shouldScan = true;
          for (const node of mutation.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            scanStudentWorkByStatus(node);
          }
        } else if (mutation.type === 'attributes') {
          shouldScan = true;
        }
      }

      if (shouldScan) {
        scheduleScan();
      }
    },
  );

  window.addEventListener('scroll', scheduleScan, { passive: true });
}

function stopSidecar(): void {
  if (!running) return;
  running = false;

  clearPendingScan();

  if (portUnsubscribe) {
    portUnsubscribe();
    portUnsubscribe = null;
  }

  window.removeEventListener('scroll', scheduleScan);

  const sidecarButtons = document.querySelectorAll<HTMLButtonElement>(
    '.cqd-download-btn[data-cqd-sw-bs="true"]',
  );
  sidecarButtons.forEach((button) => button.remove());

  const processedMarkers = document.querySelectorAll<HTMLElement>(`[${SIDE_CAR_ATTR}="true"]`);
  processedMarkers.forEach((element) => element.removeAttribute(SIDE_CAR_ATTR));
}

export default defineContentScript({
  matches: ['https://classroom.google.com/*'],
  runAt: 'document_idle',
  main() {
    // z57 tail: this is a DOWNLOAD-FEATURE stack (it injects the row
    // download buttons into Student Work submissions), not V1 detection —
    // it must run in EVERY engine mode; v2 renders no row buttons of its
    // own on submissions routes. The S10 mode gate wrongly silenced it in
    // v2, so it is NOT gated. The global enabled flag behaves exactly as
    // before, and a live cqdV2Mode flip is a no-op for this stack.
    subscribeToGlobalState(startSidecar, stopSidecar);
  },
});
