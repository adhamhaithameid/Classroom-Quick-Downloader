/**
 * The one HTML escaper for every server-rendered page (dashboard, login,
 * website console, release notes). Escapes the five characters that can
 * break out of text or a quoted attribute. tests/xss-prevention.test.ts
 * tests this exact function, not a copy.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
