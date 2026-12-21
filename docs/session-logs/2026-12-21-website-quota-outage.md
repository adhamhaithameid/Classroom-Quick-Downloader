# 2026-12-21: website numbers, worker quota outage, performance and security

Worktree: `/Users/adhamhaithameid/Desktop/code/CQD-wt-site-review`, branch `fix/website-review` (from `origin/main` 7da8a7a7b). Nothing is committed, pushed, or deployed.

## Symptoms

- The website shows numbers from the March 2026 bootstrap file (18,437 downloads, 1,043 installs, 67 countries).
- Every call to `cqd-analytics.adhamhaithameid.workers.dev` returns HTTP 429 with `error code: 1027`. That code means the daily request limit is exceeded.
- The live site sends no CSP, HSTS, or X-Frame-Options header.

## Root causes (with evidence)

1. **Retry storm on `GET /changelog`.** The Durable Object exceeds its free-tier request cap. Log: "Exceeded allowed volume of requests in Durable Objects free tier", thrown from `scheduleNextMidnightAlarm` in `load()`. `/changelog` then fails. `extension/entrypoints/background/update-dot.ts` `checkNow` does not write `checkedAt` on failure, so every service-worker wake fetches again. In a 10-minute log sample, `/changelog` was 5,706 of about 5,750 requests. The worker uses its 100k/day quota by about 03:00 UTC every day since 2026-12-15 (GraphQL: about 35k requests per hour from 00:00 to 03:00, then 13 per hour).
2. **Inflated download counts.** Extension 1.9.21 sends `entitlement_check` analytics events. Unlicensed checks have the status `cancelled`. The worker counted every `/track` event as a download. The D1 archive holds 709,430 `entitlement_check` events and 1,454 `runtime_error` events. The public total was 990,331. The corrected total is about 270,400, which agrees with success plus fail (268,347).
3. **Chrome users = 0.** The Chrome Web Store now shows `<span>3K</span><span>users</span>`. The parser regex needed "digits users" in one text run.
4. **Missing security headers.** The free Workers quota is account-wide. When it runs out, the Pages `_worker.js` does not run, and Pages serves assets without the worker's headers. This is an inference: the live response has no headers that the worker code always sets.

## Changes

| Area | File | Change |
|---|---|---|
| Extension | `extension/entrypoints/background/update-dot.ts` | A failed check stamps `checkedAt` so that the next try waits 1 h. |
| Worker | `cloudflare-worker/src/index.ts` | `GET /changelog` uses one DO call per isolate every 10 min. It returns the last good body if the DO fails, and otherwise `{ok:true, entries:[]}`. Browser cache is 1 h. Every answer has the public CORS header (`*`). |
| Worker | `cloudflare-worker/src/download-types.ts` (new) | List of non-download file types (copy of the extension list). |
| Worker | `cloudflare-worker/src/downloads_do.ts` | Non-download events do not change the download, success, fail, cancelled, or country counters. One-time correction on load subtracts them from the stored `totalDownloads` (flag `nonDownloadCorrectionV1`). |
| Worker | `cloudflare-worker/src/archive-trends.ts` | The daily trend subtracts non-download types from archived buckets. |
| Worker | `cloudflare-worker/src/store-stats.ts` | The Chrome users parser accepts split tags and K/M suffixes. The real page now gives 3,000. |
| Website | `website/src/lib/api/publicSite.ts` | A 429 or network error stops the 4-route fallback chain after 1 request. Also fixes an unhandled promise rejection. |
| Website | `website/src/lib/components/MediaLoader.svelte` | The hidden skeleton stops its 2 infinite animations (8 animations on the home page). |
| Website | `website/static/favicon.ico` | 198 KB to 15 KB (16, 32, 48 px only). |
| Website | `website/static/_worker.js`, `website/static/_headers` (new) | Hashed `/_app/immutable/` assets are cached for 1 year. Static fallback for security headers. |
| Website | `website/src/app.html` | Adds `mobile-web-app-capable` (console deprecation warning). |
| Website | `website/scripts/generate-bootstrap-snapshot.mjs` | Same Chrome parser fix. |

Test contract change: `cloudflare-worker/tests/security.test.ts` expected `runtime_error` to count as a download failure. The new contract records it in `byType` and `byErrorType` only.

## Verification

- `scripts/check website`: typecheck and test pass. `scripts/check cloudflare-worker`: typecheck, lint, and test pass (1,250+ tests). `scripts/check extension`: typecheck and test pass.
- A late check found that the first `/changelog` handler version dropped the CORS header (`ACAO null`). Extension fetches would have failed. Fixed, and the test now asserts the header.
- New tests fail before the fix and pass after it: update-dot back-off (2), changelog shield (3), non-download counters (2), trend subtraction (1), Chrome markup (2), snapshot fallback chain (2), immutable cache (1).
- Browser: the dot-matrix footer wordmark under a pointer sweep gives p50 16.7 ms and p95 17.3 ms frames with no long tasks. The 539 px layout has no horizontal overflow. After the MediaLoader fix, 0 skeleton animations run (before: 8).
- Production build on a 4x CPU throttle: LCP 2.2 s (the hero H1), CLS 0.005, TBT 554 ms. Desktop LCP is 0.8 s. The main cost is the 179 ms hydration task of the 4,400-line overview page.
- Not run: `ocbi impact` (its `ollama` provider is not configured) and Lighthouse (npm network error).

## Blast radius

- Worker deploy: `/changelog` gets new cache headers and can return empty entries while the DO is down. The public download total drops from about 990k to about 270k one time. Map country counts before 2026-12-21 stay inflated, because per-country data cannot be split by type.
- Extension release: changes only the retry timing of the update dot.
- Website: cache headers for hashed assets, a smaller favicon, and fewer worker calls when the worker fails.

## Rollback

- Worker: `wrangler rollback` to version `d8649917-2f3d-4c96-9a61-cd6d000c8474`. The `nonDownloadCorrectionV1` flag stays in DO state, and the old code ignores it. The corrected total stays lower.
- Website: redeploy the previous Pages deployment.
- Extension: the store keeps the previous version.

## Next steps (need the owner)

1. Approve commit, push, and PR.
2. Deploy the worker. This stops the storm for every installed extension version.
3. After the quota resets (00:00 UTC), run `node website/scripts/generate-bootstrap-snapshot.mjs` to refresh the fallback numbers.
4. Release the extension with the back-off fix.
5. Separate follow-up: `persist()` writes 7 storage keys on every `/track`. This uses the DO free-tier write budget.

## Second pass (same day, after owner approval)

- Footer dot wordmark: drag and the home spring now scale with frame time (`Math.pow(DRAG, df)`), and velocity integrates with `df`. Simulation: before, a 120 Hz screen scattered dots 40% farther than 60 Hz (105.7 px against 75.6 px). After, the gap is 8% (82 px against 75.6 px). Frame cost at full CPU: p95 3.2 ms, inside the 8.3 ms budget of a 120 Hz frame.
- Bootstrap snapshot refreshed from the live KV snapshot with corrections: 268,347 downloads (success + fail), 3,265 installs (Chrome 3,000), and 134 countries after removing non-download events per archived batch.
- Stale numbers: when the worker is down, a stored snapshot older than the bootstrap file is replaced by the bootstrap file.
- UI review of 29 pages × 2 widths by 4 reviewers. Fixed: SEO template (FAQ card, table borders, mobile table scroll, centred hero, larger h1 and buttons), es/it template strings and sentence-case headings, changelog mobile overflow and repeated highlights, privacy icons keyed by section.
- Extension version 1.9.22 for the store release of the update-check back-off.
- Not fixed (reported): emails2 preview cuts 10 px on mobile; whole-green h1 on faq, privacy, uninstall, changelog and 404; Title Case headings on English SEO pages; emoji icons on faq, privacy and uninstall; duplicate install CTA on uninstall.
- The owner expected about 1,000,000 downloads. The data does not support that number: about 710,000 of the 990,331 counted events were entitlement checks, not downloads.
