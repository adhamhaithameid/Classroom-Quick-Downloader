# Spec: the language controller tolerates an empty storage result (#940)

Tracker: `Classroom-Quick-Downloader-sqa9.8.5`. Parent: `sqa9.8`.

## Problem Statement

A user on Firefox 160 sees this error in the background console when the
extension starts: `[CQD Language] Failed to load state from storage:
TypeError: can't access property "cqd_language_state", e is undefined`. The
controller then uses the default language state. The error text is the
user-visible symptom.

## Solution

An empty storage result means that nothing is stored yet. The controller then
uses the default language state and logs no error.

## User Stories

1. As a user on Firefox, I want no error in the background console, so that a support request contains only real problems.
2. As a user with a stored language mode, I want the controller to read my mode, so that my choice stays in effect.
3. As a user with no stored mode, I want the automatic mode, so that the extension works on the first run.

## Implementation Decisions

- The controller reads the stored key with an optional chain.
- A failed storage read keeps its current behavior. The controller logs the failure and uses the default state.
- The type of the storage result stays unchanged in the code. The check handles the value that Firefox returned to the reporter.

## Testing Decisions

- A good test drives the controller through its public interface. It asserts the state that the controller reports and the console output.
- The test file is `extension/tests/utils-language-controller.test.ts`.
- The new test resolves the storage read without a result object.

## Out of Scope

- The reason that Firefox 160 returns an empty result. Firefox 160 is not available for a local test.
- The filename of Firefox downloads. That is `sqa9.8.4`.

## Further Notes

- The cause is inferred. The code at `extension/entrypoints/utils/language-controller.ts:54` read the key without a check. The error text of the reporter names that expression.
- The other storage reads in the extension already handle an empty result. The settings store uses `res ?? {}`.
