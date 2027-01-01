# Stats marquee fix and website release (2026-12-22)

## Result
The fix is live. The stats strip moves on the live home page. Worker `/health` returns 502.

## Cause
The strip animation started only after the map chunks loaded. They load only near the map section.

## Actions
- Changed `website/src/routes/overview/+page.svelte`.
- Merged #1024 to `main` and #1025 to `production`.
- Cancelled production run 51131023049, because it planned an Edge Add-ons upload.
- Ran `website-deploy.yml` on `production` (run 51131102001) and approved it.
- Removed the temporary worktree `../CQD-wt-marquee` and the duplicate local edit.

## Checks
- Website typecheck and tests: pass. #1025 release gates: pass.
- Live page, Chromium 1440 px: the strip moved 67 px in 1.5 s.
- Deploy run: **failed** at post-deploy smoke checks (worker `/health` 502). The site artifact was already deployed.
- Skipped in that run: post-deploy verification, search indexing notifications.
- Manual `verify-production.mjs`: all pages pass. Fail: worker `/health`, robots.txt fetch, legacy redirect fetch.
  A later `curl` of robots.txt returned 200.
- Not tested: Safari, Firefox, a real phone, the swipe gesture.

## Open
- Bead Classroom-Quick-Downloader-w6ds: worker `/health` 502. Cause not confirmed.

## Blast radius and rollback
Home and `/overview` pages only. To roll back, redeploy the previous Cloudflare Pages build.
