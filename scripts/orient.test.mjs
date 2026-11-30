// Minimal test for scripts/orient (run: node --test scripts/orient.test.mjs).
// Contract: exit 0, <=15 lines, first two lines are "branch:" and "last:".
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const orient = join(root, "scripts", "orient");

test("orient prints the hidden-file count when more than six files are dirty", () => {
  const dir = mkdtempSync(join(tmpdir(), "cqd-orient-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q");
  git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "init");
  for (let i = 1; i <= 8; i += 1) writeFileSync(join(dir, `dirty-${i}.txt`), "x");

  // /bin/bash is version 3.2 on macOS. That version lost the count.
  const r = spawnSync("/bin/bash", [orient], { encoding: "utf8", cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dirty:  8 files/);
  assert.match(r.stdout, /\.\.\. 2 more/);
});

test("orient exits 0 and prints an orientation header", () => {
  const r = spawnSync(orient, { encoding: "utf8", cwd: root });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.ok(lines.length >= 3, "expected at least branch/last/dirty lines");
  assert.match(lines[0], /^branch: /);
  assert.match(lines[1], /^last: /);
  assert.match(lines[2], /^dirty:  \d+ files/);
});

test("orient output stays within the 15-line budget", () => {
  const r = spawnSync(orient, { encoding: "utf8", cwd: root });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.ok(lines.length <= 15, `output too long: ${lines.length} lines\n${r.stdout}`);
});

test("check rejects an unknown workspace with exit 2", () => {
  const r = spawnSync(join(root, "scripts", "check"), ["bogus"], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /unknown workspace/);
});
