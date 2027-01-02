import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeEntities,
  fetchStoreReviews,
  isDeveloperAuthored,
  mergeStoreReviews,
  parseAbsoluteDateUtc,
  parseChromeReviewsPage,
  parseFirefoxRatings,
  sanitizeReviewText,
  type StoreReview,
} from "../src/store-reviews";

const FIXTURES = join(__dirname, "fixtures/store-reviews");
const chromeHtml = readFileSync(join(FIXTURES, "cws-reviews.html"), "utf8");
const firefoxJson = readFileSync(join(FIXTURES, "amo-ratings.json"), "utf8");
const NOW = Date.UTC(2026, 8, 20); // 2026-09-20

describe("sanitize guards", () => {
  it("strips markup, decodes entities, and clamps length", () => {
    expect(sanitizeReviewText("<b>thanks</b> broo.")).toBe("thanks broo.");
    expect(sanitizeReviewText("a &amp; b &lt;script&gt;")).toBe("a & b <script>");
    const long = sanitizeReviewText("x".repeat(6000));
    expect(long.length).toBeLessThanOrEqual(5000);
    expect(long.endsWith("…")).toBe(true);
  });

  it("flags the developer identity but keeps same-first-name reviewers", () => {
    expect(isDeveloperAuthored("Adham Haitham Eid")).toBe(true);
    expect(isDeveloperAuthored("adham haitham")).toBe(true);
    expect(isDeveloperAuthored("Adham Ahmed")).toBe(false);
    expect(isDeveloperAuthored("Adham 320230021")).toBe(false);
  });

  it("parses absolute store dates", () => {
    expect(parseAbsoluteDateUtc("Sep 7, 2026")).toBe(Date.UTC(2026, 8, 7));
    expect(parseAbsoluteDateUtc("nope")).toBeNull();
  });

  it("decodes numeric and named entities without executing markup", () => {
    expect(decodeEntities("&#39;&amp;&#x27;")).toBe("'&'");
  });
});

describe("chrome reviews page parser", () => {
  const reviews = parseChromeReviewsPage(chromeHtml, NOW);

  it("extracts the newest server-rendered reviews with ratings", () => {
    expect(reviews.length).toBeGreaterThan(3);
    for (const review of reviews) {
      expect(review.rating).toBeGreaterThanOrEqual(1);
      expect(review.rating).toBeLessThanOrEqual(5);
      expect(review.store).toBe("chrome");
      expect(review.reviewer.length).toBeGreaterThan(0);
      expect(review.reviewUrl).toContain("chromewebstore.google.com");
    }
  });

  it("captures a known reviewer with avatar and absolute date", () => {
    const ashraful = reviews.find((r) => r.reviewer === "Ashraful Islam");
    expect(ashraful).toBeDefined();
    expect(ashraful?.rating).toBe(5);
    expect(ashraful?.text).toContain("thanks broo");
    expect(ashraful?.dateUtc).toBe(Date.UTC(2026, 8, 7));
    expect(ashraful?.avatarUrl ?? null).toMatch(/lh3\.googleusercontent\.com/);
  });

  it("never includes developer-authored entries", () => {
    for (const review of reviews) {
      expect(isDeveloperAuthored(review.reviewer)).toBe(false);
    }
  });

  it("keeps the full text of a long review with its line breaks", () => {
    const body = `${"long  line ".repeat(120).trim()}\n\nsecond part<br>third part`;
    const html = `<span class="LfYwpe">Reader</span><div aria-label="4 out of 5 stars"></div>Sep 7, 2026
      <p class="fzDEpf"><span>${body}</span></p>`;
    const [review] = parseChromeReviewsPage(html, NOW);
    expect(review.text).toBe(`${"long line ".repeat(120).trim()}\n\nsecond part\nthird part`);
  });

  it("returns empty for empty or review-less HTML", () => {
    expect(parseChromeReviewsPage("", NOW)).toEqual([]);
    expect(parseChromeReviewsPage("<html><body>nothing</body></html>", NOW)).toEqual([]);
  });
});

describe("firefox ratings API", () => {
  const reviews = parseFirefoxRatings(firefoxJson, NOW);
  const api = JSON.parse(firefoxJson) as {
    results: Array<{ id: number; score: number; body: string | null; created: string; user: { name: string } }>;
  };

  it("gives name, stars, date and text exactly as the API, also empty text", () => {
    expect(reviews).toHaveLength(api.results.length);
    for (const [i, source] of api.results.entries()) {
      expect(reviews[i]).toMatchObject({
        id: `firefox:${source.id}`,
        reviewer: source.user.name,
        rating: source.score,
        text: source.body ?? "",
        dateUtc: Date.parse(source.created),
        reviewUrl: `https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/reviews/${source.id}/`,
      });
    }
    expect(reviews.filter((r) => r.text === "")).toHaveLength(api.results.filter((r) => !r.body).length);
    expect(reviews.some((r) => r.text === "")).toBe(true);
  });

  it("keeps the 1-star review at 1 star with its own name and date", () => {
    const low = reviews.find((r) => r.id === "firefox:2727851");
    expect(low).toMatchObject({ rating: 1, reviewer: "Reviewer 2", dateText: "Jul 13, 2026" });
  });

  it("returns nothing for a broken answer", () => {
    expect(parseFirefoxRatings("<html>", NOW)).toEqual([]);
    expect(parseFirefoxRatings("{}", NOW)).toEqual([]);
  });

  it("overwrites the wrong entries that the page parser stored", () => {
    const wrong: StoreReview = { ...reviews[1], rating: 5, reviewer: "Somebody else", text: '", "' };
    const stale: StoreReview = { ...wrong, id: "firefox:1" };
    const merged = mergeStoreReviews([wrong, stale], reviews);
    expect(merged.filter((r) => r.store === "firefox")).toHaveLength(reviews.length);
    expect(merged.find((r) => r.id === wrong.id)).toEqual(reviews[1]);
  });
});

describe("merge guard rails", () => {
  const base: StoreReview = {
    id: "chrome:abc", store: "chrome", reviewer: "A", rating: 5, text: "t",
    reviewUrl: "https://x", avatarUrl: null, dateText: "", dateUtc: 1,
    helpful: null, fetchedAtUtc: 1,
  };

  it("adds new, updates known, and never drops previous entries", () => {
    const prev = [base, { ...base, id: "chrome:old", reviewer: "Old", dateUtc: 5 }];
    const fresh = [{ ...base, id: "chrome:abc", text: "updated", fetchedAtUtc: 9 }, { ...base, id: "chrome:new", reviewer: "New", dateUtc: 7 }];
    const merged = mergeStoreReviews(prev, fresh);
    expect(merged.map((r) => r.id).sort()).toEqual(["chrome:abc", "chrome:new", "chrome:old"]);
    expect(merged.find((r) => r.id === "chrome:abc")?.text).toBe("updated");
  });

  it("sorts newest first and caps the payload", () => {
    const many: StoreReview[] = Array.from({ length: 30 }, (_, i) => ({ ...base, id: `c:${i}`, dateUtc: i }));
    const merged = mergeStoreReviews([], many, 10);
    expect(merged.length).toBe(10);
    expect(merged[0].id).toBe("c:29");
  });

  it("keeps everything when fresh is empty (failed scrape)", () => {
    const prev = [base];
    expect(mergeStoreReviews(prev, [])).toEqual(prev);
  });
});

describe("fetchStoreReviews", () => {
  it("aggregates per-store parses and fails soft when both sources die", async () => {
    const okResponse = (body: string) => new Response(body, { status: 200 });
    const snapshot = await fetchStoreReviews(async (url) => {
      if (String(url).includes("chromewebstore")) return okResponse(chromeHtml);
      if (String(url).includes("addons.mozilla")) return okResponse(firefoxJson);
      return new Response("nope", { status: 500 });
    });
    expect(snapshot!.reviews.length).toBeGreaterThan(3);

    const dead = await fetchStoreReviews(async () => {
      throw new Error("down");
    });
    expect(dead).toBeNull();
  });
});
