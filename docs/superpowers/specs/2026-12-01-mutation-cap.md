# Spec: mutation cap and timeout report (#939, #921)

Tracker: `Classroom-Quick-Downloader-sqa9.8.1`. Parent: `sqa9.8`.

## Problem Statement

The nightly mutation step stops at its 90-minute cap on some nights. The run
needs 71 to 90 minutes on an unchanged commit. The auto-filed issue then says
"surviving mutants", which is not correct. A stale issue for the strict test
pyramid stays open, so the deduplication step files no new issue for a later
failure.

## Solution

The job cap and the step cap leave room for a slow runner. The failure issue
names a timeout when the step reached its cap. The stale issue closes.

## User Stories

1. As a maintainer, I want a green nightly when the runner is slow, so that a timeout causes no false alarm.
2. As a maintainer, I want the failure issue to say "timeout", so that I re-run the workflow instead of hunting mutants.
3. As a maintainer, I want one open issue for each real failure, so that a new failure is visible.
4. As a reviewer, I want the same cap in the nightly workflow and the production workflow, so that both lanes behave the same.

## Implementation Decisions

- The nightly job cap is 150 minutes. The nightly mutation step cap is 120 minutes.
- The mutation gate job in the production workflow uses the same 120-minute cap.
- The nightly workflow records the mutation start time before the mutation step.
- The failure-issue step compares the elapsed minutes with the cap.
- An elapsed time at or above the cap gives the timeout text. Any other failure keeps the surviving-mutants text.
- The cap value appears in two places in the nightly workflow. A comment ties them together.
- The cause of the long run time is a separate ticket, `sqa9.8.2`. This spec changes no test.

## Testing Decisions

- A good test drives the real surface. The surface here is a nightly run.
- Pass condition: a nightly run finishes the mutation step under the cap, or it files an issue with the timeout text.
- Both workflow files must parse as YAML. The job names must not change.

## Out of Scope

- The cause of the 71 to 90 minute run time (`sqa9.8.2`).
- The mutation score floor of 80.
- Per-test coverage.

## Further Notes

- Confirmed cause. Runs `46126315914`, `45971916718`, and `45375531169` each ran the mutation step for 90 minutes and 12 seconds, and then stopped. The strict step passed in each run.
- The strict step passed on the six nightlies from 2026-11-25 to 2026-11-30. Issue #921 is stale.
- The closure text for #921 is a draft. The owner approves each reporter-facing post.
