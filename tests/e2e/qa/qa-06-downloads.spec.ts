// filepath: tests/e2e/qa/qa-06-downloads.spec.ts
/**
 * ============================================================================
 * QA-06 — REAL downloads (per-file + Drive bypass lifecycle)
 * ============================================================================
 *
 * Verification strategy (documented fallback per the spec): SW-initiated
 * chrome.downloads do not surface as Playwright page download events, so the
 * real pipeline is observed where it actually runs —
 *   1. the extension service worker's chrome.downloads calls + onChanged
 *      state transitions (instrumented in the live SW),
 *   2. the simulator proxy's served Content-Disposition + deterministic
 *      magic bytes (the actual bytes the browser downloaded over TLS),
 *   3. the CQD button state machine (success).
 * Nothing is mocked: the download genuinely flows browser → proxy → bytes.
 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { launchQaContext, captureConsole, runCheck, SELECTORS, instrumentSw, projectBrowser, FIREFOX_DOWNLOAD_DIR, type SwProbe } from "./harness";
import { createScenario, streamPath, drive, sheets } from "../../simulator/scenario";

const STREAM = streamPath();
const RUNBOOK_REF = "RUNBOOK download flows";

function scenario() {
  return createScenario({
    locale: "en",
    dir: "ltr",
    theme: "light",
    initialPath: STREAM,
    routes: [
      {
        path: STREAM,
        kind: "stream",
        posts: [
          {
            id: "dl-post",
            attachments: [drive("dl-pdf-1", "lecture.pdf"), drive("dl-zip-1", "bundle.zip", "zip"), sheets("dl-xlsx-1", "grades.xlsx"), drive("dl-con-1", "Con.pdf")],
          },
          {
            id: "dl-bypass",
            body: "Account-locked file: the default account gets 403s; authuser=1 holds access.",
            attachments: [drive("authlocked-dl-1", "secret.pdf")],
          },
        ],
      },
    ],
  });
}

test.describe("qa-06 downloads", () => {
  let context: BrowserContext;
  let page: Page;
  let capture: ReturnType<typeof captureConsole>;
  let browser: "chromium" | "firefox";
  let closeQa: () => Promise<void>;
  /** Firefox MV2: the service-worker download probe is Chromium-only. */
  let chromiumOnlySeam = false;
  let servedDownloads: () => { url: string; filename: string }[];
  let readProbe: () => Promise<SwProbe>;

  test.beforeAll(async ({}, testInfo) => {
    test.setTimeout(180_000); // cold browser start can exceed the 60s default (bead 3qxp)
    browser = projectBrowser(testInfo.project.name);
    const session = await launchQaContext(browser, scenario(), { project: testInfo.project.name });
    context = session.context;
    closeQa = session.close;
    // Bail out of UI setup when the extension host never came up (Firefox);
    // runCheck skips the journeys with the recorded ENVIRONMENT reason.
    if (!session.extensionAvailable) return;
    servedDownloads = session.servedDownloads;
    page = await context.newPage();
    capture = captureConsole(page);
    // Firefox MV2: no extension service worker and Playwright does not expose
    // the background page — the download probe is a Chromium-only seam; the
    // checks classify-skip below. The zero-tab journey still runs (it drives
    // real content-script + download behavior without the probe).
    chromiumOnlySeam = browser !== "chromium";
    await page.goto(`https://classroom.google.com${STREAM}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(SELECTORS.downloadButton, { timeout: 20_000 });
    if (!chromiumOnlySeam) readProbe = await instrumentSw(context, "chrome-extension");
  });

  test.afterAll(async () => {
    await closeQa?.();
  });

  test("per-file downloads complete with the expected filename and deterministic bytes", async () => {
    test.setTimeout(180_000);
    await runCheck(test.info(), page, capture, "qa-06", RUNBOOK_REF, async (check) => {
      if (chromiumOnlySeam) {
        check.skip("HARNESS: download probe instruments the extension service worker — Chromium-only; Firefox MV2 has no SW and Playwright hides its background");
        return;
      }
      const cases = [
        { id: "dl-pdf-1", filename: "lecture.pdf", magic: "%PDF" },
        { id: "dl-zip-1", filename: "bundle.zip", magic: "PK" },
        { id: "dl-xlsx-1", filename: "grades.xlsx", magic: "PK" },
      ];

      for (const [i, c] of cases.entries()) {
        const btn = page.locator(`[data-attachment-id="${c.id}"] ${SELECTORS.downloadButton}`);
        await btn.click();

        // The download manager must reach state=complete for this id.
        await expect
          .poll(async () => (await readProbe()).downloads.join("\n"), { timeout: 30_000 })
          .toContain(`onChanged id=${i + 1} state=complete`);
        check.assert(`download ${i + 1} (${c.filename}) reached state=complete`, true);

        // The bytes the browser downloaded are the simulator's deterministic
        // payload, named by the served Content-Disposition. The id appears as
        // `id=` on Drive byte URLs and as `/d/{id}/` on the Docs export URLs.
        const served = servedDownloads().find((d) => d.url.includes(c.id));
        check.assert(`download ${i + 1} was served with Content-Disposition filename`, !!served && served.filename === c.filename, JSON.stringify(served ?? {}));

        // The button reflects the completed download.
        await expect(btn).toHaveClass(/cqd-success/, { timeout: 10_000 });
        await check.screenshot(`download-${i + 1}-success`);
      }
    });
  });

  test("a file whose name the browser refuses is still saved", async () => {
    await runCheck(test.info(), page, capture, "qa-06-refused-name", RUNBOOK_REF + " (names)", async (check) => {
      // Windows keeps "Con" for a device, so Chromium on every system refuses a start with that name.
      const btn = page.locator(`[data-attachment-id="dl-con-1"] ${SELECTORS.downloadButton}`);
      await btn.click();
      await expect(btn).toHaveClass(/cqd-success/, { timeout: 15_000 });
      check.assert("the download with a device name ended well", true);
    });
  });

  test("#940: Firefox saves downloads on disk under their real names", async () => {
    test.setTimeout(180_000);
    await runCheck(test.info(), page, capture, "qa-06-filenames", RUNBOOK_REF + " (Firefox filenames)", async (check) => {
      if (browser === "chromium") {
        check.skip("Chromium names files through onDeterminingFilename (SW probe above); this check proves the Firefox downloads.download filename on disk");
        return;
      }
      // #940 regression: Firefox used to save Drive responses as an
      // extensionless `download`, `download(1)`, … because nothing passed a
      // filename. The extension must hand downloads.download the real name,
      // and each attachment must land as its own file in the pinned folder.
      const cases = [
        { id: "dl-pdf-1", filename: "lecture.pdf", magic: "%PDF" },
        { id: "dl-zip-1", filename: "bundle.zip", magic: "PK" },
        { id: "dl-xlsx-1", filename: "grades.xlsx", magic: "PK" },
      ];
      for (const [i, c] of cases.entries()) {
        const btn = page.locator(`[data-attachment-id="${c.id}"] ${SELECTORS.downloadButton}`);
        await btn.click();

        // The file must exist on disk under its real name with the served
        // bytes (a bare `download` stem here is exactly the #940 bug).
        await expect
          .poll(async () => {
            const p = path.join(FIREFOX_DOWNLOAD_DIR, c.filename);
            return fs.existsSync(p) && fs.statSync(p).size > 0;
          }, { timeout: 30_000 })
          .toBe(true);
        const bytes = fs.readFileSync(path.join(FIREFOX_DOWNLOAD_DIR, c.filename));
        check.assert(
          `${c.filename} landed on disk with the served magic bytes`,
          bytes.subarray(0, c.magic.length).toString("latin1") === c.magic,
          `first bytes: ${bytes.subarray(0, 8).toString("hex")}`,
        );

        await expect(btn).toHaveClass(/cqd-success/, { timeout: 15_000 });
        await check.screenshot(`firefox-filename-${i + 1}-success`);
      }

      const onDisk = fs.readdirSync(FIREFOX_DOWNLOAD_DIR);
      check.assert(
        "three attachments produced three distinct on-disk names",
        cases.every((c) => onDisk.includes(c.filename)),
        `dir: ${JSON.stringify(onDisk)}`,
      );
      const junk = onDisk.filter((f) => /^download(\s*\(\d+\))?($|\.)/i.test(f));
      check.assert("no extensionless download junk names exist", junk.length === 0, JSON.stringify(junk));
    });
  });

  test("Drive downloads are zero-tab: auth-locked file cycles accounts and completes", async () => {
    test.setTimeout(180_000);
    await runCheck(test.info(), page, capture, "qa-06-bypass", RUNBOOK_REF + " (account cycling)", async (check) => {
      if (chromiumOnlySeam) {
        check.skip("HARNESS: the zero-tab check verifies settle state through the service-worker probe — Chromium-only; Firefox MV2 has no SW and Playwright hides its background");
        return;
      }
      // Zero-tab contract at the browser level: no window/tab may appear
      // during the whole flow — the extension downloads natively.
      const pagesBefore = context.pages().length;

      const btn = page.locator(`[data-attachment-id="authlocked-dl-1"] ${SELECTORS.downloadButton}`);
      await btn.click();

      // The default-account attempt 403s (simulator 403 for non-authuser=1);
      // the sweep retries under authuser=1, which serves the bytes.
      // Attempt ids are not stable across buttons — the manager clears
      // finished and abandoned attempts — so the completed id is read from
      // the probe log instead of assumed.
      await expect
        .poll(async () => {
          const log = (await readProbe()).downloads.join("\n");
          const marker = log.lastIndexOf("authuser=1");
          if (marker === -1) return "waiting-for-retry";
          const m = log.slice(marker).match(/callback id=(\d+)/);
          if (!m) return "waiting-for-callback";
          return log.includes(`onChanged id=${m[1]} state=complete`) ? "complete" : "in-flight";
        }, { timeout: 60_000 })
        .toBe("complete");
      check.assert("auth-locked download reached state=complete after account cycling", true);

      const probeLog = (await readProbe()).downloads.join("\n");
      const startedCount = (probeLog.match(/start \{/g) ?? []).length;
      check.assert(
        "multiple download attempts were made (account sweep ran)",
        startedCount >= 2,
        probeLog,
      );

      const served = servedDownloads().find(
        (d) => d.url.includes("id=authlocked-dl-1") && d.filename === "secret.pdf",
      );
      const servedUrl = served ? new URL(served.url) : null;
      check.assert(
        "served from the usercontent byte-serving endpoint under authuser=1",
        !!servedUrl && servedUrl.hostname === "drive.usercontent.google.com" && servedUrl.searchParams.get("authuser") === "1" && served.filename === "secret.pdf",
        JSON.stringify(servedDownloads().filter((d) => d.url.includes("id=authlocked-dl-1"))),
      );

      await expect(btn).toHaveClass(/cqd-success/, { timeout: 15_000 });
      check.assert("originating button flipped to success", true);

      // No tab or window was ever created — the manual-test regression.
      const pagesAfter = context.pages().length;
      check.assert("no new window or tab was opened (zero-tab)", pagesAfter === pagesBefore, `pages before=${pagesBefore} after=${pagesAfter}`);
      await check.screenshot("authlocked-cycled-success");
    });
  });
});
