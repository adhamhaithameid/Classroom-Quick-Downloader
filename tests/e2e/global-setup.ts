// filepath: tests/e2e/global-setup.ts
/**
 * ============================================================================
 * PLAYWRIGHT GLOBAL SETUP — Build Extension Before Tests
 * ============================================================================
 *
 * Builds the extension so real browsers can load it:
 * - Chromium: extension/.output/chrome-mv3 loaded via --load-extension.
 * - Firefox:  extension/.output/firefox-mv2 built here, installed at launch
 *             through the remote-debugging protocol by the QA harness.
 *
 * Chromium rebuild policy (S10 parked, bead 0fe; widened in a6m): the
 * chrome-mv3 build is reused only when its content hash (extension/src +
 * extension/entrypoints + extension/package.json + extension/wxt.config.ts +
 * the pnpm lockfile) matches the stamp in tests/e2e/.build-stamp
 * (gitignored); QA_FORCE_REBUILD=1 forces a rebuild. Chromium-only
 * guarantee: a stale build can no longer mask source or config changes.
 * The Firefox leg is still presence-only — a stale firefox-mv2 zip CAN be
 * reused — see ensureFirefoxProfile.
 *
 * @since v4.0.0
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";

const REPO_ROOT = path.resolve(__dirname, "../..");
const EXTENSION_DIR = path.join(REPO_ROOT, "extension");
const OUTPUT_DIR = path.join(EXTENSION_DIR, ".output/chrome-mv3");
const FIREFOX_OUTPUT_DIR = path.join(EXTENSION_DIR, ".output/firefox-mv2");
const FIREFOX_PROFILE_DIR = path.join(REPO_ROOT, "tests/e2e/.firefox-profile");
const BUILD_STAMP_PATH = path.join(REPO_ROOT, "tests/e2e/.build-stamp");
const FIREFOX_STAMP_PATH = path.join(EXTENSION_DIR, ".output/firefox.build-stamp");

/** Sources whose content the Chrome build depends on (repo-relative dirs). */
const FINGERPRINT_DIRS = ["src", "public", "entrypoints"];

/**
 * Single files whose content the Chrome build depends on (relative to
 * extension/). wxt.config.ts shapes the build itself; package.json pins
 * scripts/browsers. There is no extension/pnpm-lock.yaml — this is a pnpm
 * workspace with one lockfile at the repo root, so that is what is hashed.
 */
const FINGERPRINT_EXTENSION_FILES = ["package.json", "wxt.config.ts"];
/** Repo-root-relative single files included in the fingerprint. */
const FINGERPRINT_ROOT_FILES = ["pnpm-lock.yaml"];

/**
 * Cheap content fingerprint of the sources the Chrome build depends on:
 * extension/src + extension/entrypoints + extension/package.json +
 * extension/wxt.config.ts + pnpm-lock.yaml. sha1 over each file's path and
 * bytes (~hundreds of small files, single-digit ms) — deterministic across
 * checkouts, unlike mtime comparisons.
 */
export function computeBuildFingerprint(): string {
  const hash = createHash("sha256");
  const addFile = (absPath: string, relPath: string): void => {
    hash.update(relPath);
    hash.update("\0");
    hash.update(fs.readFileSync(absPath));
    hash.update("\0");
  };
  const walk = (absDir: string, relDir: string): void => {
    const entries = fs.readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const abs = path.join(absDir, entry.name);
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) addFile(abs, rel);
    }
  };
  for (const file of FINGERPRINT_EXTENSION_FILES) {
    addFile(path.join(EXTENSION_DIR, file), `extension/${file}`);
  }
  for (const file of FINGERPRINT_ROOT_FILES) {
    addFile(path.join(REPO_ROOT, file), file);
  }
  for (const dir of FINGERPRINT_DIRS) {
    walk(path.join(EXTENSION_DIR, dir), dir);
  }
  return hash.digest("hex");
}

/**
 * Rebuild decision (S10 parked item, bead 0fe hazard): a stale
 * .output/chrome-mv3 used to mask source changes because presence alone
 * skipped the rebuild. Now the build is reused only when a previous
 * global-setup stamped the SAME source fingerprint into
 * tests/e2e/.build-stamp (gitignored); QA_FORCE_REBUILD=1 always rebuilds.
 */
export function shouldRebuild(opts: {
  force: boolean;
  manifestExists: boolean;
  stamp: string | null;
  fingerprint: string;
}): boolean {
  if (opts.force) return true;
  if (!opts.manifestExists) return true;
  return opts.stamp !== opts.fingerprint;
}

function readBuildStamp(stampPath: string): string | null {
  try {
    return fs.readFileSync(stampPath, "utf-8").trim() || null;
  } catch {
    return null;
  }
}

/** Run an npm script in the extension workspace — argument-list form, no shell. */
function runExtensionScript(script: string, timeoutMs = 180_000): void {
  const result = spawnSync("pnpm", [script], {
    cwd: EXTENSION_DIR,
    stdio: "pipe",
    timeout: timeoutMs,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const stderr = result.stderr || result.stdout || "";
    throw new Error(`pnpm ${script} failed (exit ${result.status}):\n${stderr.slice(-2000)}`);
  }
}

function ensureChromeBuild(): void {
  const manifestPath = path.join(OUTPUT_DIR, "manifest.json");
  const force = process.env.QA_FORCE_REBUILD === "1";
  const fingerprint = computeBuildFingerprint();
  const stamp = readBuildStamp(BUILD_STAMP_PATH);
  if (!shouldRebuild({
    force,
    manifestExists: fs.existsSync(manifestPath),
    stamp,
    fingerprint,
  })) {
    console.log("✅ Chromium build up to date (source hash matches stamp), skipping rebuild");
    return;
  }
  const reason = force
    ? "QA_FORCE_REBUILD=1"
    : fs.existsSync(manifestPath)
      ? "source hash changed since stamp"
      : "no previous build";
  console.log(`\n🔨 Building extension for Chromium (MV3) — ${reason}...`);
  runExtensionScript("build");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Extension manifest not found at ${manifestPath}`);
  }
  // Stamp only after a verified build so a failed build never poisons it.
  fs.writeFileSync(BUILD_STAMP_PATH, `${fingerprint}\n`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  console.log(`📦 Extension v${manifest.version} ready for testing\n`);
}

/**
 * Firefox has no --load-extension: the harness installs the built UNPACKED
 * firefox-mv2 dir through the remote-debugging protocol at launch (see
 * launchFirefoxContext in tests/e2e/qa/harness.ts — a temporary protocol
 * install ignores signing, so no AMO-signed xpi is needed). A profile-seeded
 * xpi is pointless: Playwright's bundled Firefox sanitizes the profile at
 * startup and never scans it (w5r6, run 43708840367). This setup therefore
 * only makes sure the Firefox build exists, is made from the current sources
 * (an old one hid real failures), and writes the profile prefs.
 */
function ensureFirefoxProfile(): void {
  const outputDir = path.join(EXTENSION_DIR, ".output");
  const manifestPath = path.join(FIREFOX_OUTPUT_DIR, "manifest.json");
  const listFirefoxZips = () =>
    fs.existsSync(outputDir)
      ? fs.readdirSync(outputDir).filter((f) => f.endsWith("-firefox.zip"))
      : [];
  let firefoxZips = listFirefoxZips();
  const fingerprint = computeBuildFingerprint();
  const rebuild = shouldRebuild({
    force: process.env.QA_FORCE_REBUILD === "1",
    manifestExists: fs.existsSync(manifestPath) && firefoxZips.length > 0,
    stamp: readBuildStamp(FIREFOX_STAMP_PATH),
    fingerprint,
  });
  if (rebuild) {
    console.log("\n🔨 Building extension for Firefox (MV2)...");
    runExtensionScript("firefox"); // wxt build -b firefox && wxt zip -b firefox
    if (fs.existsSync(manifestPath)) fs.writeFileSync(FIREFOX_STAMP_PATH, `${fingerprint}\n`);
    // Re-scan after the build: the pre-build scan is empty on fresh runners.
    firefoxZips = listFirefoxZips();
  }

  // The harness consumes the UNPACKED dir (withExtension reads manifest.json).
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Firefox build not found at ${FIREFOX_OUTPUT_DIR} — run pnpm -C extension run firefox first.`);
  }

  writeFirefoxUserPrefs();
  console.log("✅ Firefox build ready (protocol install happens at launch)\n");
}

/** user.js prefs: allow the unsigned MV2 build at startup, every start. */
function writeFirefoxUserPrefs(): void {
  fs.mkdirSync(FIREFOX_PROFILE_DIR, { recursive: true });
  const userJs = [
    'user_pref("xpinstall.signatures.required", false);',
    'user_pref("extensions.autoDisableScopes", 0);',
    'user_pref("extensions.enabledScopes", 15);',
    'user_pref("extensions.experiments.enabled", true);',
  ].join("\n");
  fs.writeFileSync(path.join(FIREFOX_PROFILE_DIR, "user.js"), `${userJs}\n`);
}

export default async function globalSetup(): Promise<void> {
  ensureChromeBuild();

  const projects = (process.env.PLAYWRIGHT_PROJECTS ?? "").split(",").filter(Boolean);
  const firefoxProjects = ["qa-firefox"];
  if (projects.length === 0 || projects.some((p) => firefoxProjects.includes(p))) {
    ensureFirefoxProfile();
  }
}
