/**
 * XSS prevention: tests the production escaper (src/html-escape.ts) that
 * every server-rendered page imports, and the pages that use it. This
 * replaces an older test that checked a local copy of the function.
 */
import { describe, expect, it } from "vitest";
import { escapeHtml } from "../src/html-escape";
import { renderLoginPage } from "../src/dashboard/login";
import { renderWebsiteConsole } from "../src/dashboard/websiteConsole";

const ATTACKS = [
  '<script>alert("xss")</script>',
  '<img src=x onerror="alert(1)">',
  '" onmouseover="alert(1)',
  "' onfocus='alert(1)",
  '<svg onload="alert(1)">',
  "<<script>script>alert(1)<</script>/script>",
  '"><img src=x onerror="alert(1)">',
  "</textarea><script>alert(1)</script>",
];

describe("escapeHtml (production)", () => {
  it("encodes the five HTML-significant characters", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });

  it("encodes & first, so entities are not double-decoded", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });

  it("leaves plain text alone and handles non-strings", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
    expect(escapeHtml("")).toBe("");
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(123)).toBe("123");
  });

  it.each(ATTACKS)("neutralizes %s", (attack) => {
    const out = escapeHtml(attack);
    expect(out).not.toMatch(/[<>"']/);
  });

  it("output never holds a raw special character (seeded fuzz)", () => {
    // Small deterministic generator: no flaky runs, no extra dependency.
    let seed = 0x2f6b;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    const alphabet = `<>&"'/=abc \u0000\u2028é😀`;
    for (let run = 0; run < 2000; run += 1) {
      let s = "";
      const len = next() % 40;
      for (let i = 0; i < len; i += 1) s += [...alphabet][next() % [...alphabet].length];
      const out = escapeHtml(s);
      expect(out).not.toMatch(/[<>"']/);
      // Round trip: decoding the five entities gives the input back.
      const decoded = out
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'")
        .replaceAll("&amp;", "&");
      expect(decoded).toBe(s);
    }
  });
});

describe("rendered pages escape untrusted input", () => {
  it.each(ATTACKS)("login page error message: %s", (attack) => {
    const html = renderLoginPage(attack);
    expect(html).toContain(escapeHtml(attack));
    expect(html).not.toContain(attack);
  });

  it("website console nonce cannot break out of its attribute", () => {
    const html = renderWebsiteConsole('x" onload="alert(1)');
    expect(html).not.toContain('onload="alert(1)"');
    expect(html).toContain('nonce="x&quot; onload=&quot;alert(1)"');
  });
});
