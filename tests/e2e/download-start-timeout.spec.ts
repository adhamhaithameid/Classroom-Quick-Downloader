// filepath: tests/e2e/download-start-timeout.spec.ts
// ============================================================================
// DOWNLOAD START TIMEOUT — S2 black-box armor (audit
// docs/SECURITY_AUDIT_EXTENSION_2026-09-24.md, finding S2 / functional F1).
//
// A host that accepts the TCP connection but never responds used to make
// chrome.downloads.download's callback never fire, leaving the CQD_DOWNLOAD
// sendResponse dangling (button in retry until the 150s stall reap). The fix
// races every start against DOWNLOAD_START_TIMEOUT_MS (15s) and settles with
// an honest DOWNLOAD_START_TIMEOUT error.
//
// Black-box contract: from a real extension page, a download against a
// hanging host produces a settled response within ~20s with started:false,
// and the service worker stays healthy. Reproduces headless (audit L1), so
// this runs under the regular headless projects.
// ============================================================================

import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const EXTENSION_PATH = path.resolve(__dirname, '../../extension/.output/chrome-mv3');

let server: https.Server;
let context: BrowserContext;
let extId = '';
let hits = 0;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cqd-hang-'));
  const key = path.join(tmp, 'key.pem');
  const cert = path.join(tmp, 'cert.pem');
  // Argument-array exec: no shell, nothing user-controlled is interpolated.
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048',
    '-keyout', key, '-out', cert,
    '-days', '2', '-nodes', '-subj', '/CN=drive.usercontent.google.com',
  ], { stdio: 'ignore' });
  server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    // Accept the connection, read the request, then hang forever.
    (req) => {
      hits += 1;
      req.resume();
    },
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;

  context = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-first-run',
      '--disable-default-apps',
      '--ignore-certificate-errors',
      `--host-resolver-rules=MAP drive.usercontent.google.com 127.0.0.1:${port}`,
    ],
  });
  let sw = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

test('V4: a hanging download host is accepted at once, then ends as a start timeout', async () => {
  test.setTimeout(120_000);
  const worker = context.serviceWorkers().find((w) => w.url().includes(extId))!;
  await worker.evaluate(() => chrome.storage.local.remove('cqdV2Mode'));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);

  const reply = await popup.evaluate(
    () =>
      new Promise<{ started?: boolean }>((resolve) =>
        chrome.runtime.sendMessage(
          {
            type: 'CQD_DOWNLOAD',
            url: 'https://drive.usercontent.google.com/download?id=hang-v4&export=download&confirm=t',
            fileMeta: { name: 'hang-v4.pdf', ext: 'pdf' },
            requestId: 'hang-v4-1',
          },
          resolve,
        ),
      ),
  );
  expect(reply.started).toBe(true);

  // The job must end by itself, with the true reason and nothing left running.
  const failures = () =>
    popup.evaluate(
      () =>
        new Promise<string[]>((resolve) =>
          chrome.runtime.sendMessage({ type: 'CQD_HISTORY_GET', query: 'hang-v4' }, (r) =>
            resolve((r?.rows ?? []).map((row: { errorCode?: string }) => row.errorCode ?? '')),
          ),
        ),
    );
  await expect.poll(failures, { timeout: 30_000 }).toEqual(['DOWNLOAD_START_TIMEOUT']);
  const live = await popup.evaluate(() => chrome.storage.local.get('cqd_download_jobs_v5'));
  expect(live.cqd_download_jobs_v5).toEqual([]);
  await popup.close();
});
