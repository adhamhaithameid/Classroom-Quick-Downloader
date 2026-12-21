import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

// Guard: every asset response served through the Cloudflare Pages worker
// carries the security headers. Redirects are exempt (browsers ignore
// response headers on 301/308 hops to the canonical host).
const workerSource = readFileSync(new URL('../../static/_worker.js', import.meta.url), 'utf8');

// The worker is an ES module with a default fetch handler plus the exported
// CSP builder; import it directly so the tests exercise the real hashing.
const workerModuleUrl = new URL('../../static/_worker.js', import.meta.url).href;

async function loadWorkerModule() {
  return import(workerModuleUrl);
}

// The browser's CSP source expression hashes the exact bytes between
// <script> and </script>; mirror that with node's crypto for assertions.
function expectedSource(body: string): string {
  const digest = createHash('sha256').update(body, 'utf8').digest('base64');
  // CSP hash sources are single-quoted per the grammar.
  return `'sha256-${digest}'`;
}

describe('Cloudflare worker security headers', () => {
  it('sets Strict-Transport-Security on asset responses', () => {
    expect(workerSource).toContain("'strict-transport-security'");
  });

  it('sets X-Content-Type-Options: nosniff on asset responses', () => {
    expect(workerSource).toContain("'x-content-type-options'");
    expect(workerSource).toContain('nosniff');
  });

  it('sets Referrer-Policy on asset responses', () => {
    expect(workerSource).toContain("'referrer-policy'");
  });

  it('sets Permissions-Policy on asset responses', () => {
    expect(workerSource).toContain("'permissions-policy'");
  });

  it('sets X-Frame-Options: DENY on asset responses', () => {
    expect(workerSource).toContain("'x-frame-options'");
    expect(workerSource).toContain('DENY');
  });

  it('applies the headers to the asset fetch response, not only redirects', () => {
    expect(workerSource).toMatch(/const asset = await env\.ASSETS\.fetch\(request\)/);
    expect(workerSource).toMatch(/return withContentSecurityPolicy\(request, asset\)/);
  });

  it('builds a script-src covering every executable inline script', async () => {
    const { buildContentSecurityPolicy } = await loadWorkerModule();
    const classic = "document.documentElement.classList.add('js');";
    const moduleScript = 'const x = 1;';
    const html = [
      '<html><head>',
      `<script>${classic}</script>`,
      `<script type="module">${moduleScript}</script>`,
      '<script type="application/ld+json">{"evil":"ignored"}</script>',
      '<script src="/external.js"></script>',
      '</head></html>'
    ].join('');

    const csp = await buildContentSecurityPolicy(html);

    expect(csp).toContain(`script-src 'self'`);
    expect(csp).toContain(expectedSource(classic));
    expect(csp).toContain(expectedSource(moduleScript));
    // Non-executable and external scripts must not become hash sources.
    expect(csp).not.toContain(expectedSource('{"evil":"ignored"}'));
    const scriptSrc = csp.split(';').find((directive: string) => directive.includes('script-src'));
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain("unsafe-eval");
  });

  it('allows the Cloudflare Web Analytics beacon in script-src', async () => {
    // Cloudflare injects <script src="https://static.cloudflareinsights.com/…">
    // into every HTML response at the edge. A script-src without that host
    // makes the browser block the beacon on every route (found by the
    // 2026-11-18 website smoke crawl: 23/23 routes logged the block).
    const { buildContentSecurityPolicy } = await loadWorkerModule();
    const csp = await buildContentSecurityPolicy('<html><body>x</body></html>');

    const scriptSrc = csp.split(';').find((directive: string) => directive.includes('script-src'));
    expect(scriptSrc).toContain('https://static.cloudflareinsights.com');
  });

  it('keeps strict baseline directives in every generated policy', async () => {
    const { buildContentSecurityPolicy } = await loadWorkerModule();
    const csp = await buildContentSecurityPolicy('<html><body>no scripts</body></html>');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).toContain('https://fonts.googleapis.com');
    expect(csp).toContain('https://fonts.gstatic.com');
    expect(csp).toContain('https://cqd-analytics.adhamhaithameid.workers.dev');
  });

  it('hashes the two app.html inline scripts the way the browser will', async () => {
    const { buildContentSecurityPolicy } = await loadWorkerModule();
    const appHtml = readFileSync(new URL('../../src/app.html', import.meta.url), 'utf8');
    const csp = await buildContentSecurityPolicy(appHtml);

    const inlineBodies = [...appHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script[^>]*>/gi)].map((m) => m[1]);
    expect(inlineBodies.length).toBeGreaterThanOrEqual(2);
    for (const body of inlineBodies) {
      expect(csp).toContain(expectedSource(body));
    }
  });

  it('treats junk-bearing script end tags as end tags, like the browser', async () => {
    const { buildContentSecurityPolicy } = await loadWorkerModule();
    const html = '<html><head>'
      + '<script>doThing("<b>");</script >'
      + '<script>other();</script\t\n junk attr>'
      + '<script>third();</script></head></html>';
    const csp = await buildContentSecurityPolicy(html);
    expect(csp).toContain(expectedSource('doThing("<b>");'));
    expect(csp).toContain(expectedSource('other();'));
    expect(csp).toContain(expectedSource('third();'));
  });
});

// Guard: /overview and /landing2 are duplicates of the home page. They must
// leave with a permanent redirect to `/` instead of serving a noindex page
// with a cross-URL canonical, so Search Console stops listing them as
// "Excluded by noindex tag" and the home page keeps all the signals.
describe('Cloudflare worker duplicate home redirects', () => {
  const ORIGIN = 'https://classroom-quick-downloader.adhamhaithameid.is-a.dev';
  const env = {
    ASSETS: {
      fetch: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    }
  };

  for (const path of ['/overview', '/overview/', '/landing2', '/landing2/']) {
    it(`redirects ${path} to / with a 301`, async () => {
      const { default: worker } = await loadWorkerModule();
      const response = await worker.fetch(new Request(`${ORIGIN}${path}?ref=x`), env);
      expect(response.status).toBe(301);
      expect(response.headers.get('location')).toBe(`${ORIGIN}/?ref=x`);
    });
  }

  it('does not redirect the editor or the home page', async () => {
    const { default: worker } = await loadWorkerModule();
    for (const path of ['/', '/overview-editor']) {
      const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
      expect(response.status).toBe(200);
    }
  });

  it('caches hashed /_app/immutable/ assets for a year, other paths stay revalidated', async () => {
    const { default: worker } = await loadWorkerModule();
    const jsEnv = {
      ASSETS: {
        fetch: async () =>
          new Response('x', {
            headers: { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=0, must-revalidate' }
          })
      }
    };
    const hashed = await worker.fetch(new Request(`${ORIGIN}/_app/immutable/chunks/abc.js`), jsEnv);
    expect(hashed.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(hashed.headers.get('x-content-type-options')).toBe('nosniff');
    const plain = await worker.fetch(new Request(`${ORIGIN}/_app/version.json`), jsEnv);
    expect(plain.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
  });

  it('ships a static _headers fallback for when the worker does not run', () => {
    const fallback = readFileSync(new URL('../../static/_headers', import.meta.url), 'utf8');
    for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options: DENY', 'Referrer-Policy', 'Permissions-Policy']) {
      expect(fallback).toContain(name);
    }
  });

  it('answers 404 for the email template previews, never the page', async () => {
    const { default: worker } = await loadWorkerModule();
    const seen: string[] = [];
    const notFoundEnv = {
      ASSETS: {
        fetch: async (req: Request) => {
          seen.push(new URL(req.url).pathname);
          return new Response('<html>not found</html>', { headers: { 'content-type': 'text/html' } });
        }
      }
    };
    for (const path of ['/emails', '/emails/', '/emails2', '/emails2/']) {
      const response = await worker.fetch(new Request(`${ORIGIN}${path}`), notFoundEnv);
      expect(response.status).toBe(404);
      expect(response.headers.get('x-frame-options')).toBe('DENY');
    }
    expect(seen.every((p) => p === '/404.html')).toBe(true);
  });
});
