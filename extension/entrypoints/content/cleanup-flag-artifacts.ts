/**
 * The one stale-flag cleanup both student-work stacks call (beads co2e,
 * sqa9.8.7). CQD download buttons own data-cqd-injected: stale-button
 * cleanup, deep validation and the Download All count select them by it,
 * so the marker is stripped only from flag artifacts this cleanup owns.
 */

const FLAG_ARTIFACT_SELECTOR = [
  '.cqd-flag',
  '.cqd-comment-badge',
  '.cqd-edited-badge',
  '.cqd-both-badge',
  '.cqd-overlay-container',
  '.cqd-v2-flag',
  '.cqd-v2-overlay',
].join(',');

const FLAG_ARTIFACT_ATTRS = [
  'data-cqd-v2-flag',
  'data-cqd-v2-flag-verdict',
  'data-cqd-v2-flag-click',
  'data-cqd-injected',
  'data-cqd-comments-processed',
  'data-cqd-edited-processed',
  'data-cqd-comment-count',
  'data-cqd-edit-diff',
  'data-cqd-edit-tooltip',
  'data-cqd-edit-processed',
  'data-cqd-processed',
];

const MARKER_OWNERS = '.cqd-download-btn, .cqd-download-all-btn';

export function cleanupFlagArtifacts(root: ParentNode = document): void {
  const artifacts = root.querySelectorAll<HTMLElement>(FLAG_ARTIFACT_SELECTOR);
  artifacts.forEach((node) => node.remove());

  const maybeFlagged = root.querySelectorAll<HTMLElement>(
    `[${FLAG_ARTIFACT_ATTRS.join('], [')}]`,
  );
  for (const element of maybeFlagged) {
    const ownsMarker = element.matches(MARKER_OWNERS);
    for (const attr of FLAG_ARTIFACT_ATTRS) {
      if (attr === 'data-cqd-injected' && ownsMarker) continue;
      if (element.hasAttribute(attr)) {
        element.removeAttribute(attr);
      }
    }
  }
}
