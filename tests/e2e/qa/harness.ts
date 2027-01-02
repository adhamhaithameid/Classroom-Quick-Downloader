// filepath: tests/e2e/qa/harness.ts
/**
 * ============================================================================
 * QA HARNESS — context launching, evidence collection, artifact writing
 * ============================================================================
 *
 * Shared by every qa-XX journey. Owns:
 * - launching the BUILT extension in Chromium (MV3) or Firefox (MV2),
 * - the evidence collector (screenshots with stable names, console capture
 *   under the documented policy, download evidence),
 * - writing per-check result.json artifacts under qa-artifacts/<run-id>/.
 *
 * Failure classification lives at the journey call sites — the harness only
 * carries the declared class into the artifact.
 */

import fs from "node:fs";
import path from "node:path";
import {
  chromium,
  firefox,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { withExtension } from "playwright-webextext";
import type { Scenario } from "../../simulator/scenario";
import { startSimulatorProxy } from "../../simulator/proxy";
import type { AssertionResult, QaBrowser, QaCheckResult, QaStatus } from "./qa-types";

const REPO_ROOT = path.resolve(__dirname, "../../..");
export const CHROMIUM_EXTENSION_PATH = path.join(REPO_ROOT, "extension/.output/chrome-mv3");
export const FIREFOX_PROFILE_DIR = path.join(REPO_ROOT, "tests/e2e/.firefox-profile");
/** Built unpacked Firefox MV2 extension — the path the debugging-protocol install reads. */
export const FIREFOX_EXTENSION_DIR = path.join(REPO_ROOT, "extension", ".output", "firefox-mv2");
/** Run-scoped download target for Firefox (#940): the QA proof polls this folder on disk. */
export const FIREFOX_DOWNLOAD_DIR = path.join(REPO_ROOT, "tests/e2e/.firefox-downloads");
export const ARTIFACTS_ROOT = path.join(REPO_ROOT, "qa-artifacts");

// ---------------------------------------------------------------------------
// Product selectors — the ONE place QA journeys read product classes from.
// A deliberate product-side rename must change this file; qa-01 then fails
// until the journey is updated, which is the regression-detection contract.
// ---------------------------------------------------------------------------

export const SELECTORS = {
  downloadButton: "button.cqd-download-btn",
  // "Download all" of the class (#cqd-page-download) is not the button of a post.
  downloadAllButton: "button.cqd-download-all-btn:not(#cqd-page-download)",
  injectedMarker: '[data-cqd-injected="true"]',
  attachmentContainerStream: ".luto0c",
  attachmentContainerDetails: ".KlRXdf",
  attachmentContainerSubmissions: ".WkZsyc",
  commentBadge: ".cqd-comment-badge",
  editedBadge: ".cqd-edited-badge",
  bothOverlay: ".cqd-overlay-container",
  bothBadge: ".cqd-both-badge",
  v2Flag: ".cqd-v2-flag",
  postCard: "article.n4xnA.JUr7jb[data-stream-item-id]",
  countChip: ".qCWAqb .huI6Cb",
  commentShellCount: ".comment-shell .comment-count",
} as const;

/** CQD behaved incorrectly. Fix CQD, not the test. */
export class ProductFailure extends Error {}
/** The simulator/test implementation is broken. */
export class HarnessFailure extends Error {}

/** The one Playwright-run-scoped run id (shared by all checks in a run). */
let RUN_ID: string | null = null;
export function currentRunId(): string {
  if (!RUN_ID) RUN_ID = newRunId();
  return RUN_ID;
}

/**
 * Set when the extension host is unavailable in this browser project (Firefox
 * signing limitation). runCheck skips every check with this reason; beforeAll
 * hooks consult session.extensionAvailable to bail before touching UI.
 */
let EXTENSION_UNAVAILABLE_REASON: string | null = null;

/** Skip the current test when the extension host is unavailable (Firefox). */
export function skipWhenExtensionUnavailable(): void {
  if (EXTENSION_UNAVAILABLE_REASON) test.skip(true, EXTENSION_UNAVAILABLE_REASON);
}

/**
 * Map a Playwright project name to the QA browser it drives. qa-firefox
 * drives Firefox; everything else is Chromium.
 */
export function projectBrowser(projectName: string): QaBrowser {
  return projectName.startsWith("qa-firefox") ? "firefox" : "chromium";
}

/**
 * Map a Playwright project name to the launch channel. qa-edge runs on Edge
 * stable; every other Chromium project uses the new-headless Chromium build
 * (the only bundled build that supports extensions). launchPersistentContext
 * ignores the project's `use.channel`, so the brand can only reach the launch
 * through this resolution — without it the qa-edge leg silently runs vanilla
 * Chromium and reports fake Edge coverage.
 */
export function projectChannel(projectName: string): "msedge" | "chromium" {
  return projectName === "qa-edge" ? "msedge" : "chromium";
}

/**
 * True when the given channel's browser is installed on this runner. Edge
 * absence must degrade to the standard ENVIRONMENT skip before any launch
 * attempt (bead 6mfg): a missing msedge executable otherwise surfaces as a
 * deep Playwright launch error instead of a classified skip.
 */
export function channelBrowserInstalled(channel: "msedge" | "chromium"): boolean {
  if (channel === "chromium") return true; // bundled with Playwright
  try {
    const p = chromium.executablePath({ channel });
    return Boolean(p) && fs.existsSync(p);
  } catch {
    return false;
  }
}

/**
 * Run one QA check: body executes against a live page; every assertion goes
 * through the check collector; the result artifact is always written; the
 * re-thrown error makes the Playwright test itself reflect the outcome.
 */
export async function runCheck(
  testInfo: { project: { name: string } },
  page: Page,
  consoleCapture: ConsoleCapture,
  checkId: string,
  runbookReference: string,
  body: (check: QaCheck) => Promise<void>,
): Promise<void> {
  const browser: QaBrowser = projectBrowser(testInfo.project.name);
  skipWhenExtensionUnavailable();
  const check = new QaCheck(
    { browser, checkId, runbookReference, runId: currentRunId() },
    page,
    consoleCapture,
  );
  let skipSignal = false;
  try {
    await body(check);
  } catch (error) {
    if ((error as Error).message?.startsWith("SKIPPED: ")) {
      skipSignal = true;
    } else {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof ProductFailure) {
        check.fail("PRODUCT", message);
      } else if (error instanceof HarnessFailure) {
        check.fail("HARNESS", message);
      } else {
        check.fail("HARNESS", `unexpected harness error: ${message}`);
      }
    }
  }
  if (skipSignal) check.status = "skipped";
  const result = await check.write();
  if (result.status === "failed") {
    expect(result.status, `[${result.checkId}] ${result.failureClass}: ${result.error ?? "see result.json"}`).toBe("passed");
  }
  if (result.status === "skipped") {
    test.skip();
  }
}

// ---------------------------------------------------------------------------
// Context launching — one persistent context per spec file, like core-flow.
//
// The context is pointed at the simulator's local MITM proxy (started here
// per context), which is the ONLY network surface in a QA run: classroom /
// drive / docs are served deterministically and everything else dies. The
// proxy exists because Playwright route interception cannot feed Chromium's
// download manager — real downloads must flow through a real socket.
// ---------------------------------------------------------------------------

export interface QaSession {
  context: BrowserContext;
  servedDownloads: () => { url: string; filename: string }[];
  /** False when the extension host never came up (Firefox ENVIRONMENT limit). */
  extensionAvailable: boolean;
  close: () => Promise<void>;
}

/**
 * Launch Firefox with the built UNPACKED firefox-mv2 dir installed through
 * the remote-debugging protocol (playwright-webextext). This is the only
 * install path the bundled Firefox honors: it sanitizes the profile at
 * startup, so profile-seeded xpis never survive (w5r6, run 43708840367),
 * while a temporary protocol install ignores signing entirely — no AMO
 * signing is needed for QA coverage (bead 5mnc).
 *
 * Downloads are redirected into FIREFOX_DOWNLOAD_DIR before launch (#940):
 * downloads.download() resolves relative filenames against the browser's
 * download dir, whose default is the runner's real ~/Downloads.
 */
async function launchFirefoxContext(proxyUrl: string): Promise<BrowserContext> {
  fs.rmSync(FIREFOX_DOWNLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(FIREFOX_DOWNLOAD_DIR, { recursive: true });
  return withExtension(firefox, FIREFOX_EXTENSION_DIR).launchPersistentContext(FIREFOX_PROFILE_DIR, {
    headless: true,
    acceptDownloads: true,
    ignoreHTTPSErrors: true,
    proxy: { server: proxyUrl },
    firefoxUserPrefs: {
      "xpinstall.signatures.required": false,
      "extensions.autoDisableScopes": 0,
      "extensions.enabledScopes": 15,
      // Classic trio that pins the download folder: folderList=2 selects the
      // custom dir, useDownloadDir skips the save-as prompt.
      "browser.download.folderList": 2,
      "browser.download.dir": FIREFOX_DOWNLOAD_DIR,
      "browser.download.useDownloadDir": true,
    },
  });
}

export async function launchQaContext(
  browser: QaBrowser,
  scenario: Scenario,
  opts: {
    skipIfExtensionUnavailable?: boolean;
    project?: string;
    /** Chromium only: save under this folder with the names of the extension, not of Playwright. */
    realNamesDir?: string;
  } = {},
): Promise<QaSession> {
  // Each session's probe result must be authoritative: a degraded launch in
  // an earlier session (e.g. a failed Firefox launch) must not poison the
  // skip decisions of later sessions in the same worker.
  EXTENSION_UNAVAILABLE_REASON = null;

  // Resolve the brand BEFORE touching the network so an absent browser
  // degrades without ever starting (or leaking) a simulator proxy (bead 6mfg).
  const channel = projectChannel(opts.project ?? "");
  if (browser === "chromium" && !channelBrowserInstalled(channel)) {
    EXTENSION_UNAVAILABLE_REASON =
      "ENVIRONMENT: browser for channel '" +
      channel +
      "' is not installed on this runner — journeys skipped";
    return {
      context: undefined as unknown as BrowserContext,
      extensionAvailable: false,
      servedDownloads: () => [],
      close: async () => {},
    };
  }

  const sim = await startSimulatorProxy(scenario);

  /* A failed browser launch (e.g. the darwin sandbox denying the bundled
     Firefox build) must still yield a usable session: callers destructure
     close() in afterAll unconditionally, and an unassigned closeQa turned
     the launch failure into a confusing TypeError. Wrap the launch so a
     dead browser degrades to the standard ENVIRONMENT skip path. */
  let context: BrowserContext;
  let profile = "";
  if (opts.realNamesDir && browser === "chromium") {
    profile = path.join(opts.realNamesDir, "profile");
    fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
    fs.writeFileSync(path.join(profile, "Default/Preferences"), JSON.stringify({
      download: { default_directory: path.join(opts.realNamesDir, "files"), prompt_for_download: false },
    }));
  }
  try {
    context =
      browser === "chromium"
        ? await chromium.launchPersistentContext(profile, {
          // New headless (channel 'chromium') supports extensions; the bundled
          // old-headless build does not. qa-edge overrides the channel to
          // Edge stable via projectChannel().
          // QA_BROWSER_PATH runs the journeys in another installed Chromium
          // browser, for example Brave.
          ...(process.env.QA_BROWSER_PATH ? { executablePath: process.env.QA_BROWSER_PATH } : { channel }),
          headless: true,
          acceptDownloads: true,
          ignoreHTTPSErrors: true,
          proxy: { server: sim.url },
          args: [
            `--disable-extensions-except=${CHROMIUM_EXTENSION_PATH}`,
            `--load-extension=${CHROMIUM_EXTENSION_PATH}`,
            "--disable-blink-features=AutomationControlled",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-default-apps",
            // Edge (channel 'msedge') runs its own first-run/welcome flow on a
            // fresh profile even under --no-first-run; an extra welcome tab
            // during a journey would trip the no-dead-ends tab-count
            // invariant. These switches keep the profile quiet.
            "--disable-features=msFirstRunExperience,msSecondaryTilingRecommendation,EdgeWelcomePage",
            "--disable-edge-search-on-first-prompt",
            // The download manager verifies certificates outside Playwright's
            // ignoreHTTPSErrors reach; the simulator's test-only CA must be
            // accepted there or chrome.downloads fails with a cert error.
            "--ignore-certificate-errors",
          ],
        })
        : await launchFirefoxContext(sim.url);
  } catch (error) {
    EXTENSION_UNAVAILABLE_REASON =
      "ENVIRONMENT: browser launch failed (" +
      String((error as Error).message ?? error).slice(0, 200) +
      ")";
    // The reason must reach the run log even when a journey ignores the
    // skip helper (simulator-sanity runs its own hard path and dereferences
    // the undefined context directly).
    console.log(`[qa-console] ${EXTENSION_UNAVAILABLE_REASON}`);
    return {
      context: undefined as unknown as BrowserContext,
      extensionAvailable: false,
      servedDownloads: () => [],
      close: async () => {
        await sim.close();
      },
    };
  }

  if (profile) {
    const cdp = await context.browser()!.newBrowserCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
  }
  // Firefox extension loading, corrected by w5r6 (2026-11-15): Playwright's
  // bundled Firefox sanitizes the profile at startup, so a pre-seeded xpi —
  // signed or not — is never scanned as an add-on (run 43708840367: empty
  // extensions dir, extensions.json with only Mozilla built-ins, zero
  // background pages). The remote-debugging protocol install in
  // launchFirefoxContext is the only valid install path. The probe below
  // downgrades journeys to evidence-backed skips when activation fails.
  // Chromium journeys must still fail hard (e.g. the .cqd-download-btn rename
  // detection criterion), so its probe never skips.
  //
  // The probe is REAL: the old signed-mode bypass ("the gate does not skip,
  // so the extension loaded") hid w5r6 for weeks — the gate never checked
  // anything at all.
  // w5r6 diagnosis tap: stream extension-relevant console output to stdout so
  // CI logs carry the extension's own view (background bootstrap, engine
  // scans, injection decisions) even when journeys fail. Off by default.
  const verbose = process.env.QA_CONSOLE_VERBOSE === "1";
  if (verbose) {
    const tap = (label: string) => (message: {
      type?: () => string;
      text: () => string;
    }) => {
      const text = message.text();
      if (message.type?.() === "error" || message.type?.() === "warning" || /[Cc]QD|Uncaught|ReferenceError|TypeError/.test(text)) {
        console.log(`[qa-console:${label}] ${message.type?.() ?? "log"}: ${text.slice(0, 400)}`);
      }
    };
    const attachPage = (page: Page) => {
      console.log(`[qa-console] page tapped: ${page.url().slice(0, 80)}`);
      page.on("console", tap("page"));
      page.on("pageerror", (e) => console.log(`[qa-console:page] pageerror: ${String(e).slice(0, 300)}`));
      // DOM-level probe: console capture may be lossy on the bundled Firefox
      // (juggler pipe), but DOM reads are not. After every load, dump the
      // markers that answer "did the content script run?" directly.
      page.on("load", () => {
        void page
          .evaluate(() => ({
            url: location.href.slice(0, 90),
            title: document.title.slice(0, 60),
            cqdStyles: document.querySelectorAll("style[data-cqd-v2], style#cqd-v2-styles, style[data-cqd-injected]").length,
            cqdButtons: document.querySelectorAll(".cqd-download-btn").length,
            cqdAny: document.querySelectorAll("[class*='cqd']").length,
            cqdAnyIdentity: [...document.querySelectorAll("[class*='cqd']")].slice(0, 3).map((e) => e.tagName + "." + String(e.className).slice(0, 40)),
            bootstrapEntered: document.documentElement.getAttribute("data-cqd-bootstrap"),
            v1Entered: document.documentElement.getAttribute("data-cqd-v1"),
            bodyChars: document.body?.innerText?.length ?? 0,
          }))
          .then((m) => console.log(`[qa-console:dom] ${JSON.stringify(m)}`))
          .catch(() => {});
      });
    };
    // launchPersistentContext hands us an initial page that predates this
    // listener — context.on("page") never fires for it, and the journeys
    // reuse it. Tap existing pages too.
    for (const page of context.pages()) attachPage(page);
    context.on("page", attachPage);
    context.on("backgroundpage", (page) => {
      console.log("[qa-console] background page attached");
      page.on("console", tap("bg"));
      page.on("pageerror", (e) => console.log(`[qa-console:bg] pageerror: ${String(e).slice(0, 300)}`));
    });
    context.on("serviceworker", (worker) => {
      console.log(`[qa-console] service worker started: ${worker.url().slice(0, 80)}`);
    });
    // w5r6 round 2: the run-43705997372 tap showed ZERO background pages and
    // zero content-script markers on signed Firefox, so the add-on never
    // activated. Firefox's own extensions.json (written on first startup
    // scan) names the per-addon state — active/appDisabled/signedState — and
    // the extensions dir listing shows whether the xpi survived startup at
    // all. Dump both while the state is fresh.
    if (browser === "firefox") {
      try {
        const extDir = path.join(FIREFOX_PROFILE_DIR, "extensions");
        const listing = fs.existsSync(extDir) ? fs.readdirSync(extDir) : ["<no extensions dir>"];
        console.log(`[qa-console:ff] extensions dir: ${JSON.stringify(listing)}`);
        const extJson = path.join(FIREFOX_PROFILE_DIR, "extensions.json");
        if (fs.existsSync(extJson)) {
          const data = JSON.parse(fs.readFileSync(extJson, "utf8"));
          const addons = (data.addons ?? []).map((a: Record<string, unknown>) => ({
            id: a.id,
            active: a.active,
            userDisabled: a.userDisabled,
            appDisabled: a.appDisabled,
            signedState: a.signedState,
            path: a.path,
          }));
          console.log(`[qa-console:ff] extensions.json: ${JSON.stringify(addons)}`);
        } else {
          console.log("[qa-console:ff] extensions.json: <absent after launch>");
        }
        console.log(
          `[qa-console:ff] backgroundPages=${context.backgroundPages().length}`,
        );
      } catch (e) {
        console.log(`[qa-console:ff] profile diagnostics failed: ${String(e).slice(0, 200)}`);
      }
    }
  }

  let extensionAvailable = true;
  if (browser === "firefox" && opts.skipIfExtensionUnavailable !== false) {
    // Probe activation FUNCTIONALLY. The old probe waited for Playwright's
    // "backgroundpage" event, which juggler fires unreliably for temporary
    // protocol installs (PR #951: 10+ of 13 sessions never fired it within
    // 30s while the same extension injected and qa-03/v3 journeys passed —
    // Playwright's own helper even documents that Firefox MV2 background
    // pages are not exposed). The content script marking the document is
    // the activation the journeys actually depend on.
    const probe = await context.newPage();
    const activated = await probe
      .goto(`https://classroom.google.com${scenario.initialPath}`, { waitUntil: "domcontentloaded" })
      .then(() => probe.waitForSelector("html[data-cqd-bootstrap]", { timeout: 20_000 }))
      .then(() => true)
      .catch(() => false);
    await probe.close().catch(() => undefined);
    if (!activated) {
      extensionAvailable = false;
      EXTENSION_UNAVAILABLE_REASON =
        "ENVIRONMENT: the extension did not activate — no content-script bootstrap marker on a scenario page within 20s (protocol install failed; see the [qa-console:ff] profile dump above)";
    }
  }
  if (verbose && browser === "firefox") {
    // w5r6 round 5: probe from the BACKGROUND side — the page side proved
    // content scripts never execute; this reads the add-on's own view
    // (manifest, enabled state, tabs) and attempts a direct injection so
    // the exact failure reason lands in the log.
    void (async () => {
      try {
        const bg = context.backgroundPages()[0] ??
          await context.waitForEvent("backgroundpage", { timeout: 5_000 }).catch(() => null);
        if (!bg) {
          console.log("[qa-console:bg-probe] no background page to probe");
          return;
        }
        const view = await bg.evaluate(async () => {
          const manifestCs = (browser.runtime.getManifest() as { content_scripts?: unknown[] }).content_scripts;
          let self: { enabled?: boolean; type?: string } | null = null;
          try {
            const api = (globalThis as { browser?: { management?: { getSelf: () => Promise<{ enabled: boolean; type: string }> } } }).browser;
            if (api?.management?.getSelf) self = await api.management.getSelf();
          } catch (e) { self = { enabled: false, type: `management-error: ${String(e).slice(0, 80)}` }; }
          const tabs = await browser.tabs.query({});
          return {
            csCount: manifestCs?.length ?? 0,
            self,
            tabs: tabs.map((t) => ({ url: (t.url ?? "").slice(0, 70), status: t.status })),
          };
        });
        console.log(`[qa-console:bg-probe] view: ${JSON.stringify(view)}`);
        // Direct injection attempt on the classroom tab.
        const inject = await bg.evaluate(async () => {
          const tabs = await browser.tabs.query({ url: "https://classroom.google.com/*" });
          if (tabs.length === 0) return { error: "no classroom tab visible to the api" };
          const api = (globalThis as { browser?: { tabs: { executeScript: (id: number, details: { code: string }) => Promise<unknown[]> } } }).browser;
          try {
            await api.tabs.executeScript(tabs[0].id, { code: "document.documentElement.dataset.cqdFxInjected = 'yes'" });
            return { ok: true, tabUrl: tabs[0].url?.slice(0, 70) };
          } catch (e) {
            return { error: String(e).slice(0, 300), tabUrl: tabs[0].url?.slice(0, 70) };
          }
        });
        console.log(`[qa-console:bg-probe] inject: ${JSON.stringify(inject)}`);
      } catch (e) {
        console.log(`[qa-console:bg-probe] crashed: ${String(e).slice(0, 200)}`);
      }
    })();
  }
  if (verbose) {
    console.log(
      `[qa-console] launch verdict: browser=${browser} protocolInstall=${browser === "firefox"} extensionAvailable=${extensionAvailable}`,
    );
  }

  return {
    context,
    extensionAvailable,
    servedDownloads: () => sim.servedDownloads,
    close: async () => {
      // A group left mid-run keeps Chromium's download manager retrying, which
      // can stall a graceful close — force-kill the browser and bound every
      // step so a wedged socket can never hang the test run.
      const graceful = context.close().then(() => "closed").catch(() => "closed");
      const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 10_000));
      const outcome = await Promise.race([graceful, timeout]);
      if (outcome === "timeout") {
        try {
          context.browser()?.process()?.kill("SIGKILL");
        } catch {
          /* firefox has no process handle; the OS reaps it at runner exit */
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      await sim.close();
    },
  };
}

/**
 * Base URL of the built extension (chrome-extension://<id> or
 * moz-extension://<uuid>) — needed to open the popup page.
 */
export async function getExtensionBase(context: BrowserContext, browser: QaBrowser): Promise<string> {
  if (browser === "chromium") {
    let workers = context.serviceWorkers();
    if (workers.length === 0) {
      await context.waitForEvent("serviceworker", { timeout: 15_000 }).catch(() => undefined);
      workers = context.serviceWorkers();
    }
    if (workers.length === 0) throw new Error("ENVIRONMENT: extension service worker not found");
    const url = workers[0].url();
    return url.substring(0, url.indexOf("/", "chrome-extension://".length));
  }
  // Firefox MV2: background page carries the moz-extension UUID.
  let pages = context.backgroundPages();
  if (pages.length === 0) {
    await context.waitForEvent("backgroundpage", { timeout: 15_000 }).catch(() => undefined);
    pages = context.backgroundPages();
  }
  if (pages.length === 0) throw new Error("ENVIRONMENT: extension background page not found");
  const url = pages[0].url();
  return url.substring(0, url.indexOf("/", "moz-extension://".length));
}

/** Run a function inside the extension's background context (SW or bg page). */
export async function withExtensionBackground<T>(
  context: BrowserContext,
  browser: QaBrowser,
  fn: (target: { evaluate: (fn: () => unknown) => Promise<unknown> }) => Promise<T>,
): Promise<T> {
  let target: { evaluate: (fn: () => unknown) => Promise<unknown> };
  if (browser === "chromium") {
    let workers = context.serviceWorkers();
    if (workers.length === 0) {
      await context.waitForEvent("serviceworker", { timeout: 15_000 }).catch(() => undefined);
      workers = context.serviceWorkers();
    }
    if (!workers[0]) throw new Error("ENVIRONMENT: extension service worker not found");
    target = workers[0];
  } else {
    let pages = context.backgroundPages();
    if (pages.length === 0) {
      await context.waitForEvent("backgroundpage", { timeout: 15_000 }).catch(() => undefined);
      pages = context.backgroundPages();
    }
    if (!pages[0]) {
      // Firefox MV2: the background script exists, but Playwright does not
      // expose extension background pages on Firefox at all — this helper is
      // a Chromium-only seam. The extension itself is proven by the
      // content-script journeys (qa-01/02/05), so classify as HARNESS, not
      // ENVIRONMENT.
      throw new Error(
        "SKIPPED: HARNESS: Playwright does not expose extension background pages on Firefox (MV2); background-seam checks are Chromium-only — content-script journeys cover the extension",
      );
    }
    target = pages[0];
  }
  return fn(target);
}

// ---------------------------------------------------------------------------
// Console capture under the documented policy
// ---------------------------------------------------------------------------

export interface ConsoleCapture {
  /** Severe extension-origin problems — these fail the check. */
  severe: string[];
  /** Everything else, recorded for the artifact but never failing. */
  recorded: string[];
}

export function captureConsole(page: Page): ConsoleCapture {
  const capture: ConsoleCapture = { severe: [], recorded: [] };
  page.on("pageerror", (error) => {
    capture.severe.push(`pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      // Extension code logs with the [CQD prefix; a severe extension error is
      // exactly what a human tester would notice. Simulator/browser noise is
      // recorded only.
      const text = message.text();
      if (text.includes("[CQD") || text.includes("cqd")) {
        capture.severe.push(`console.error: ${text}`);
      } else {
        capture.recorded.push(`console.error: ${text}`);
      }
    } else if (message.type() === "warning") {
      capture.recorded.push(`console.warn: ${message.text()}`);
    }
  });
  return capture;
}

// ---------------------------------------------------------------------------
// Evidence collector
// ---------------------------------------------------------------------------

export interface CheckContext {
  browser: QaBrowser;
  checkId: string;
  runbookReference: string;
  /** Run id — create once per suite with newRunId(). */
  runId: string;
}

export class QaCheck {
  readonly context: CheckContext;
  private readonly startedAt = Date.now();
  private readonly screenshots: string[] = [];
  private readonly downloads: QaCheckResult["downloads"] = [];
  private readonly assertions: AssertionResult[] = [];
  private readonly page: Page;
  private readonly consoleCapture: ConsoleCapture;
  private step = 0;
  status: QaStatus = "passed";
  failureClass?: QaCheckResult["failureClass"];
  error?: string;

  constructor(context: CheckContext, page: Page, consoleCapture: ConsoleCapture) {
    this.context = context;
    this.page = page;
    this.consoleCapture = consoleCapture;
  }

  get dir(): string {
    return path.join(ARTIFACTS_ROOT, this.context.runId, this.context.browser, "checks", this.context.checkId);
  }

  async screenshot(name: string): Promise<string> {
    this.step += 1;
    const fileName = `${String(this.step).padStart(2, "0")}-${name}.png`;
    const outDir = path.join(this.dir, "screenshots");
    fs.mkdirSync(outDir, { recursive: true });
    const abs = path.join(outDir, fileName);
    await this.page.screenshot({ path: abs, fullPage: true });
    const rel = path.relative(ARTIFACTS_ROOT, abs);
    this.screenshots.push(rel);
    return rel;
  }

  assert(description: string, passed: boolean, details?: string): void {
    this.assertions.push({ description, passed, details });
    if (!passed && this.status === "passed") {
      this.status = "failed";
    }
  }

  expect(description: string, actual: unknown, expected: unknown): void {
    const passed = actual === expected;
    this.assert(description, passed, `actual: ${JSON.stringify(actual)}, expected: ${JSON.stringify(expected)}`);
  }

  addDownload(evidence: QaCheckResult["downloads"][number]): void {
    this.downloads.push(evidence);
  }

  fail(failureClass: QaCheckResult["failureClass"], message: string): void {
    this.status = "failed";
    this.failureClass = failureClass;
    this.error = message;
  }

  skip(reason: string): void {
    this.status = "skipped";
    this.error = reason;
    throw new Error(`SKIPPED: ${reason}`);
  }

  /** Apply the console policy: severe extension-origin problems fail the check. */
  applyConsolePolicy(): void {
    if (this.status === "passed" && this.consoleCapture.severe.length > 0) {
      this.status = "failed";
      this.failureClass = "PRODUCT";
      this.error = `severe extension console errors: ${this.consoleCapture.severe.join(" | ")}`;
    }
  }

  async write(): Promise<QaCheckResult> {
    this.applyConsolePolicy();
    const result: QaCheckResult = {
      checkId: this.context.checkId,
      runbookReference: this.context.runbookReference,
      browser: this.context.browser,
      status: this.status,
      failureClass: this.status === "failed" ? this.failureClass ?? "PRODUCT" : undefined,
      durationMs: Date.now() - this.startedAt,
      screenshots: this.screenshots,
      consoleErrors: this.consoleCapture
        ? [...this.consoleCapture.severe, ...this.consoleCapture.recorded]
        : [],
      downloads: this.downloads,
      assertions: this.assertions,
      error: this.error,
      runId: this.context.runId,
    };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    return result;
  }
}

/** Run-id: sortable, filesystem-safe. One per full QA run. */
export function newRunId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

export function getRunId(suiteRunId?: string): string {
  return suiteRunId ?? newRunId();
}

// ---------------------------------------------------------------------------
// Service-worker probe: record the background download machine's
// chrome.downloads calls + onChanged transitions where they actually run.
//
// zvte findings (2026-11-06, bisected):
// 1. MV3 service workers idle-restart (~30s without events). The original
//    probe kept records in a JS global and patched chrome.downloads once —
//    a restart wipes both, and any onChanged firing while no listener is
//    attached is lost forever. Terminal continuity now comes from
//    chrome.downloads.search(): the browser's downloads DB survives
//    restarts, so the reader synthesizes the terminal lines and the counts
//    stay monotonic across restart gaps.
// 2. Evaluating ANY script on the worker once per poll (even a no-op
//    installer re-arm) stalls the machine's download start while journeys
//    run back-to-back — reproduced locally 3/3 (the zero-byte case sat
//    queued, completed only after the 90s poll died), and install-once
//    passed 3/3. So the installer runs exactly once per WORKER OBJECT:
//    the reader re-arms only when findSw() hands back a different worker
//    (a restart), never during steady-state polling.
// 3. The reader never throws: while the worker is down it serves the
//    accumulated record set, so expect.poll keeps polling honestly instead
//    of crashing mid-restart.
// ---------------------------------------------------------------------------

export interface SwProbe {
  downloads: string[];
}

type ProbeChrome = {
  downloads: {
    download: (opts: unknown, cb?: (id?: number) => void) => void;
    onChanged: {
      addListener: (fn: (delta: { id: number; state?: { current: string } }) => void) => void;
    };
    search: (query: unknown) => Promise<Array<{ id: number; state?: string }>>;
  };
  runtime: { lastError?: { message?: string } };
};

export async function instrumentSw(
  context: BrowserContext,
  swUrlMatch: string,
): Promise<() => Promise<SwProbe>> {
  const findSw = (): Worker | undefined =>
    context.serviceWorkers().find((w) => w.url().includes(swUrlMatch));
  let sw: Worker | undefined = findSw();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15_000 }).catch(() => undefined);
  if (!sw) {
    // Firefox MV2 runs no extension service worker and Playwright does not
    // expose its background page — Chromium-only seam, HARNESS classification.
    throw new Error(
      "SKIPPED: HARNESS: no extension service worker — Playwright does not expose Firefox MV2 background contexts; background-seam probes are Chromium-only — content-script journeys cover the extension",
    );
  }
  await sw.evaluate(installSwProbe);
  let lastWorker: Worker = sw;
  // Authoritative record set, deduped Node-side and never shrinking: live
  // lines from the current worker life plus search()-synthesized terminal
  // lines from every prior life.
  const seenLines = new Set<string>();

  const reader = async (): Promise<SwProbe> => {
    let worker: Worker | undefined = findSw();
    if (!worker) {
      // Mid-restart: the worker comes back on its own event stream.
      worker = await context
        .waitForEvent("serviceworker", { timeout: 5_000 })
        .catch(() => undefined);
    }
    if (worker) {
      try {
        // Re-arm ONLY on a worker change (a restart): flags are JS globals
        // and reset with the worker, so the fresh life needs one install.
        // Steady-state polls run NO installer evaluate — see zvte finding 2.
        if (worker !== lastWorker) {
          await worker.evaluate(installSwProbe);
          lastWorker = worker;
        }
        const sources = await worker.evaluate(async () => {
          const w = self as unknown as {
            __cqdProbeMemory?: string[];
            chrome: ProbeChrome;
          };
          const memory = w.__cqdProbeMemory ?? [];
          let searched: string[] = [];
          try {
            const items = (await w.chrome.downloads.search({})) as Array<{
              id: number;
              state?: string;
            }>;
            searched = items
              .filter((item) => item.state === "complete" || item.state === "interrupted")
              .map((item) => `onChanged id=${item.id} state=${item.state}`);
          } catch {
            // search unavailable: fall back to the live-captured lines only.
          }
          return { memory, searched };
        });
        for (const line of [...sources.searched, ...sources.memory]) {
          seenLines.add(line);
        }
      } catch {
        // Evaluate raced a restart — the seen set keeps its history and the
        // next poll reconciles again.
      }
    }
    const downloads = [...seenLines];
    if (downloads.length > 5000) seenLines.clear();
    return { downloads };
  };
  return reader;
}

/** Runs INSIDE the extension service worker. Called once per worker life. */
function installSwProbe(): void {
  const w = self as unknown as {
    __cqdProbePatched?: boolean;
    __cqdProbeListening?: boolean;
    __cqdProbeMemory?: string[];
    chrome: ProbeChrome;
  };
  // Current-life records: synchronous, always works.
  w.__cqdProbeMemory ??= [];
  const memory = w.__cqdProbeMemory;
  const push = (line: string): void => {
    memory.push(line);
    if (memory.length > 2000) memory.splice(0, memory.length - 2000);
  };
  const api = w.chrome.downloads;
  if (!w.__cqdProbePatched) {
    w.__cqdProbePatched = true;
    const orig = api.download.bind(api);
    api.download = (opts: unknown, cb?: (id?: number) => void) => {
      push(`start ${JSON.stringify(opts).slice(0, 140)}`);
      return orig(opts, (id?: number) => {
        push(`callback id=${id} err=${w.chrome.runtime.lastError?.message ?? "none"}`);
        cb?.(id);
      });
    };
  }
  if (!w.__cqdProbeListening) {
    w.__cqdProbeListening = true;
    api.onChanged.addListener((delta) => {
      push(`onChanged id=${delta.id} state=${delta.state ? delta.state.current : "?"}`);
    });
  }
}
