# Session log: live engine lab, 2026-12-25 and 26

Result: [research report](../research/2026-12-25-live-engine-lab.md).
Data without ids: [results](../research/data/2026-12-25-live-engine-lab.json),
[functions per engine](../research/data/2026-12-25-functions-per-engine.md).
How to repeat it: [LIVE_CLASSROOM_TESTING.md](../LIVE_CLASSROOM_TESTING.md).

## How it was done

1. **Lab build.** `wxt.lab.config.ts` makes the shipped code without minifying,
   with its logs, and with the public store key (Google accepts the API sign-in
   only from the store id).
2. **Real browsers.** Chrome and Brave through Playwright and the DevTools
   command `Extensions.loadUnpacked`. The installed Firefox through WebDriver
   BiDi, because Google refuses a sign-in in Playwright's own Firefox.
3. **Sign-in by a person, once per browser.** Google refuses scripted sign-ins
   and copied sessions. The lab opens a plain window on a test profile, and waits
   until the person closes it. All later runs have no window.
4. **Self-check first.** The probe must be right on the simulator, where the
   answer is known, before a live number counts.
5. **Survey.** All classes of both accounts become a list of pages.
6. **Baseline.** A copy of the build from before the changes, all engines.
7. **Trace.** V8 precise coverage counts every function that ran.
8. **Fix, one fault at a time.** Live miss, cause, failing test, fix, live again.
   Then all pages again, because a fix can break another page.
9. **Languages.** The same posts with `?hl=`, 55 languages, English as the truth.
10. **Downloads.** Real clicks. A file counts only when it is whole on the disk.

## Mistakes, and what they taught

| Mistake | Effect | Rule now |
|---|---|---|
| The unit suite ran during a live run (load 65) | Pages were measured before the extension started | The probe waits for the start marker. Never run both |
| Fix 8 was too wide | Buttons flickered on streams (54 of 68) | All pages run again after each fix |
| Fix 7 uncovered a second fault | "Download post" 0 of 8 on details pages | The same |
| The first language fix read an "add" link as one comment | 8 false badges | Test pages without comments too |
| The probe did not know `open?id=` links and the new viewer address | False "wrong place" and "0 cards" | A miss is first checked by eye |
| Chromium kept the old background script | Brave ran new page scripts with an old background | The lab removes and installs the extension at each start |
| A test passed before its fix | It proved nothing | Each test must fail without the fix |
| Firefox installed a waiting update when it started (158 to 160) | The owner's Firefox changed | Tell the owner first |

## Changes, risk and way back

- Fourteen faults, listed in the report. Touched: badges, button places, start of
  the engine, file names, student work.
- Who is affected: every user, because Auto is the default.
- What could break: comment badges, button places, file names.
- Way back: revert the pull request. No stored data changes.

## Checks

5,473 unit tests, lint and types. 120 live pages in three browsers.

## Not tested

"Download all classroom", a student with several files, Edge.

## Not in the repository, on purpose

The raw results, screenshots, browser profiles and the chat. They hold names,
email addresses, class ids and Google sessions, and this repository is public.

## 2026-12-26: V4 only

The production build without the old engines ran on real classes, once with
nothing stored and once with "Legacy" stored from an old install.

| Browser | Account | Pages | Files with a button | Post buttons | Light or dark |
|---|---|---|---|---|---|
| Chrome | Student | 30 of 30 | 68 of 68 | 14 of 14 | 116 of 116 |
| Chrome | Teacher | 16 of 16 | 11 of 11 | 4 of 4 | 15 of 15 |
| Brave | Student | 18 of 18 | 30 of 30 | 8 of 8 | 55 of 55 |
| Brave | Teacher | 16 of 16 | 12 of 12 | 4 of 4 | 16 of 16 |
| Firefox | Student | 20 of 20 | 58 of 58 | 14 of 14 | 90 of 90 |
| Firefox | Teacher | 16 of 16 | 12 of 12 | 4 of 4 | 16 of 16 |

No double buttons, no button in a wrong place, and V4 never had to start again.
This was a part of the classes. The full run of the day before covers the rest.
Not tested here: real downloads with this exact build, and Edge.

Two faults came up during the archive work, both of the kind "two engines draw at
the same time": the Legacy start gate ignored the archive, and V3 without its API
drew together with Legacy. The browser QA found both, and both are fixed.
