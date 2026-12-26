# 2026-12-23: Engine V4, one engine

Branch `feat/engine-v4-unified`, worktree `../CQD-wt-engine-v4`, from
`origin/main` at 6e7bd9551. Nothing is committed.

## Requirements and their sources

| Requirement | Source | Result |
|---|---|---|
| One click must not repeat a download | Chrome review 2026-12-22 (1 star) | 10 browser downloads became 1 |
| Buttons must be there | Chrome review 2026-04-20 (1 star), #546, #818 | Buttons stay after a simulated redesign |
| Say why a file fails | #537, #547, #766 | The first account's reason, readable for 10 s, click to retry |
| Correct file names | #541, #821, #940 | No "PDF " prefix, in any language |
| History row overflow | #1023 | Fixed |
| Duplicate buttons | #941 | V1 is off whenever V4 draws. The reporter's case is not confirmed |
| Topic header Download All | Chrome review 2026-06-03 (4 stars) | Not built; bead filed |

## Measurements (Chromium, simulator)

| | Legacy | V2 | V4 |
|---|---|---|---|
| Browser downloads for one refused file | 10 | 10 | 1 |
| File buttons on a redesigned page (3 files) | 3 | 0 | 3 |

`handleMutations` p95 in V4: 0.6 ms (budget 6 ms).

## Checks

- Unit: 5,353 pass. Simulator: 43 pass. Types, lint, type coverage, locales,
  coverage floors, accuracy and the CRAP gate pass.
- Browser journeys: Chromium, Firefox, and the V4 set in Brave 159.
- `qa-02-cancel` failed once in both browsers. V4 finished the refused files
  before the test pressed Cancel. The test now uses slow files; it passed 18 of
  18 runs under CPU load.

## Not checked

- Live Classroom. All pages were fixtures or the simulator.
- Edge and Zen (not installed on this Mac). CI has an Edge leg.
- Mutation tests, and the wording of real Drive failure pages (#1009).
- The Edge store page returned no reviews, and Chrome shows only ten.
- Codebase Index did not run (no provider configured). The floorplan was not
  updated.

## Blast radius and rollback

- Every install moves to V4, except those that stored `legacy`. The new
  download engine becomes the default with it.
- One user: popup, Engine, V2 or Legacy.
- Everyone: set `DEFAULT_ENGINE_MODE` to `'v2'` in
  `extension/src/engines/engine-profile.ts` and release.
- Existing API users keep their consent. The API is now a switch inside V4.
