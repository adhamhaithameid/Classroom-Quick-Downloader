# Spec: mutation run time on an unchanged commit (#939 cause)

Tracker: `Classroom-Quick-Downloader-sqa9.8.2`. Parent: `sqa9.8`.

## Problem Statement

The nightly mutation step needs 71 to 90 minutes on a commit that did not
change. On three nights the step stopped at its cap. The cap is higher now
(`sqa9.8.1`), but each night still repeats almost the same run.

## Solution

The nightly workflow stores the Stryker incremental baseline after each green
run and restores the newest one before the next run. A nightly on an unchanged
commit then reuses every mutant result and finishes in a few minutes.

## User Stories

1. As a maintainer, I want a nightly on an unchanged commit to finish fast, so that the signal arrives early in the day.
2. As a maintainer, I want a nightly on a changed commit to test only the mutants that the change can affect, so that the run time tracks the size of the change.
3. As a maintainer, I want a run that stopped at its cap to leave the stored baseline unchanged, so that a partial result never becomes the baseline.
4. As a contributor, I want the pull request mutation job to stay unchanged, so that each pull request gets its own result.

## Implementation Decisions

- The nightly workflow restores `extension/.stryker/incremental.json` from the GitHub Actions cache before the mutation step.
- The restore uses the prefix `stryker-incremental-`, so it finds the newest stored entry.
- The workflow stores the file after a successful mutation step under the key `stryker-incremental-<run id>`.
- A failed or stopped mutation step stores nothing.
- Restore and store use `continue-on-error: true`. A cache problem must not fail the nightly.
- The action is the `actions/cache` commit that `github-pages.yml` already pins.
- The pull request job in `ci.yml` does not change. It still reads the committed baseline.
- The static mutants are not in this spec. Stryker reports that they take most of the time. A change to `ignoreStatic` changes the meaning of the score, and that is a decision for the owner.

## Testing Decisions

- A good test reads the incremental report of two consecutive local runs on the same commit. The second run must reuse every mutant result.
- The nightly run after the merge is the real proof. Read the step times of two consecutive runs.

## Out of Scope

- `ignoreStatic` and the score floor.
- A matrix split of the mutate glob.
- The mutation gate job in the production workflow.

## Further Notes

- Measurement on 2026-12-01, local run on the baseline of `origin/main` (`0c986b03`): 16 files, 1415 mutants. The incremental report reused 286 of 1415 results, because 9 mutant files and 71 test files changed since the committed baseline of 2026-09-18.
- Stryker reported 594 static mutants, 53% of the total, with an estimated 95% of the time.
- The GitHub Actions cache removes entries that no run accessed for seven days.
