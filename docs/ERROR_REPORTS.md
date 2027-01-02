# Error reports

The extension tells us when its own code fails. This page says what it sends, how
to read it, and why it works this way. The request was issue #1015.

## The path of a report

```text
page script ─┐
popup ───────┼─► reportProblem(place, error) ─► background: problem-log.ts
background ──┘                                      │ keeps the last 20 for Diagnostics
                                                    │ sends new ones, 2 to 30 minutes later
                                                    ▼
                            worker: POST /problems ─► D1 table "problems" (90 days)
                                                    └► PostHog, only with POSTHOG_KEY
```

A report holds `place`, `name`, `at`, `count`, the version, the browser and the
system. It never holds the error text, a page address, a file name or an install
ID. An error text can contain any of these. Both sides check the shape of each
field, so free text cannot get in.

The switch "Share anonymous usage stats" controls it. On Firefox the browser must
also allow it.

## Read the reports

1. Sign in to the dashboard and open **Extension problems** (`/dashboard/problems`).
   It shows the last 14 days. The problems that hit most installs come first.
2. Find the source line. Check out the version of the report, then run:

   ```bash
   git checkout v1.9.24 && pnpm install
   node tools/problem-source.mjs "content-scripts/v2_bootstrap.js:1:2345"
   ```

3. Look first at **`engine.no-buttons`**. The page has files, but V4 put no button on
   them. A sudden rise means that Google changed Classroom.

| Place | Meaning |
|---|---|
| `engine.no-buttons` | Files on the page and no button after 8 seconds |
| `engine.start`, `engine.update`, `engine.repair`, `engine.click-wiring` | V4 threw |
| `flags.detect`, `flags.render` | A comment or edited badge failed |
| `page.start` | The page script did not start |
| `page.uncaught`, `background.uncaught`, `popup.uncaught`, `options.uncaught` | An error that nothing caught |
| `jobs.*`, `background.reconcile`, `download.settled` | A saved download job failed |
| `download.refused` | The browser refused to start a download. The name is the reason: `NAME`, `URL`, `CANCELED`, `NETWORK`, `SERVER`, `FILE` or `OTHER` |
| `popup.draw`, `celebration.start` | A part of the interface failed |

A download that fails is not a problem of this kind. It is counted with its reason in
the usage stats, as before.

## Add a report

Call `reportProblem('area.what', error)` in the `catch`. Use a fixed name. Add it to
the table above. A `console.warn` beside it helps in development only: the production
build removes all console calls and fails if one is left.

## Limits

| Limit | Value | Reason |
|---|---|---|
| Problems from one page | 10 | A broken loop |
| The same problem from one install | Once a day | The table counts installs |
| Requests from one install | 3 a day | Free plan of the worker |
| New rows in the table | 500 a day | Made-up reports |

## Why not an SDK of PostHog or Sentry

- Their code would run in each Classroom tab. Ours is about 1 KB.
- They would receive data of students directly, with the IP address. Now only our own
  worker does.
- Their free plan is a limit for every user at once, for example on the day that
  Google changes a page.

PostHog has better screens. To use it, add a project key. No new extension version is
needed:

```bash
pnpm -C cloudflare-worker exec wrangler secret put POSTHOG_KEY
```

Before you do that, add PostHog to the third-party list in `PRIVACY.md` and on the
privacy page. The relay sends no IP address of a user and makes no person profile.
