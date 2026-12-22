# Cloudflare free plan budget plan

Date: 2026-12-22. All figures are from Cloudflare analytics and the official limit pages on that date.

## Why this exists

Every limit below is for the whole Cloudflare account. All applications share them.

| Resource | Free limit a day | This project on 2026-12-20 and 21 | Over the limit |
|---|---|---|---|
| Worker requests, Pages Functions included | 100,000 | 129,000 to 134,000 | Error 1027 |
| Durable Object rows written | 100,000 | 99,603 on the 20th, 102,851 on the 22nd | All object calls fail |
| Durable Object requests | 100,000 | 15,900 on the 22nd (partial day) | Object calls fail |
| KV writes | 1,000 | 220 to 430 | Writes fail |
| KV reads | 100,000 | 330 to 630 | Reads fail |
| D1 rows written | 100,000 | under 25 | Queries fail |
| Cron triggers | 5 in total | 2 | Deploy fails |
| Workers Logs ingest | 0.5 GB | not measured | Logs stop |

The limits reset at 00:00 UTC. R2 bills you over its free tier. It does not block.

Sources: [Workers](https://developers.cloudflare.com/workers/platform/limits/),
[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[KV](https://developers.cloudflare.com/kv/platform/pricing/),
[D1](https://developers.cloudflare.com/d1/platform/pricing/),
[logs](https://developers.cloudflare.com/observability/pricing/).

## Causes

1. The extension queue never empties. `/track` answered with the archive mark, which moves once a day. Each wake of the extension posted again, with one event.
2. A failed download count report is sent again on every wake.
3. A degraded `/changelog` answer makes version 1.9.23 retry each hour.
4. Every write request stored 7 values, changed or not.
5. The 5 minute cron failed on all 288 daily runs and wrote to KV each time.

## Targets

One application must use at most one fifth of each limit. That leaves room for four more.

| Resource | Target a day |
|---|---|
| Worker requests | under 20,000, and under 2 for each user |
| Durable Object rows written | under 20,000 |
| KV writes | under 200 |

## Phase 1: worker only

This applies to all installed versions as soon as it deploys.

- [x] Store only the values that changed. A track batch writes 3 rows, not 7.
- [x] Confirm stored events in the `/track` answer, so clients empty their queues.
- [x] Answer a count report with success when storage fails.
- [x] Cache `/changelog` in the browser for 12 hours.
- [x] Remove the 5 minute cron.

Estimate, not measured: 5,000 to 10,000 requests and under 30,000 rows a day.

Measure one full day after the deploy. Compare with the targets.

## Phase 2: website and automation

- Add `_routes.json`, so static files do not start a Pages Function.
- Send one analytics beacon when a page closes, not two. Send it without a preflight request.
- Remove the forced snapshot request on each page load.
- Run the GitHub endpoint monitor every 6 hours, and stop it posting events to production.
- Set Workers Logs sampling to 0.1.
- Find the client with the user agent `node`. It sends about 4,600 requests a day.

## Phase 3: extension, needs a store release

- Wait 24 hours after a failed count report (`count-reporter.ts`).
- Remove each confirmed event from the queue (`flush.ts`).
- Do not record `entitlement_check` when there is no key (`activate.ts`).
- Accept any `ok` changelog answer as a completed check (`update-dot.ts`).
- Send events once a week, and only when there are downloads to report.

## Phase 4: before the next growth step

- `downloadCounts` sits in one stored value. Near 20,000 installs it can pass the 2 MB limit, and then every write fails. Move it to one row for each install. This is an estimate.
- Buffer writes for 30 seconds if rows are still above the target.

## Rules for every new application

1. Serve pages as static assets. They are free and have no limit.
2. A client sends nothing on wake or on a timer without new data.
3. A client waits after a failure. It does not retry on the next event.
4. The server confirms what it stored.
5. Write only changed values. Batch writes.
6. Set `Cache-Control` on every public answer.
7. Check the daily usage in Cloudflare one day after each release.
