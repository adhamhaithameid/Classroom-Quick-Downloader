# Backups & Data Portability

Last updated: 2027-01-02
Owner: CQD platform maintainers

This is the canonical document for how the project's analytics data is backed
up, where every copy lives, how the Google Sheet integration works, and how to
restore or export everything. The data plane is fully Cloudflare-resident
(D1 + Durable Object + KV); this document exists so that a Cloudflare incident
— billing lapse, account lockout, accidental deletion — cannot take the data
history with it.

---

## 1. What data exists, and where

| Data | Primary store | Backed up daily? |
| --- | --- | --- |
| Extension download analytics (aggregated batch envelopes) | D1 `SITE_CACHE_DB` → `event_archive` table | ❌ not in Git: private Google Sheet (§3) and the daily sums |
| Daily history (sums for each day: files, failures, reasons, splits) | D1 `SITE_CACHE_DB` → `daily` table, never pruned | ✅ `backups/latest/daily.csv` (days older than 3 days, no group under 5) |
| Live counters (downloads, countries, browser/OS/language breakdowns) | Durable Object state | ✅ `backups/latest/do-storage.json` (redacted mode) |
| Website telemetry (CTA/map/error events) | Durable Object queue → D1 archive | ❌ not in Git: private Google Sheet (§3) |
| Uninstall feedback | Durable Object (`analytics_uninstall` shard) | ❌ never in the public backup; totals only |
| Public website snapshot (last-good) | KV `site:v1:snapshot` | ✅ `backups/latest/public-snapshot.json` |
| Store stats + scrape health + trends | KV `site:v1:store-stats` / `scrape-health` / `trends` | ❌ regenerable — scraper rebuilds these automatically |
| Bootstrap snapshot (first-paint fallback) | Git: `website/static/data/bootstrap-snapshot.json` | ✅ by definition (committed) |

Nothing analytics-related lives outside Cloudflare *except* the backups
described here.

---

## 2. The daily backup workflow

`.github/workflows/data-backups.yml` — runs daily at **04:17 UTC** (and on
demand via `workflow_dispatch`).

Steps:

1. **D1 export** — `wrangler d1 execute cqd_site_cache --remote --json` selects
   every row of `event_archive`. `cqd_site_cache` is the database NAME from
   `cloudflare-worker/wrangler.toml`; `SITE_CACHE_DB` is only the worker
   binding and `d1 execute` does not resolve it. The `CLOUDFLARE_API_TOKEN`
   secret must carry the Account → D1 → Read permission, or the export fails
   with `Authentication error [code: 10000]`. If the table does not exist yet
   (fresh deployment), the step degrades to an empty sheet instead of failing.
2. **Sheet build** — `tools/backup-to-sheet.mjs` converts the rows to
   `event-archive.csv` plus a per-kind `backup-summary.csv`.
3. **DO state dump** — `GET /admin/storage-export?redacted=1` with the
   `DO_SHARED_SECRET` secret; writes `do-storage.json`. Redacted mode is an
   allow list (SEC-001): totals and settings only, and groups under 5 are
   `other`. It holds no install ID, no row of one event or person, no uninstall
   row and no admin data. Skips with a warning if the secret is absent.
4. **Public snapshot** — fetches `/api/public/website/snapshot` (no auth).
5. **Guard** — `tools/backup-guard.mjs` drops a file that holds a private key,
   and the run ends red. While the live worker is older than this rule, each
   run is red and holds no `do-storage.json`. A missing or smaller file keeps
   the copy of the last good day.
6. **Commit** — the `data-backups` branch is `main` plus one commit, force
   pushed, so old private rows do not stay in its history. It holds
   `backups/latest/` and one copy for each month in `backups/monthly/<YYYY-MM>/`
   (`daily.csv` and `do-storage.json`). The event archive is not committed.
   Commits from before this rule stay readable on GitHub by their SHA.
7. **Google Sheets push (optional)** — overwrites the configured Google Sheet
   with the full archive (see §3). Skipped unless credentials are configured.

### Files committed

| File | Contents |
| --- | --- |
| `backups/latest/daily.csv` | One row per day, kind and key: ok, fail, people. Groups under 5 are `other` |
| `backups/latest/backup-summary.csv` | Per-kind totals (batches / events / weighted) |
| `backups/latest/do-storage.json` | Totals and settings of the Durable Object (allow list) |
| `backups/latest/public-snapshot.json` | Last public website snapshot |
| `backups/monthly/<YYYY-MM>/` | `daily.csv` and `do-storage.json` of the last good day of the month |

### Manual triggers

```bash
# Full pipeline (D1 export + sheet + DO dump + Google push):
gh workflow run data-backups.yml --repo adhamhaithameid/Classroom-Quick-Downloader

# Local sheet build only (no Cloudflare auth needed for the CSV step):
wrangler d1 execute cqd_site_cache --remote --json \
  "SELECT batch_id, kind, created_at_utc, event_count, weighted_count, archived_at_utc FROM event_archive ORDER BY created_at_utc ASC" \
  > /tmp/event-archive.json
node tools/backup-to-sheet.mjs /tmp/event-archive.json /tmp/backups
```

---

## 3. Google Sheets integration

The daily workflow also overwrites the project's Google Sheet with the full
archive, restoring the export the retired Oracle backend used to perform.

- **Sheet:** configured via the `GOOGLE_SHEETS_ID` Actions secret (URL not
  committed — the sheet ID is access-grant material).
- **Range:** `Sheet1!A1` (override with the `GOOGLE_SHEETS_RANGE` Actions
  variable). The write is a full `values.update` from A1 — the sheet always
  mirrors the whole archive; stale rows below the data range are not cleared.
- **Auth:** Google service account, RS256 JWT → OAuth2 token → Sheets API v4.
  Implemented with Node built-ins only (`tools/backup-to-sheet.mjs`) — no
  googleapis dependency.

### Configuration (GitHub secrets/vars, all set as of 2026-09-21)

| Name | Kind | Value |
| --- | --- | --- |
| `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON` | Secret | Full service-account JSON key (client_email redacted here; rotate via Google Cloud Console if it ever leaks) |
| `GOOGLE_SHEETS_ID` | Secret | Backing spreadsheet ID (redacted here) |
| `GOOGLE_SHEETS_RANGE` | Optional var | Defaults to `Sheet1!A1` |

**Access requirement:** the spreadsheet must be shared with the service
account's `client_email` (Editor role). The integration was verified
end-to-end on 2026-09-21 (live write + read-back).

**Rotation:** to rotate the key, create a new service-account key in Google
Cloud Console, then `gh secret set GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON < new-key.json`.
The private key file is kept locally outside the repo (never commit it).

---

## 4. Restore procedures

**Archive rows:** the CSV/JSON export is **not** a full copy of
`event_archive`. It has batch ids, times and counts, but no `payload`, so it
cannot rebuild the table or the daily history.
**Daily history → D1:** `daily.csv` holds the sums. Create the table from the
schema in `cloudflare-worker/src/board/history.ts` and import the rows. This is
the copy that keeps days, reasons and countries.

**DO state:** `do-storage.json` holds `analytics_state` with the totals and the
settings only. To restore the public numbers, seed a fresh DO with this key.
Events not yet archived, uninstall rows, IP allowlist and audit logs are not in
the backup. Add the allowlist again by hand.
**Website numbers with no Cloudflare at all:** the static site bundle carries
`bootstrap-snapshot.json`; serving `build/` from any static host restores the
public site with real (baked) numbers. Regenerate anytime with
`node website/scripts/generate-bootstrap-snapshot.mjs` (monthly auto-PR via
`.github/workflows/bootstrap-refresh.yml`).

**Not covered:** KV values other than the public snapshot are regenerable by
design (store stats re-scrape, trends recompute from the archive). The
`event_archive` rows themselves are the durable record; the DO buffer (not yet
archived events, up to the batch threshold) is the only window of potential
loss, bounded by the flush schedule.

---

## 5. Related

- Worker pipeline + Oracle-mirror restore runbook: `cloudflare-worker/README.md`
- Legacy architecture docs (`docs/DATA_FLOW_*`, `docs/ARCHITECTURE_EDGE_CACHE_ORACLE.md`)
  describe the retired Oracle-backed pipeline and are kept for history.
