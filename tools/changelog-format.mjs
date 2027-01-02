// The heading of a changelog entry, shared by the generator, the check and the release notes.
// "## v1.9.35" or "## v1.9.34 (part of 1.9.35)" or "## v1.8.9.1 (part of 1.8.9, 2026-09-29)"
export const HEADING = /^##\s+v?(\d+(?:\.\d+){1,3})(?:\s+\(part of (\d+(?:\.\d+){2})(?:, (\d{4}-\d{2}-\d{2}))?\))?\s*$/i;

/** The one place that says what a split entry is. */
export const partMarker = (parent) => `Part of ${parent}. Not a separate store release.`;
