/**
 * Detection-path baseline benchmarks (bead 349q).
 *
 * Measures the per-scan hot functions against a synthetic Classroom feed:
 * 30 posts (2 with comment/edited signals), the shape one MutationObserver
 * burst rescans. No assertions on purpose — timing output only, so the bench
 * can never flake. Run: pnpm -C extension bench
 */
import { test } from "vitest";
import { scoreComments, scoreEdited } from "../src/detect/keyword/keyword-scoring";
import { sanitizeFileName } from "../src/core/name/sanitize";
import { isExcludedText } from "../src/v2/decision/exclusion-engine";

const POSTS = 30;
const ITERS = 200;

function makeFeed(): HTMLElement[] {
  const posts: HTMLElement[] = [];
  for (let i = 0; i < POSTS; i++) {
    const post = document.createElement("div");
    post.className = "n4xnA";
    const title = document.createElement("span");
    title.textContent = `Week ${i}: quadratic probing assignment walkthrough`;
    post.appendChild(title);
    for (let a = 0; a < 3; a++) {
      const anchor = document.createElement("a");
      anchor.setAttribute("aria-label", `attachment: slides${a}.pdf`);
      anchor.href = "https://drive.google.com/file/d/1AbC/view";
      anchor.textContent = `slides${a}.pdf`;
      post.appendChild(anchor);
    }
    if (i % 15 === 0) {
      const comments = document.createElement("span");
      comments.textContent = "2 class comments";
      post.appendChild(comments);
      const edited = document.createElement("span");
      edited.textContent = "Edited";
      post.appendChild(edited);
    }
    posts.push(post);
  }
  return posts;
}

// tests/setup.ts installs fake timers, so Date.now/performance.now are frozen.
// hrtime is not faked — it is the only honest clock in the vitest sandbox.
function bench(name: string, fn: () => void): number {
  fn(); // warm-up (module caches, JIT)
  const t0 = process.hrtime.bigint();
  fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  // eslint-disable-next-line no-console
  console.log(`bench ${name}: ${ms.toFixed(1)}ms total`);
  return ms;
}

test("baseline: keyword scoring over a 30-post feed", () => {
  const feed = makeFeed();
  const once = () => {
    for (const post of feed) {
      scoreComments(post, "en");
      scoreEdited(post, "en");
    }
  };
  const run = () => {
    for (let i = 0; i < ITERS; i++) once();
  };
  const ms = bench(`scoreComments+scoreEdited x${POSTS} posts x${ITERS} iters`, run);
  console.log(`bench per-post scoring pair: ${(ms / (ITERS * POSTS)).toFixed(3)}ms`);
});

test("baseline: sanitizeFileName on 5000 names", () => {
  const names = Array.from({ length: 5000 }, (_, i) => `Lecture ${i % 40} - notes (week ${i % 7}).pdf`);
  bench("sanitizeFileName x5000", () => {
    for (const n of names) sanitizeFileName(n, "en");
  });
});

test("baseline: exclusion checks on 5000 texts", () => {
  const texts = Array.from({ length: 5000 }, (_, i) =>
    i % 9 === 0 ? "Google Classroom header" : `student answer paragraph ${i} with words`,
  );
  bench("isExcludedText x5000", () => {
    for (const t of texts) {
      isExcludedText(t, "comment");
      isExcludedText(t, "edited");
    }
  });
});
