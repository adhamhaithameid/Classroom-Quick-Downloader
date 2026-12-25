# Live engine lab: how the engines work on real Classroom pages

Date: 2026-12-25. Status: done, except "Download all classroom".
Branch: `test/live-engine-lab`. How to run it: [LIVE_CLASSROOM_TESTING.md](../LIVE_CLASSROOM_TESTING.md).

## Answer

- **Auto (V4) is the engine to build on.** After the fixes below, it draws every
  file button, every "Download post" button and every badge that it should on
  the student pages, in Chrome and Firefox.
- **Before the fixes, Legacy was better than Auto** at comment badges and at
  light and dark. Auto was the default, so users saw those faults.
- **Remove V3 and Shadow.** Each of them runs two engines on one page. V3 had 0
  of 16 correct "Download post" buttons, and Shadow 0 of 8. No user can choose them.

## What was tested

One student account: 22 classes, 97 pages (streams, Classwork, posts,
assignments, materials). One tutor account: 4 classes, 23 pages, with student
work. Google Chrome 159, Brave 159 and Firefox 160, all the installed browsers,
not test builds. A separate probe reads the page and the drawn parts.
It uses no code of the extension.

## Engines before the fixes

Chrome, all pages that each engine was given. V2 and V3 ran on 10 classes,
Shadow on 4.

| Engine | File buttons | Post button | Comment badges | Light or dark | Functions used | Word comparisons per page |
|---|---|---|---|---|---|---|
| Auto (V4) | 133 of 136 | 28 of 28 | 14 of 37 | 270 of 270 | 709 | 50,000 |
| V2 | 98 of 98 | 20 of 20 | 7 of 21 | 163 of 163 | 702 | 50,000 |
| Legacy (V1) | 142 of 142 | 29 of 29 | 30 of 38 | 312 of 312 | 653 | 320,000 |
| V3 | 73 of 73 | 0 of 16 | 11 of 15 | 206 of 206 | 913 | over 440,000 |
| Shadow | 39 of 39 | 0 of 8 | 8 of 8 | 77 of 77 | 880 | over 530,000 |

Chrome ran in light mode. In Firefox on a computer in dark mode, Auto had 84 of
249 parts right, and Legacy 292 of 292. Auto draws no badges on a post's own
page by design, so its comment numbers can not reach 100 percent.

## Faults found and fixed in Auto

Each fix has a test that fails without it.

| # | What the user saw | Cause | Fix |
|---|---|---|---|
| 1 | Dark buttons on a light page | A see-through page background was read as black. Three detectors gave three answers | One detector, `src/ui/theme.ts`. It also follows a change of theme |
| 2 | Buttons 0.3 to 7.8 seconds late, sometimes none | Each change of the page restarted the wait for the page address | Only a new address starts the wait. The first page is read at once |
| 3 | No badge for one comment, or on material posts | Google's label got too few points | Replaced by fix 4 |
| 4 | Comment badges missing in 44 of 49 languages | Lists of guessed phrases | The count is read from the shape of Google's comment section. No words needed |
| 5 | "1" on posts without comments (Romanian) | "un" in "Add a comment" was read as a number | A hidden heading or an "add" link means no comments |
| 6 | Badge missing when comments load late | V4 did not react to a change in the comment section | It now scans the post again |
| 7 | Buttons flicker on assignment and material pages | V4 counted its own page post as another post, so every second scan found 0 files | It no longer counts itself |
| 8 | No button on a submitted file ("Your work") | Google draws the file twice and hides one. V4 used the hidden one | The button goes to the shown one |
| 9 | Button gone after Google redraws a card | V4 ignored the removal of its own button | It puts the button back |
| 10 | The same, only on image and video cards | Google repeats the post id inside a post, and V4 stopped at the inner one | V4 uses the outermost post |
| 11 | "Download post" deleted on details pages | A scan of the page header removed the button of the page | The button is known there |
| 12 | V1 badges never dark | They looked for a class that nothing sets | They use the same detector |
| 13 | Tutors: no button on any student file | Google moved the file viewer from `/g/tg/` to `/submissions/.../student/<id>/`. The button also landed outside its card, and each scan added new copies | The new address is known, the button sits on the card once |
| 14 | A file does not download because of its name | Browsers refuse invisible characters (direction marks, joiners). Firefox also refuses special spaces, as in every Mac screenshot | `toSavablePath()` cleans the final name for all browsers |

## After the fixes

Auto, student account, all 97 pages. The totals differ because pages load
different content each time. One page did not load in Firefox and one in Chrome.

| Check | Firefox | Chrome | Brave |
|---|---|---|---|
| File buttons | 156 of 156 | 146 of 146 | 152 of 152 |
| "Download post" | 29 of 29 | 27 of 27 | 28 of 28 |
| Comment badges on streams | 31 of 31 | 25 of 25 | 31 of 31 |
| "Edited" flags, streams and Classwork | 83 of 83 | 76 of 76 | 85 of 85 |
| Light or dark | 308 of 308 | 282 of 282 | 302 of 302 |

Auto, tutor account, 4 classes, 23 pages:

| Check | Firefox | Chrome | Brave |
|---|---|---|---|
| File buttons | 134 of 134 | 135 of 135 | 135 of 135 |
| "Download post" | 10 of 10 | 10 of 10 | 10 of 10 |
| Student files with a button | 6 of 6 | 6 of 6 | 6 of 6 |
| "Download post" on student work saves | 3 of 3 files | 3 of 3 files | 3 of 3 files |

Two tutor pages did not load in Firefox.

Comment badges are right in 55 of 55 languages (before: 5 of 49). For a student
file, the reader compares the submission id of the page with the id in the
address, so it can not take the file of another student.

On Classwork, 7 closed rows showed a count that the probe could not read. Four of
them match the count on the class stream. The other three are not on the stream,
so they are not checked.

Downloads: one file and one whole post are complete and identical in Chrome,
Brave and Firefox (same hash on the disk). "Download all classroom" is not tested.

## Open points and suggestions

1. Delete V3 and Shadow modes, and the word lists for comments when the new rule
   has proved itself for some weeks.
2. "Download all classroom" shows "Downloading…" without end when the permission
   window gets no answer. Give it a time limit and a clear text.
3. Most calls still clean and compare the same words. Compare against lists that
   are cleaned once.
4. The simulator draws dark pages with a class that Google does not use, and it
   still has the old address of student files. That is why faults 1 and 13 passed
   every test. Make its pages look like the real ones.
5. "Download all classroom" needs the student to be signed in to the Chrome
   browser, not only to the website. Without that it says only "Could not list
   the files". Say what to do.
6. No tutor class here has a student with several files. Check that case.

The complete list of functions per engine, with calls per page:
[functions per engine](data/2026-12-25-functions-per-engine.md). All numbers
without ids: [results](data/2026-12-25-live-engine-lab.json). Labels there:
`before` is the old build, `final` the fixed one, `after` and `words` are steps
between. How it was done: [session log](../session-logs/2026-12-25-live-engine-lab.md).
