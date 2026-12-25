// filepath: tests/e2e/qa/qa-10-engine-v4.spec.ts
/**
 * QA-10: the two promises of Engine V4, in a real browser.
 *
 *   1. After a Google redesign (every class name and the post marker changed)
 *      each file still has its button, and the download still works. V2 shows
 *      no button at all on such a page.
 *   2. One click is one visible download. A file nobody may open starts one
 *      browser download, not one per signed-in account.
 */

import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { launchQaContext, captureConsole, runCheck, SELECTORS, projectBrowser } from "./harness";
import { createScenario, streamPath, drive } from "../../simulator/scenario";

const STREAM = streamPath();

test.describe("qa-10 engine v4", () => {
  let context: BrowserContext;
  let page: Page;
  let capture: ReturnType<typeof captureConsole>;
  let closeQa: () => Promise<void>;
  let servedDownloads: () => { url: string; filename: string }[];
  let browser: "chromium" | "firefox";

  test.beforeAll(async ({}, testInfo) => {
    test.setTimeout(180_000);
    browser = projectBrowser(testInfo.project.name);
    const session = await launchQaContext(
      browser,
      createScenario({
        locale: "en",
        dir: "ltr",
        theme: "light",
        initialPath: STREAM,
        redesigned: true,
        routes: [
          {
            path: STREAM,
            kind: "stream",
            posts: [
              { id: "p1", body: "Week 1", attachments: [drive("v4-one", "one.pdf"), drive("v4-two", "two.pdf")] },
              { id: "p2", body: "Week 2", attachments: [drive("forbidden-v4", "closed.pdf")] },
            ],
          },
        ],
      }),
      { project: testInfo.project.name },
    );
    context = session.context;
    closeQa = session.close;
    if (!session.extensionAvailable) return;
    servedDownloads = session.servedDownloads;
    page = await context.newPage();
    capture = captureConsole(page);
    await page.goto(`https://classroom.google.com${STREAM}`, { waitUntil: "domcontentloaded" });
  });

  test.afterAll(async () => {
    await closeQa?.();
  });

  const button = (name: string) => page.locator(`${SELECTORS.downloadButton}[data-cqd-name="${name}"]`);

  test("a redesigned page keeps its buttons and its downloads", async () => {
    await runCheck(test.info(), page, capture, "qa-10-redesign", "Engine V4: markup drift", async (check) => {
      await expect(page.locator("[data-stream-item-id]")).toHaveCount(0);
      await expect(page.locator(SELECTORS.downloadButton)).toHaveCount(3, { timeout: 20_000 });
      check.assert("every file has one button", true);

      await button("one.pdf").click();
      await expect.poll(() => servedDownloads().map((d) => d.filename), { timeout: 30_000 }).toContain("one.pdf");
      await expect(button("one.pdf")).toHaveClass(/cqd-(success|idle)/, { timeout: 30_000 });
      check.assert("the file downloads", true);
      await check.screenshot("redesigned-page");
    });
  });

  test("a file nobody may open shows one download and one clear reason", async () => {
    await runCheck(test.info(), page, capture, "qa-10-one-click", "Engine V4: no repeat", async (check) => {
      if (browser !== "chromium") {
        check.skip("HARNESS: counting browser downloads needs the extension service worker (Chromium only)");
        return;
      }
      const worker = context.serviceWorkers().find((w) => w.url().startsWith("chrome-extension"))!;
      await worker.evaluate(() => {
        const scope = self as unknown as { __created: string[] };
        scope.__created = [];
        chrome.downloads.onCreated.addListener((item) => void scope.__created.push(item.url));
      });
      await button("closed.pdf").click();
      await expect(button("closed.pdf")).toHaveClass(/cqd-error/, { timeout: 40_000 });
      await expect(button("closed.pdf").locator(".cqd-error-detail")).toContainText("do not have access");
      const created = await worker.evaluate(() => (self as unknown as { __created: string[] }).__created);
      check.assert("one browser download for one click", created.length === 1, JSON.stringify(created));
      const box = await button("closed.pdf").boundingBox();
      check.assert("the reason stays inside a small button", (box?.width ?? 999) <= 350, JSON.stringify(box));
      await check.screenshot("one-reason");
    });
  });

  test("a stored choice of an archived engine still gets V4", async () => {
    test.setTimeout(120_000);
    await runCheck(test.info(), page, capture, "qa-10-same-buttons", "Archived engines never run", async (check) => {
      if (browser !== "chromium") {
        check.skip("HARNESS: switching the engine from the test needs the extension service worker (Chromium only)");
        return;
      }
      const worker = context.serviceWorkers().find((w) => w.url().startsWith("chrome-extension"))!;
      const seen: Record<string, string> = {};
      for (const mode of ["v4", "legacy"]) {
        await worker.evaluate((m) => chrome.storage.local.set({ cqdV2Mode: m }), mode);
        await page.mouse.move(0, 0);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.locator(SELECTORS.downloadButton).first()).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(1_500);
        seen[mode] = await page.evaluate((selector) => {
          const el = document.querySelector<HTMLElement>(selector)!;
          const { width, height, right, bottom } = el.getBoundingClientRect();
          const card = el.parentElement!.getBoundingClientRect();
          const place = [Math.round(card.right - right), Math.round(card.bottom - bottom)];
          const { backgroundColor, color, boxShadow, fontSize } = getComputedStyle(el);
          return JSON.stringify({ html: el.innerHTML, place, width, height, backgroundColor, color, boxShadow, fontSize });
        }, SELECTORS.downloadButton);
        await check.screenshot(`engine-${mode}`);
      }
      check.assert("a stored Legacy choice draws what V4 draws", seen.legacy === seen.v4, seen.legacy);
    });
  });
});
