# Phone layout, globe and worker quota release (2026-12-22 to 23)

## Result
Website and worker are live. `/health` returns 200 since 00:18 UTC on 2026-12-23.

## Merged
#1026 (website), #1027 (worker), #1028 (promote), #1029 (dependency overrides), #1030 (promote).

## Deploys
- Website: run 51174766355. Site uploaded. Post-deploy smoke failed on worker `/health` 502.
  Skipped in that run: post-deploy verification, search indexing notifications.
- Worker: 51174757722 failed (new advisories). 51200504992 failed (two time-dependent tests).
  51206327536 passed.
- Production release runs cancelled, so no store upload happened.

## Checks
- Live site at 390 px: menu, canvas globe, strip present.
- `/health` 200, `/changelog` cached 12 hours, one cron left.
- `verify-production.mjs` from this Mac: six text files failed to fetch; `curl` then returned 200 for all.
- Not tested: Safari, Firefox, a real phone. Daily request and row totals not yet measured.

## Open
- ejeo and 66d9 done. w6ds: measure one full day. 06yi: cached failed load. pv1n: clock-dependent test.
- Indexing notification not sent.

## Rollback
Redeploy the previous worker version or the previous Cloudflare Pages build.
