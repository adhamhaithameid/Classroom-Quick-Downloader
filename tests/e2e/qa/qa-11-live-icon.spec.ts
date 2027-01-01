// filepath: tests/e2e/qa/qa-11-live-icon.spec.ts
/**
 * QA-11: the toolbar icon and the lifetime levels follow REAL downloads.
 *
 * The simulator serves slow, normal and refused files. The service worker
 * records each setIcon call, so the test sees what the toolbar shows and when.
 * Chromium only: Playwright does not reach the Firefox background page.
 */
import { test, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { launchQaContext, projectBrowser, SELECTORS, skipWhenExtensionUnavailable } from "./harness";
import { createScenario, streamPath, drive } from "../../simulator/scenario";
import { createEmptyStats, DOWNLOAD_STATS_INTEGRITY_KEY, DOWNLOAD_STATS_KEY, levelFor } from "../../../extension/src/history/download-stats";
import { recordChecksum } from "../../../extension/src/history/history-store";

const STREAM = streamPath();
const FILES = ["slow-a", "slow-b", "slow-c", "forbidden-a", "ok-1", "ok-2", "ok-3", "ok-4", "ok-5"];

interface IconCall { at: number; look: string }

/** Runs in the service worker: name what each setIcon call shows. */
function recordIcons(): void {
  const w = self as unknown as { icons: IconCall[]; chrome: { action: { setIcon: (d: Record<string, unknown>, cb?: () => void) => unknown } } };
  w.icons = [];
  const real = w.chrome.action.setIcon.bind(w.chrome.action);
  w.chrome.action.setIcon = (details, cb) => {
    const image = (details.imageData as Record<number, ImageData> | undefined)?.[32];
    const look = image
      ? `drawn-${image.data.reduce((h, v) => (h * 31 + v) | 0, 7)}`
      : String((details.path as Record<number, string>)[32]).replace(/^.*icon\//, "").replace("-32.png", "").replace("32.png", "base");
    if (w.icons.at(-1)?.look !== look) w.icons.push({ at: Date.now(), look });
    return cb ? real(details, cb) : real(details);
  };
}

test.describe("qa-11 live toolbar icon and levels", () => {
  let context: BrowserContext;
  let page: Page;
  let worker: Worker;
  let close: () => Promise<void>;

  test.beforeEach(async ({}, info) => {
    test.setTimeout(120_000);
    const browser = projectBrowser(info.project.name);
    test.skip(browser !== "chromium", "the service worker probe is Chromium only");
    const session = await launchQaContext(browser, createScenario({
      locale: "en", dir: "ltr", theme: "light", initialPath: STREAM,
      routes: [{ path: STREAM, kind: "stream", posts: [{ id: "icons", attachments: FILES.map((id) => drive(id, `${id}.pdf`)) }] }],
    }), { project: info.project.name });
    close = session.close;
    skipWhenExtensionUnavailable();
    context = session.context;
    page = await context.newPage();
    await page.goto(`https://classroom.google.com${STREAM}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(SELECTORS.downloadButton, { timeout: 20_000 });
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await worker.evaluate(recordIcons);
  });
  test.afterEach(async () => { await close?.(); });

  const click = (id: string) => page.locator(`[data-attachment-id="${id}"] ${SELECTORS.downloadButton}`).click();
  const icons = () => worker.evaluate(() => (self as unknown as { icons: IconCall[] }).icons);
  const looks = async () => (await icons()).map((i) => i.look);
  const stats = () => worker.evaluate(async (key) => ((await chrome.storage.local.get(key)) as Record<string, { lifetimeCount: number; milestonePending: number | null } | undefined>)[key], DOWNLOAD_STATS_KEY);

  test("moves while files download, then shows the end", async () => {
    await click("slow-a");
    await click("slow-b");
    await expect.poll(async () => new Set((await looks()).filter((l) => l.startsWith("drawn-"))).size, { timeout: 15_000 }).toBeGreaterThan(5);
    await expect.poll(looks, { timeout: 30_000 }).toContain("fx/success");
    await expect.poll(async () => (await looks()).at(-1), { timeout: 10_000 }).toBe("base");
    test.info().annotations.push({ type: "icons", description: JSON.stringify(await icons()) });
  });

  test("shows an error when a file is refused", async () => {
    await click("forbidden-a");
    await expect.poll(looks, { timeout: 60_000 }).toContain("fx/error");
    await expect.poll(async () => (await looks()).at(-1), { timeout: 20_000 }).toBe("base");
    expect(await looks()).not.toContain("fx/success");
    expect(await stats()).toBeUndefined();
  });

  test("saves files in the user's folder (#865)", async () => {
    // Playwright renames saved files, so read the name that the extension asks for.
    await worker.evaluate(() => {
      const w = self as unknown as { names: unknown[] };
      w.names = [];
      const real = chrome.downloads.download.bind(chrome.downloads);
      chrome.downloads.download = ((o: { filename?: string }, cb: (id: number) => void) => (w.names.push(o.filename), real(o as never, cb))) as never;
      return chrome.storage.local.set({ downloadFolder: "My School" });
    });
    await click("ok-1");
    await expect.poll(() => worker.evaluate(() => (self as unknown as { names: unknown[] }).names), { timeout: 20_000 }).toEqual(["My School/ok-1.pdf"]);
  });

  test("counts each file once, and each level celebrates once", async () => {
    await click("ok-1");
    await expect.poll(async () => (await stats())?.lifetimeCount, { timeout: 20_000 }).toBe(1);
    await expect(page.locator("[class*='cqd-celebration']").first()).toContainText("1", { timeout: 10_000 });
    await expect.poll(async () => (await stats())?.milestonePending).toBeNull();

    // Go to two files before level 4 (50 files), as a user with 48 files.
    const seed = { ...createEmptyStats(), lifetimeCount: 48, lastMilestoneReached: 25 };
    await worker.evaluate((v) => chrome.storage.local.set(v), { [DOWNLOAD_STATS_KEY]: seed, [DOWNLOAD_STATS_INTEGRITY_KEY]: recordChecksum(seed) });
    // The popup shows its cards when the active tab is a Classroom page. Here the popup is a tab itself.
    const popup = await context.newPage();
    await popup.addInitScript((url) => {
      chrome.tabs.query = ((_q: unknown, cb?: (t: unknown[]) => void) => (cb ? cb([{ id: 1, url }]) : Promise.resolve([{ id: 1, url }]))) as typeof chrome.tabs.query;
    }, page.url());
    await popup.goto(worker.url().replace(/background\.js$/, "popup.html"));
    const board = popup.locator(".cqd-board-text");
    await expect(board).toHaveText("Level 3, Note Taker. 2 files to Level 4.");
    await page.bringToFront();
    for (const [i, id] of ["ok-2", "ok-3", "ok-4"].entries()) {
      await click(id);
      await expect.poll(async () => (await stats())?.lifetimeCount, { timeout: 20_000 }).toBe(49 + i);
      await expect(board).toContainText(`Level ${levelFor(49 + i)},`);
    }
    await expect(board).toHaveText("Level 4, Page Turner. 49 files to Level 5.");

    // History: open at first, closes on its title, and stays closed.
    const title = popup.getByRole("button", { name: /^History/ });
    const body = popup.locator(".cqd-history > .cqd-fold-body");
    await expect(popup.locator(".cqd-files > li").first()).toBeVisible();
    await expect(title).toHaveAttribute("aria-expanded", "true");
    await title.click();
    await expect(body).toBeHidden();
    await popup.reload();
    await expect(title).toHaveAttribute("aria-expanded", "false");
    await expect(body).toBeHidden();
    // The same file again is a new download, and counts.
    await expect.poll(async () => (await stats())?.milestonePending).toBeNull();
    await page.reload();
    await page.waitForSelector(SELECTORS.downloadButton, { timeout: 20_000 });
    await click("ok-1");
    await expect.poll(async () => (await stats())?.lifetimeCount, { timeout: 20_000 }).toBe(52);
  });
});
