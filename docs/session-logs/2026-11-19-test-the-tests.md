# Session log — test-the-tests 2026-11-19 (chat 7)

Worktree: /Users/adhamhaithameid/Desktop/code/CQD-wt-v3base, branch
`feat/v3-base-engine`. Brief: 2026-11-19 test-the-tests (Part A mutation,
Part B real-browser E2E, Part C decisions). Uncommitted by contract — the
owner commits. Scratchpad (all run artifacts):
`/private/tmp/claude-501/…/scratchpad/chat7/` (mutation logs, JSON reports,
E2E logs, UI screenshots, mutant lists).

## Interference disclosure — read this first

This chat started on the tree as left by chats 5 and 6 (uncommitted, BASE
9167c190). While it ran, the branch MOVED UNDER IT: the coordinator session
described in docs/session-logs/2026-11-19-v3-base-final-ledger.md (PR 934,
28 commits) completed overnight — including its own rounds 5–6 of mutation
killing, a rewrite of this chat's E2E spec (same path, four journeys,
committed), and product fixes for defects this chat diagnosed independently.
Everything below therefore separates three things:

1. **This chat's own evidence** (measured before the tree moved): the BEFORE
   mutation baseline, the red E2E run, the root-cause analysis of the
   union-count defect, and two uncommitted hardening test files.
2. **The tree's current state** (theirs + mine): the AFTER mutation run, the
   coverage gate, the committed E2E spec's green run, the UI walk.
3. **What the parallel effort already resolved**, so Part C does not
   re-propose landed work.

No `git` write and no `bd` write was performed by this chat. The commits on
the branch are NOT this chat's.

## Part A — mutation (before/after, quoted)

Method: Stryker 10 (vitest runner, perTest coverage) via a TEMPORARY config
in the scratchpad — the committed `extension/stryker.config.json` was never
edited. The config mutates exactly the six brief-named files (real paths:
`src/engines/engine-base.ts`, `src/engines/v3/file-reconciler.ts`,
`src/engines/v3/api/{token-source,capability,config,classroom-api-client}.ts`)
and points `incrementalFile` + reports at the scratchpad so the tracked
`.stryker/incremental.json` was never rewritten. Two CLI facts learned:
Stryker 10 takes the config file as a POSITIONAL argument (`--configFile`
errors), and the dry-run ceiling is `dryRunTimeoutMinutes` (the first run
died at the 5-minute default; 30 unblocked it).

### BEFORE (measured on the pre-round-5 tree; full log: mutation-before.log)

| File | total % | killed | timeout | survived | no-cov |
|---|---|---|---|---|---|
| All files | **61.19** (covered 73.52) | 360 | 1 | 130 | 99 |
| capability.ts | 72.62 | 61 | 0 | 20 | 3 |
| classroom-api-client.ts | 40.87 | 102 | 1 | 67 | 82 |
| config.ts | 76.19 | 80 | 0 | 16 | 9 |
| token-source.ts | 71.84 | 74 | 0 | 24 | 5 |
| file-reconciler.ts | 93.02 | 40 | 0 | 3 | 0 |
| engine-base.ts | 100.00 | 3 | 0 | 0 | 0 |

590 mutants. A `-t` scoped re-run (36 covering test files, 341-test dry run)
reproduced the table EXACTLY — proof that perTest planning was already
complete and the six files' mutants are covered by exactly those 65 test
files (203 distinct tests).

### AFTER (current tree — their commits + my two test files; mutation-after.log)

| File | total % | killed | timeout | survived | no-cov |
|---|---|---|---|---|---|
| All files | **91.89** | 813 | 3 | 72 | **0** |
| capability.ts | 98.99 | 98 | 0 | 1 | 0 |
| classroom-api-client.ts | 84.52 → **89.29**¹ | 210→222 | 3 | 39→27 | 0 |
| config.ts | 92.31 | 132 | 0 | 11 | 0 |
| token-source.ts | 93.81 | 303 | 0 | 20 | 0 |
| file-reconciler.ts | 98.53 | 67 | 0 | 1 | 0 |
| engine-base.ts | 100.00 | 3 | 0 | 0 | 0 |

888 mutants. ¹ The 84.52 row is the full AFTER run; a targeted re-run
(mutating client+config only, after this chat added six tests; log:
mutation-targeted.log) shows the client at **89.29%** — this chat's six
tests killed 12 survivors (39 → 27).

### Brief targets vs result

- token-source.ts target 100%: **93.81** — not met on the raw number. The
  file TRIPLED in size after the baseline (their round-5/6 work: exchange-URL
  allowlist, interactive re-auth); their ledger states "all reviewed files at
  100% once proven equivalent mutants are excluded" — the exclusion is a
  review-level action, not a Stryker config change, so raw runs still count
  the equivalent tail.
- capability.ts target 100%: **98.99** — one survivor.
- config.ts ≥90%: **92.31** — met.
- file-reconciler.ts ≥90%: **98.53** — met. engine-base.ts: 100% — met.
- classroom-api-client.ts ≥90%: **89.29** after this chat's tests — 0.71
  short; the 27 survivors are the hostile-payload optional-chain tail
  (`raw?.link` → `raw.link` classes) where a null/ill-typed payload throws
  upstream and the engine degrades to DOM-verbatim identically — the same
  system-level-equivalent class the parallel effort's review excluded.

### This chat's test additions (lane: extension/tests/** only)

Committed on the branch by the parallel effort (same names this chat had
chosen — the on-disk versions are THEIRS, superseding this chat's early
drafts): `v3-identity-capability-hardening.test.ts`,
`v3-token-source-hardening.test.ts`.

Uncommitted, authored by this chat (survive as the deliverable):
- `extension/tests/v3-api-config-hardening.test.ts` — 13 tests: no-chrome /
  no-oauth2 / no-navigator never throw; hostile userAgentData reads as
  non-Chrome; brands feed the probe; Edge launchWebAuthFlow-alone; relay-only
  Firefox; flag gate; background getAuthToken shortcut; identity-permission
  gate. Opens the new `setNonChromeTokenSourceWired` test-only seam (and
  restores it) — required because the round-5/6 config added the
  `nonChromeTokenSourceWired` rollout gate (shipped false).
- `extension/tests/v3-api-client-mapping.test.ts` — 29 tests: drive/link/form
  mapping with trimmed ids/titles and `drive-<id>` fallbacks (the 82
  NoCoverage mutants from the baseline lived exactly here); null-row
  fixtures for every branch; empty-id submission drop; request shape
  (method GET, `Bearer`, pageSize 200/100, states filter, pageToken);
  pagination caps (10 pages submissions, 20 per collection lists); budget
  gate stop; 401 → ClassroomApiAuthError; non-401 partials.

Total: 42 tests in this chat's two files; 5,078 tests pass workspace-wide
(see verification below).

### Survivors: killed vs justified

- Killed by this chat's tests: 12 client survivors (null-row fixtures + list
  request-shape asserts) — proven by the targeted run.
- Justified (left): the remaining 72 survivors are (a) hostile-payload
  optional-chain drops whose observable system behavior is identical — the
  engine catches, warns `[Engine V3] API base discovery failed`, and degrades
  to DOM verbatim; (b) defensive default literals inside catch-guarded
  readers (`readBrandNames`/`isGoogleChromeBrand` — the try/catch makes the
  dropped chain and the kept chain answer identically); (c) btoa alphabet
  members that cannot occur in canonical base64url output positions. The
  parallel effort's ledger states its review proved the reviewed-file
  equivalents; this chat independently reached the same classes for the
  client file and documented them here rather than re-litigating.

## Part B — real-browser E2E (qa-chromium)

### This chat's red run (before the tree moved; e2e-red.log)

This chat's spec (single file, three journeys; stock build, no wiring) ran
**2 failed / 1 passed, exit 1** (45.9s):

- (a) FAILED as designed: with the flag OFF and the content-script config
  gate unmet (registry warn: `Mode "v3" unavailable: manifest lacks identity
  permission or oauth2 client_id. Falling back to shadow.`), the union never
  applied — Download All count stayed at the DOM count.
- (b) FAILED on two causes: this chat's own assertion bug (strict-equality
  object compare in the harness helper) — fixed — and a REAL finding: the
  visible Download All button on the submissions view carries no
  `data-cqd-injected` attribute, so V2's `syncDownloadAllCount` (which
  selects by that attribute) could never rewrite the count.
- (c) passed trivially in the red state (same build on both sides).

The root cause was then pinned with in-page diagnostics (console tap + DOM
dump + a scratch-build gate probe): engine-v3 activated, the snapshot was
ready, the union merged into `post.files` (a second reconcile probe returned
`added: 0` with the API id already tracked — idempotent), and the count
still stayed at 2 because the button on that view is rendered by the UNGATED
V1-compatible controller (`src/download-all/button-controller.ts`, chat 5's
allowlist) while the student-work sidecar strips `data-cqd-injected`.
`applyExternalFiles` → `cleanupAndWirePosts` → `syncDownloadAllCount` found
no button matching `[data-cqd-injected][data-cqd-file-id="download-all:…"]`
and returned. This is exactly the "union-count download-all path" defect
family chat 5 listed — independently reproduced, root-caused, and
subsequently FIXED by the parallel effort for the flag-on path (ledger:
"Download All counts and runs the union"; residual bead co2e: the sidecar
strips the marker generally).

### Green run (current tree; their committed spec, e2e-green.log)

The committed `tests/e2e/qa/v3-base-flag-on.spec.ts` (the parallel effort's
rewrite of this chat's spec — same brief assertions, count-3 included)
passes: **4 passed, 0 failed, 0 skipped (49.9s)** — (a1) V2 buttons render
with no error UI, (a2) Download All label counts the union (3), (b) 401
leaves the DOM result unchanged with no error UI, (c) flag OFF DOM is the
same with the API answering or failing. Red-then-green is therefore
satisfied across the two specs: this chat's spec proved the missing-wiring
red; the committed spec is green against the fixed wiring.

Wiring notes this chat established (both specs use them): the flag has no
runtime seam, so the flag-ON leg loads a SCRATCHPAD build (source copy with
`engineBase` default flipped + manifest `oauth2.web_client_id` stub) — never
touching repo files; the Classroom API is stubbed with a context route
intercept (`**/classroom.googleapis.com/**`) and the background token is a
SW-level `chrome.identity.getAuthToken` stub — no real Google call, no real
token; the mode is seeded via `chrome.storage.local.cqdV2Mode = 'v3'` with an
awaited write plus one reload so the first bootstrap never races the write.

### Popup/options walk (screenshots: scratchpad/chat7/ui-shots/)

Headless Chromium, fresh profile, current build (chrome-mv3 built 10:02,
post-commit): popup — no horizontal overflow, no text under 9px, no console
or page errors, body ~21k chars; options — clean on the same checks. ONE
visual finding, NOT fixed (brief: do not fix UI here):

- P2: `popup.html` ships the placeholder `<title>Default Popup
  Title</title>` — the popup window title never becomes the product name
  (manifest `name` is right; `_locales/en/messages.json` carries no title
  key). Cosmetic; bead candidate.

### Full qa-chromium suite at idle

**22 passed / 2 skipped / 1 failed (2.2m), QA_EXIT=1.** The one failure is
the flag-on spec's journey (c) — its structural profile compare. Isolated
re-run of (c) immediately after: **passed (26.4s)**. Classification:
intermittent flake in the profile compare under back-to-back
persistent-context launches (their ledger run: 23 passed / 2 skipped; this
chat's suite run: the same journey failed; isolated rerun: green). The
journey's own two label assertions passed even in the failing run — only the
skeleton compare tripped. Suggested hardening (owner/parallel effort):
tolerate style-attribute timing noise in the skeleton, or retry-once the
compare. The two skips are the documented live-canary skips.

## Verification (fresh, this chat, current tree)

- `scripts/check extension` → `ok extension:typecheck`, `ok extension:test`,
  **CHECK_EXIT=0**. (An earlier concurrent run failed from CPU starvation
  while Stryker ran 4 workers — rerun clean, serial.)
- `pnpm -C extension test:coverage:all` → both profiles
  `Test Files 257 passed (257)`, `Tests 5078 passed (5078)`,
  `All files | 100 | 100 | 100 | 100`, **COVERAGE_EXIT=0**. (5,036 → 5,078 =
  exactly this chat's 42 tests in two files.)
- Full `test:qa` (qa-chromium, idle): **22 passed / 2 skipped / 1 failed**;
  the failure (flag-on (c)) is the documented flake above — isolated re-run
  green. All 24 non-canary journeys therefore pass.

## Part C — decisions

For each brief-named open item: priority, size, risk, next action, owner
lane. Items the parallel effort resolved are marked RESOLVED (with their
evidence) so the owner does not re-approve landed work.

1. **Union-count download-all path** — RESOLVED for the flag-on path
   (ledger; committed spec asserts count 3 green). Residual: bead **co2e**
   (the sidecar strips `data-cqd-injected` on paths the fix does not cover)
   plus adjacent **v2qe** (watchdog never settles the group run,
   pre-existing) and **d2li** (bail feedback, id forms). P1, S/M, low risk.
   Lane: extension v2 render layer. Next action: generalize the marker
   retention beyond the flag-on path, then close co2e.
2. **Five ungated UI creators** — OPEN, bead **tj0l** (gate UI creators),
   ledger owner item 4. P2, M, low risk (they render today; gating changes
   mode parity, not correctness). Lane: entrypoints + content mode-gate.
   Next action: owner decides; implementation is a `gateV1Stack` wrap per
   creator.
3. **entities.ts widening** — RESOLVED: shipped inside PR 934 (type-only
   `idSource` widening; no residual). No action.
4. **engine-layers.test.ts stripper flaw** — RESOLVED: the stripper canary
   now exists (`engine-layers.test.ts:199`, "keeps live code after a
   template literal that carries a comment opener"). No action.
5. **Flag runtime wiring per entrypoint** — OPEN, bead **82gr** (persist
   `engineBase` in chrome.storage; read it in EVERY JS context before any
   gate), ledger owner item 3. P1, M, MEDIUM risk: without it the module
   -scoped flag disagrees between bundles and the double-UI defect returns.
   Lane: settings store + all entrypoints. Next action: implement storage
   -backed read before registry/mode-gate first use; this is the flip PR's
   hard prerequisite.
6. **Firefox/Edge manifest identity permission** — OPEN, bead **4ao8**
   (owner OAuth) + ADR-0010 acceptance (owner items 1–2): choose a client
   type that accepts PKCE alone or add a Worker exchange proxy (the token
   source now takes an allowlisted `exchangeUrl`), add
   `oauth2.web_client_id`, per-browser redirect URIs, the `identity`
   permission for Firefox/Edge, confirm scope verification. P1, L, external
   risk (Google consent verification). Lane: OWNER (manifest + console).
7. **Snapshot-to-post binding** (from the ledger, this chat endorses): bead
   **9v3g** — the reconciler maps one submission to the single tracked post
   by count, not id. P2, M, medium risk when a view hosts two posts. Lane:
   engine-v3 + reconciler.

### Performance risk — turning the flag on by default

Measured so far (ledger): flag OFF bundle delta +6,072 B (+0.25%);
first-scan medians within 0.5% (ranges overlap); exactly ONE API discovery
call per student-work view (cache-first, pinned); flag-ON scan time NOT yet
measured. Before any default flip, measure: (1) first-scan median flag ON vs
OFF on student-work and stream fixtures — threshold ≤10% median delta;
(2) student-work settle time including discovery — threshold ≤150 ms added
at P50; (3) mutation-burst re-apply cost (`handleMutations` →
reconciliation on churn) — threshold ≤2 ms per burst at P50; (4) network —
exactly one discovery call per student-work view, ZERO on other views;
(5) content-surface bundle delta after the flip ≤ +2 KB. Dominant risk:
Google API latency/quota tails on student-work settle; mitigations already
in place — cache-first discovery, the shared 30/min limiter, and the silent
degradation matrix (every failure row lands on DOM verbatim, no error UI).

### Bead list (text only — no bd writes performed)

Already tracked by the parallel effort (verified in the ledger): **82gr**
(persist flag), **4ao8** (owner OAuth), **co2e** (sidecar strips marker),
**9v3g** (snapshot post id), **tj0l** (gate UI creators), **d2li** (bail
feedback), **v2qe** (watchdog). This chat adds ONE new bead candidate as
text: **popup placeholder title** (`popup.html` still says "Default Popup
Title") — P2, S, cosmetic; owner to file if agreed.

## What could break

- The uncommitted test files (`v3-api-config-hardening.test.ts`,
  `v3-api-client-mapping.test.ts`) pin CURRENT contracts of files the
  parallel effort still iterates on (config's rollout gate, client option
  types) — expect mechanical updates if those files change again (this chat
  already absorbed one: `beforeCall` dropped `null`).
- The E2E flag-on journey depends on scratch-build internals (manifest stub,
  SW token stub, storage seeding + reload). A Chromium hardening change to
  SW lifetime could resurrect the token-stamp race (mitigated by re-priming
  before reload; watch for flaky first loads).
- Raw mutation scores will read BELOW the ledger's "100% excluding
  equivalents" until the equivalent-mutant exclusions are encoded (Stryker
  config or mutator exclusions) — the discrepancy is documentation, not
  coverage.

## Rollback

This chat's deliverables are additive tests + this report; rollback is
deleting the two uncommitted test files:

    rm extension/tests/v3-api-config-hardening.test.ts \
       extension/tests/v3-api-client-mapping.test.ts

(owner-run). The branch's shipped behavior remains flag-off; branch-level
rollback stays the ledger's: revert the PR 934 commits or do not merge.

## Open items

= Part C list above (beads co2e, tj0l, 82gr, 4ao8, 9v3g, v2qe, d2li; owner
items in the ledger) + the popup-title bead candidate + the brief-gap note:
raw token-source/capability/client scores sit below the 100%/90% targets by
the justified-equivalent tail unless equivalents are encoded in the Stryker
config.
