/**
 * sign-extension-tool.test.ts — drives tools/sign-extension.mjs as a child
 * process against a local node:http stub of the AMO API v5 (AMO_BASE_URL).
 *
 * bd ktko: a staging POST failing with HTTP 403 ("Please read and accept
 * our Firefox Add-on Distribution Agreement…") used to exit with
 * "inspect the response below" while printing no status and no body.
 * These tests pin the failure-output contract and keep the success path
 * covered against a real server round-trip.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tools/sign-extension.mjs');
const ISSUER = 'test-issuer';
const SECRET = 'unit-test-secret-DO-NOT-PRINT';
const AGREEMENT_BODY = JSON.stringify({
  detail:
    'Please read and accept our Firefox Add-on Distribution Agreement at ' +
    'https://addons.mozilla.org/developers/addon-agreement/ before uploading or updating add-ons.',
});
const XPI_PAYLOAD = Buffer.from('PK\x03\x04 stub add-on package for the sign tool test');

type Route = (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void;

/** Minimal zip-like fixture; the tool only forwards the bytes. */
function makeXpiFixture(dir: string): string {
  const p = path.join(dir, 'fake-1.2.3-firefox.zip');
  fs.writeFileSync(p, XPI_PAYLOAD);
  return p;
}

function json(res: http.ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}

function bytes(res: http.ServerResponse, status: number, payload: Buffer): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/octet-stream');
  res.end(payload);
}

describe('tools/sign-extension.mjs against a stub AMO', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  let xpiPath = '';
  let routes: Record<string, Route>;

  const defaultRoutes: Record<string, Route> = {
    // POST /api/v5/addons/upload/ — staging upload
    'POST /api/v5/addons/upload/': (_req, res) => json(res, 500, { error: 'no route configured' }),
    // GET /api/v5/addons/addon/<id>/ — public addon probe
    'GET_PROBE': (_req, res) => json(res, 404, { detail: 'Not found.' }),
    // GET /api/v5/addons/upload/<uuid>/ — staging validation poll
    'GET_POLL': (_req, res) => json(res, 404, { detail: 'Not found.' }),
    // POST/GET under /api/v5/addons/addon/<id>/versions — version create/poll
    'GET_VERSION': (_req, res) => json(res, 404, { detail: 'Not found.' }),
    'POST_VERSIONS': (_req, res) => json(res, 404, { detail: 'Not found.' }),
    'GET_FILE': (_req, res) => bytes(res, 404, Buffer.from('')),
  };

  function routeKey(method: string, url: string): string {
    if (url === '/api/v5/addons/upload/') return 'POST /api/v5/addons/upload/';
    if (/^\/api\/v5\/addons\/addon\/[^/]+\/versions\/[^/]+\/$/.test(url)) return 'GET_VERSION';
    if (/^\/api\/v5\/addons\/addon\/[^/]+\/versions\/$/.test(url) && method === 'POST') {
      return 'POST_VERSIONS';
    }
    if (/^\/api\/v5\/addons\/addon\/[^/]+\/versions\/$/.test(url)) return 'GET_VERSION';
    if (/^\/api\/v5\/addons\/upload\/[^/]+\/$/.test(url)) return 'GET_POLL';
    if (/^\/api\/v5\/addons\/addon\/[^/]+\/$/.test(url) && method === 'GET') return 'GET_PROBE';
    if (url === '/signed-download.xpi') return 'GET_FILE';
    return 'UNMATCHED';
  }

  beforeEach(async () => {
    routes = { ...defaultRoutes };
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const key = routeKey(req.method ?? 'GET', req.url ?? '');
        const handler = routes[key] ?? ((_r1, r2) => json(r2, 404, { detail: `stub: unhandled ${req.method} ${req.url}` }));
        handler(req, res, body);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-extension-test-'));
    xpiPath = makeXpiFixture(tmpDir);
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function runTool(extraEnv: Record<string, string> = {}, timeoutMs = 20000) {
    const env = {
      ...process.env,
      AMO_JWT_ISSUER: ISSUER,
      AMO_JWT_SECRET: SECRET,
      AMO_BASE_URL: baseUrl,
      AMO_XPI_PATH: xpiPath,
      AMO_POLL_TIMEOUT_MS: '8000',
      ...extraEnv,
    };
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      let child: ChildProcess;
      const stdout: string[] = [];
      const stderr: string[] = [];
      try {
        child = spawn(process.execPath, [SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        reject(error);
        return;
      }
      child.stdout?.on('data', (d: Buffer) => stdout.push(d.toString()));
      child.stderr?.on('data', (d: Buffer) => stderr.push(d.toString()));
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(
          new Error(
            `sign-extension did not exit within ${timeoutMs}ms\nstdout:\n${stdout.join('')}\nstderr:\n${stderr.join('')}`,
          ),
        );
      }, timeoutMs);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stdout: stdout.join(''), stderr: stderr.join('') });
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  it('prints staging HTTP status + body when the upload POST returns the 403 agreement response', async () => {
    routes['POST /api/v5/addons/upload/'] = (_req, res) => json(res, 403, AGREEMENT_BODY);
    routes.GET_PROBE = (_req, res) => json(res, 404, { detail: 'Not found.' });

    const { code, stdout, stderr } = await runTool();
    const output = stdout + stderr;

    expect(code).toBe(1);
    expect(output).toContain('HTTP 403');
    expect(output).toContain('Firefox Add-on Distribution Agreement');
    expect(output).not.toContain('inspect the response below');
    // bd ktko safety rule: the JWT secret must never reach the output.
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain(ISSUER);
  });

  it('surfaces the staging response when the add-on exists publicly but staging rejected the upload', async () => {
    // The exact bd ktko incident path: probe 200 (publicly visible), no slug
    // configured, staging 403 — the old fail() message carried no status/body.
    routes['POST /api/v5/addons/upload/'] = (_req, res) => json(res, 403, AGREEMENT_BODY);
    routes.GET_PROBE = (_req, res) => json(res, 200, { name: 'Classroom Quick Downloader' });

    const { code, stdout, stderr } = await runTool();

    expect(code).toBe(1);
    expect(stderr).toContain('HTTP 403');
    expect(stderr).toContain('Firefox Add-on Distribution Agreement');
    expect(stdout + stderr).toContain('exists publicly but the JWT account cannot see it');
  });

  it('surfaces the staging response when a slug is configured and staging rejected the upload', async () => {
    routes['POST /api/v5/addons/upload/'] = (_req, res) => json(res, 403, AGREEMENT_BODY);
    routes.GET_PROBE = (_req, res) => json(res, 200, { name: 'Classroom Quick Downloader' });

    const { code, stderr } = await runTool({ AMO_ADDON_SLUG: 'classroom-quick-downloader' });

    expect(code).toBe(1);
    expect(stderr).toContain('staging rejected the upload');
    expect(stderr).toContain('HTTP 403');
    expect(stderr).toContain('Firefox Add-on Distribution Agreement');
  });

  it('includes the last non-ok poll status in the staging timeout failure', async () => {
    const uuid = '11111111-2222-3333-4444-555555555555';
    routes['POST /api/v5/addons/upload/'] = (_req, res) => json(res, 200, { uuid });
    routes.GET_POLL = (_req, res) => json(res, 500, { error: 'staging poll exploded' });

    const { code, stderr } = await runTool({ AMO_POLL_TIMEOUT_MS: '500' });

    expect(code).toBe(1);
    expect(stderr).toContain('never finished validation');
    expect(stderr).toContain('HTTP 500');
  });

  it('completes the success path: 200 upload with uuid signs and writes the xpi', async () => {
    const uuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const signedOut = path.join(path.dirname(SCRIPT), '..', '.output');
    const xpiOut = path.join(signedOut, 'signed.xpi');
    const metaOut = path.join(signedOut, 'signed.xpi.json');
    const preXpi = fs.existsSync(xpiOut) ? fs.readFileSync(xpiOut) : null;
    const preMeta = fs.existsSync(metaOut) ? fs.readFileSync(metaOut) : null;
    // resolveVersion() prefers the real build manifest over the fixture zip
    // filename. Hide any local firefox-mv2 build output so the version comes
    // from the fixture ("fake-1.2.3-firefox.zip") and the test stays
    // hermetic in checkouts that hold older builds.
    const ffBuildDir = path.join(signedOut, 'firefox-mv2');
    const ffBuildBackup = path.join(signedOut, 'firefox-mv2.test-backup');
    const hadFfBuild = fs.existsSync(ffBuildDir);
    if (hadFfBuild) fs.renameSync(ffBuildDir, ffBuildBackup);

    routes['POST /api/v5/addons/upload/'] = (_req, res) => json(res, 200, { uuid });
    routes.GET_POLL = (_req, res) => json(res, 200, { processed: true, valid: true });
    routes.POST_VERSIONS = (_req, res) => json(res, 200, {});
    routes.GET_VERSION = (_req, res) => json(res, 200, { file: { url: `${baseUrl}/signed-download.xpi`, hash: 'abc123' } });
    routes.GET_FILE = (_req, res) => bytes(res, 200, Buffer.from('SIGNED-XPI-BYTES-FROM-STUB'));

    try {
      const { code, stdout, stderr } = await runTool();

      expect(code).toBe(0);
      expect(stderr).toBe('');
      expect(stdout).toContain('Signed xpi written');
      expect(fs.readFileSync(xpiOut).toString()).toBe('SIGNED-XPI-BYTES-FROM-STUB');
      const metadata = JSON.parse(fs.readFileSync(metaOut, 'utf8')) as { version: string };
      expect(metadata.version).toBe('1.2.3');
    } finally {
      // Restore .output so the test never leaves generated artifacts behind.
      if (preXpi === null) fs.rmSync(xpiOut, { force: true });
      else fs.writeFileSync(xpiOut, preXpi);
      if (preMeta === null) fs.rmSync(metaOut, { force: true });
      else fs.writeFileSync(metaOut, preMeta);
      if (hadFfBuild) {
        fs.rmSync(ffBuildDir, { recursive: true, force: true });
        fs.renameSync(ffBuildBackup, ffBuildDir);
      }
    }
  });
});
