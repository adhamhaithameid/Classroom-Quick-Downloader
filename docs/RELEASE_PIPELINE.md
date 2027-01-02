# Release Pipeline — Two-Lane Model

Status: live design, 2026-10-28 · Spec: [superpowers/specs/2026-10-28--production-pipeline-design.md](superpowers/specs/2026-10-28--production-pipeline-design.md) · Epic: beads `9bmc`

## Lanes

| Lane | Branch | Gets | Never gets |
|---|---|---|---|
| Development | `main` | topic PRs, Renovate, fast CI, scoped pre-push gate | deploys, store publishes |
| Release | `production` | promote-PRs from `main` only | direct commits, unreviewed publishes |

**Behavior change (2026-10-28 cutover):** pushes to `main` no longer deploy
the worker or website. Everything production-facing runs from `production`
after the full strict pipeline and one human approval.

## The release train

`production.yml` runs on push/PR to `production` (plus dispatch rehearsals):

1. **Stage 1 — gates.** Strict tests (all workspaces, 100% coverage profiles),
   full e2e (chromium + edge + headed; signed-firefox best-effort),
   manual-QA replay (chromium + edge), integration
   (extension↔worker DO contract + website integration), mutation gate
   (Stryker ≥ 80%, promote-PR events), version preflight, `Release ✅`.
   CodeQL runs on `production` too and is a required check.
2. **Stage 2 — approval.** One approval on the `production` environment
   releases the whole run, in this order:
   worker deploy → the three stores (side by side) → website deploy →
   post-publish verify → tag and GitHub release.
   The later jobs use the `release` environment, which has no reviewer. Only
   `production.yml` can choose it (input `approved`). A workflow that a person
   starts by hand still asks for the approval on `production`.

Rehearsal (no effects, also on hold): `gh workflow run production.yml` — `dry_run` defaults
to `true`. The approval click is exercised; deploy/publish legs no-op with a
notice of what they would have done.

## Release hold (`RELEASE_HOLD`)

`RELEASE_HOLD` is a repository variable. A release happens only when its value is
`false`. Every other value holds the release: `true`, empty, a typing error, or
no variable at all. So a missing variable can never release by accident.

| Started by | On hold |
|---|---|
| Push to `production` | The gates run. The approval job is skipped, with a warning. Nothing is released. |
| `production.yml` by hand, `dry_run` on | The rehearsal runs. It releases nothing. |
| Store, worker or website workflow by hand | The run fails at the step "Release hold". |

To hold: set the value to `true`. To stop a release that already runs, also
cancel the run. To release: set the value to `false`, and set it to `true` again
after the release.

### When the train is red

- The worker did not deploy: the train stops. No store and no website changes.
- Chrome did not take the version (refused upload, or another version in
  review): the Chrome job fails. The website and the tag wait.

### Limit: stores first does not mean live first

"Published" means sent to the store. Each store reviews the version, so the
website can name a version before a store offers it.

### Failure of one store

The other two stores continue. The website and the tag wait. Use "Re-run failed
jobs"; only the failed store runs again. A refusal from Edge shows a warning and
does not hold the release.

## Owner steps in GitHub

Do these in this order, before this pipeline reaches `production`.

1. Settings, Secrets and variables, Actions, tab "Variables", "New repository
   variable": name `RELEASE_HOLD`, value `true`.
2. Settings, Environments, "New environment": name `release`. Add no reviewer.
   Under "Deployment branches and tags", select "Selected branches and tags" and
   add `production` only.
3. Check the environment `production`: you are its required reviewer. Then do
   "move the release secrets into environments" below.
4. A run that already waits for approval keeps its old steps and does not read
   `RELEASE_HOLD`. Reject it; do not approve it.
5. Rehearse: Actions, "Production Release Pipeline", "Run workflow", keep
   `dry_run` on, then approve.
6. To release later: set `RELEASE_HOLD` to `false`, then merge to `production`
   and approve once.

## Owner steps: move the release secrets into environments

Why: a repository secret is open to every workflow on every branch. A changed
branch can release with no approval and no hold. An environment secret is open
only to a job of that environment, from a permitted branch.

An environment secret with the same name replaces the repository secret in that
job. A secret value cannot be read back from GitHub, so have each value ready.
Do steps 1 to 5 while releases are on hold.

1. Cloudflare dashboard, My Profile, API Tokens: create a token with only
   Account, D1, Read.
2. GitHub, Settings, Environments, `release`, "Add environment secret":
   - `CLOUDFLARE_API_TOKEN`: the token that deploys now.
   - `CLOUDFLARE_WORKER_API_TOKEN`: the worker deploy token.
3. Do step 2 again for the environment `production`.
4. Settings, Secrets and variables, Actions, tab "Secrets":
   - Edit `CLOUDFLARE_API_TOKEN` and paste the read-only token of step 1.
   - Delete `CLOUDFLARE_WORKER_API_TOKEN`.
5. Settings, Environments: for `release` and `production`, "Deployment branches
   and tags", "Selected branches and tags", add `production` only.
6. Run "Daily Data Backups" and "Worker Diagnostic" by hand. Both must pass with
   the read-only token.

After step 5, the emergency start from a tag or another branch is refused. To
use it, add that ref to the environment `production` for that one run.

The store secrets (`CWS_*`, `EDGE_*`, `AMO_*`) cannot move yet. The job
`version-preflight` reads them before the approval and has no environment. Until
that probe moves after the approval, these secrets stay open to every branch.

## Gate ledger (incident → gate)

| Incident class | Gate |
|---|---|
| Secret leaks (fixtures, alerts #3–#9, 2026-10-27) | GitGuardian, CodeQL, `fixtures-hygiene.test.ts`, push protection (owner toggle) |
| Vulnerable deps (fast-uri, brace-expansion, undici, kit advisories) | audit gate, Socket, Renovate weekly backlog |
| Code vulns (CodeQL #36 bad-tag-filter) | CodeQL required on both lanes |
| Coverage collapse | `test:coverage:all` 100% profiles |
| Logic bugs surviving tests | Stryker: incremental per-PR (`src/core` changes), full 80% on promote-PRs, nightly on main |
| Cross-browser breakage (bs7c data-drive-id drift) | e2e matrix + mega-e2e drift probes |
| Manual-checklist regressions | `tests/e2e/qa/` replay in CI + HITL pass per release |
| Extension↔worker contract break | integration job (DO contract test) |
| Version skew (Edge "> live", AMO 409) | `tools/version-preflight.mjs` per-store verdicts |
| Publish bypass (legacy tag path) | `extension-distribution.yml` publishes only the GitHub release, never a store |
| Missing/expired secrets mid-publish (CWS 7-day token) | preflight fails the release; probes validate tokens before approval |
| Bad release reaching users | environment approval + dry-run rehearsals |

## Version preflight semantics

`node tools/version-preflight.mjs [--release-set cws,edge,amo] [--allow-unknown <store>] [--json]`

- Per store: `publish-needed` (version > live), `current` (live ≥ version —
  covers in-review and already-submitted), `missing-secrets`, `unknown`.
- Version reads use the PUBLIC listing pages (CWS detail page,
  Edge getproductdetailsbycrxid) — the same sources the worker's
  store-stats.ts scrapes — because the vendor APIs rot or lack reads:
  CWS v1.1 items GET 400s (2026-10-28), the v2 fetchStatus 403s without a
  publisher id secret, and the Edge Update API is upload/publish only.
- Credential checks stay authenticated and fail-closed: CWS refresh-token
  exchange, Edge Publish API dummy-operation GET (404/400 vs 401/403),
  AMO JWT probe with a public fallback on the known owner-JWT 404.
- Fail-closed exactly for release-set stores: a missing secret or a failing
  probe blocks the release. Stores outside the set are never probed.
- No store in the set needs publishing → the promote deploys infra only and
  publication is skipped with a notice. This is the bootstrap-safe path.
- Store legs treat re-submission races as clean skips (CWS already published or
  queued, Edge 409, AMO version-exists). CWS `ITEM_NOT_UPDATABLE` fails the job.

## Emergency paths

- Store-only emergency: dispatch `extension-stores.yml` with
  `allow_non_production=true` and a tag ref. `RELEASE_HOLD` must be `false`.
  The `production` environment approval still applies; the dispatch-preflight job records the exception.
- Worker/website emergency: dispatch the deploy workflow with
  `allow_non_production=true`. Same approval applies. Without it, a start from
  another branch fails.
- `production.yml` by hand with `dry_run` off releases from the `production`
  branch only.
- Normal hotfix: `RELEASE_HOLD` to `false`, fix on `main` → promote PR → gates → approval. The full
  e2e stage is the accepted hotfix latency.

## Cutover state and owner steps

Checklist history lives in the epic bead `9bmc`. Owner-only actions:

1. Cloudflare Pages project production branch: `main` → `production`
   (console). Do this in the same maintenance window as step 3 of the
   cutover — deploys are intentionally paused between the two.
2. Enable secret-scanning push protection (console).
3. Branch protection if the token cannot write it (bead `4fo` JSON in
   [E2E_BROWSER_MATRIX.md](E2E_BROWSER_MATRIX.md)).

## Related docs

- [STORE_PUBLISH_RUNBOOK.md](STORE_PUBLISH_RUNBOOK.md) — store mechanics,
  AMO 409 rule, slug/GUID quirks.
- [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md) — worker/website deploy
  internals and post-deploy verification.
- [PRODUCTION_HITL_CHECKLIST.md](PRODUCTION_HITL_CHECKLIST.md) — what to do
  before clicking Approve.
- [.agents/skills/release-qa/SKILL.md](../.agents/skills/release-qa/SKILL.md)
  — the agent-driven manual QA protocol.
