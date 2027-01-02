# Changelog

This is the main engineering changelog for Classroom Quick Downloader.
It focuses on meaningful product, reliability, security, and architecture changes instead of raw commit history.

## Versioning Notes
- Current extension release line: `1.9.36`
- `1.9.25` and `1.9.26` describe parts of the 1.9.24 build in smaller steps. The stores got 1.9.24 and then 1.9.27.
- The user changelog (`data/changelog/extension-changelog.manual.md`) also splits large releases into smaller entries, such as `1.8.9.1`. They have no tag and no store release.
- The `1.8.0`→`1.8.7` ladder below materializes the post-1.8.0 work as 0.0.1 steps anchored to commit dates; the `1.5.6`→`1.8.0` ladder remains the internal history of the 1.5→1.8 line: every point version is anchored to the commit record and file-change dates of its window; patches never reach `.10` — the next minor takes over (`1.6.9` → `1.7.0`, `1.7.9` → `1.8.0`, `1.8.9` → `1.9.0` when the Free-completion milestone ships)
- Planned next engine milestone: post-1.6 acquisition strategy wiring (API download tier behind the consent gate)
- Every version here has a [GitHub release](https://github.com/adhamhaithameid/Classroom-Quick-Downloader/releases) with the same text. A version without its own build has the source of that day
- The versions before `1.0.0` are in one list at the end, and not in the changelog for users

## [Unreleased]

## [1.9.36] - 2027-01-01

### Added
- The file picker (`src/v2/render/page/file-picker.ts`): hold a class, topic or work button, or press its chevron. The class is read while the list is open, and a phone gets a bottom sheet.
- "Download all" on "View your work" saves what the student turned in. The setting `gradesFileEnabled` (off) adds `Grades.csv`.
- The popup holds every setting, in tabs (`entrypoints/popup/Settings.tsx`). `options_ui` opens the same page in a tab.
- New settings: language, celebrations, toolbar icon, history, buttons on files and topics, folders in a zip, Google files as PDF, files at the same time, copyright reminder each time.
- The settings as a file (`src/ui/settings/settings-file.ts`). What the user agreed to, such as usage stats, is not in it, and a reset does not touch it.
- The name pattern knows `{class}`, `{topic}` and `{post}`, is free for everybody, and is up to five levels deep.

### Changed
- The folders in a zip are topic, then post.
- "Download All button" off also hides the button on each post. It hid only the one for the class before.

### Fixed
- A class title with a character that Windows refuses, such as `?`, no longer stops a download into a class folder.

### Removed
- The options page and the diagnostics page. The report for support is a button in the popup.

## [1.9.35] - 2027-01-01

### Added
- The popup and the level names are in 133 languages (`extension/public/popup-words`, one file each). The popup follows the language of Classroom, then the one of the browser. Only one file loads, and the page buttons do not carry these texts.
- "Download all" beside the topic filter of Classwork (`src/v2/render/page/work-download.ts`): all of Classwork without the Stream, or the topic that the filter shows.
- "All settings" in the popup settings opens the options page.
- On a touch screen, a profile photo opens large while and after a finger holds it. The next touch closes it, and a short tap stays Google's own.
- The approved popup prototype is in `website/prototypes/popup-chalkboard`, with its build.
- `tools/check-popup-words.mjs` and its test: a language with a missing text, a wrong placeholder or an English sentence fails.
- For Arabic, Hebrew and other right-to-left languages the whole popup turns, with the chalkboard.

### Changed
- The chalk font has the accents of western Europe. A text with other letters uses one plain font, and does not mix two.
- Times such as "Yesterday" and "3 days" come from `Intl`, which knows the plurals of each language.

### Fixed
- On a phone, the end of the due date showed between the tags of a Classwork row. It fades out before them now.

## [1.9.34] - 2026-12-31

### Added
- The popup shows the level on a chalkboard (`entrypoints/popup/board-canvas.ts`). At a new level an eraser rubs the old text away and a piece of chalk writes the new one.
- 20 levels with names (`src/history/level-names.ts`). The two new ones start at 10 and 25 files, so nobody loses a level.
- The history says why a file is missing: locked by the teacher, or not downloaded, with a button to try again.

### Changed
- New popup: theme and settings in the top bar, one history with a ring for all files, and a small bar with five buttons. The theme button changes Classroom and the popup.
- The popup has no download folder, usage stats switch or diagnostics report. They are in the options.
- `App.tsx` and `App.css` of the popup and their parts went from 5,400 lines to 2,000, in small files.

### Fixed
- The popup showed two totals that could differ. The ring adds up to the number that the level uses.
- The changelog dates in the popup and on the website were counted back from the day of the build. They come from this file now.

## [1.9.33] - 2026-12-31

### Fixed
- A file in a zip continues where its connection stopped, with a range request. It started again from zero before, so a large file could never finish on a weak line. A file that ends too early is not saved.
- When the connection breaks while a class is read, the page is opened again, up to four times. A post that Google did not show is in the list with its title.
- After a broken connection, a file was not tried with the other accounts.

## [1.9.32] - 2026-12-31

### Changed
- On a phone, a flag is a label on the top edge of the post ("Edited", "2 comments"). It was cut off by the edge of the screen.
- On a phone, a download button is an icon with the number of files, 44px high, in the same colors as on a computer. All buttons of a list stand in one column.

## [1.9.31] - 2026-12-31

### Added
- "Download topic" on each topic of Classwork: one zip with a folder per post (`src/v2/render/page/topic-download.ts`). When all files are known, nothing is read again.

### Changed
- A flag in a Classwork row is a tag beside the title or the date, not a badge on the icon of the post (#1055).

## [1.9.30] - 2026-12-31

### Added
- A panel shows what "Download all" does: scanning, downloading or zipping, and every file of the queue with its state. It stays on other pages of Classroom, and it can cancel (`src/v2/render/page/run-panel.ts`). When files are missing it stays open, with their names and links.
- Runs wait in line: a second click for another class starts when the first one ends (`src/v2/render/page/class-run.ts`).
- The words for the steps, in all 147 languages. A language without them fails the tests.

## [1.9.29] - 2026-12-31

### Changed
- "Download post" starts its files 50 ms apart, not 1 s. The engine starts a file every 150 ms, not 400 ms, and still loads 3 at once. A zip loads 5 at once.
- Six words that nothing used are gone from the 147 languages. They were in four content scripts.

### Fixed
- A file that fails because of the connection, or because Google is busy, gets a second round when the other files are done. A test gives 40 files random faults and expects all of them.
- A file that never answered was tried with all 5 accounts and held a zip for up to 7 minutes.
- A file that the teacher locked got the wrong reason ("sign in"). It has its own reason now. The extension asks Drive for its error pages in English, so this works in every language.

## [1.9.28] - 2026-12-31

### Added
- `classroomTheme` setting: light, dark, or the same as the device. Dark sets Google's own dark color variables, and gives fixed colors in Google's stylesheets a dark twin inside the rule (`src/v2/render/page/classroom-theme.ts`).
- Due dates show how soon work is due, with a countdown for the last two days (#1057). `dueDatesEnabled` turns it off.
- Status tags on Classwork titles: Turned in, Missing, Graded, Turned in late (#1056). The word is Google's own. `statusTagsEnabled` turns it off.
- Closed Classwork rows show the status and "Download post", also for one file. The class is read once per tab in a hidden frame of the same site (`src/v2/render/page/class-reader.ts`).
- "Download all" under "Upcoming" saves the whole class as one zip, with a folder per post (#1059). It reads all of Classwork and the Stream first. Google Docs, Sheets and Slides go beside the zip. A text file lists what Google did not give. Chromium needs the `offscreen` permission for it, which shows no warning.
- A large profile photo under a resting mouse (#1058). `photoZoomEnabled` turns it off.
- Firefox for Android 142 and newer (`gecko_android`). The popup and Options fit a phone. Its downloads API never answers, so the background fetches a file and the page saves it with a link (`entrypoints/background/android-downloads.ts`). Firefox shows one save dialog at a time, so more files become one zip.
- A page with every link of the project at `/links/` on GitHub Pages, built by Repodeck.

### Changed
- The class reader follows the answers of Google and no longer waits for fixed times. In a class with 32 rows, "Download all" read the class in 8.2 s, not 16.8 s. A closed row shows its status after about 2.4 s, not 8 s.
- CI runs the coverage gates and the Firefox tests beside the other tests. The simulator checks count for "the CI check" now.
- A flagged Classwork row has a light tint and a smaller badge, not a frame (#1055).

### Fixed
- A "Download post" run that met a file of another run never ended.
- On a phone, a closed Classwork row with a long title had no download button. It shows the icon now, and the status tag stays whole.

## [1.9.27] - 2026-12-26

### Added
- `downloadFolder` setting: one folder inside Downloads for every file (#865).
- The popup history opens and closes (`cqdHistoryOpen`).
- `qa-11`: real downloads drive the toolbar icon, the lifetime counter, the levels and the folder.
- The release pipeline tags each version and publishes its GitHub release with these notes.

### Changed
- Flags have the early design again: a round badge on the card edge, a frame for all three kinds, a pulse and the post on a click. A flagged card no longer cuts its overflow.
- The failure icon is red and stays for 6 seconds. Animation frames paint only the active tabs.

### Fixed
- `watchSettings` reported defaults for settings that did not change. The popup and Options showed them as reset, the folder template turned off, and "Reduce motion" stopped working for celebrations.
- The edited flag on a post's own page.
- A flag no longer floats over Classroom's top bar.

## [1.9.26] - 2026-12-26

### Fixed
- Comment counts and badge colors on real Classroom pages, in 55 tested languages (part of #1042).
- False badges from file names and typed comments (#1035).

## [1.9.25] - 2026-12-26

### Fixed
- Button faults found on real Classroom pages, and student work links (part of #1042).
- Repeated downloads of a file that Drive refuses (#1031).
- Legacy no longer draws beside V4 on installs that stored "Legacy".

## [1.9.24] - 2026-12-26

### Added
- Problem reports: `POST /problems` on the worker, a D1 counter table, `/dashboard/problems`, and an optional PostHog relay (`docs/ERROR_REPORTS.md`).
- `tools/problem-source.mjs` turns a reported line back into a source line. Diagnostics lists recent problems.
- The live engine lab (`docs/LIVE_CLASSROOM_TESTING.md`).

### Changed
- V4 is the only engine in a shipped build (`docs/engine/ARCHIVED_ENGINES.md`). The build shrinks from 2.96 MB to about 2.3 MB.
- The build fails when it would write to the console or hold an archived engine.
- "Download all classroom" is on hold, and the `identity` permission is gone.

## [1.9.23] - 2026-12-21

### Summary
Faster flag detection, and a real count of downloads.

### Added
- Each install reports its lifetime download count with a random install ID.

### Fixed
- Keyword scoring is faster on busy class pages.

## [1.9.22] - 2026-12-21

### Fixed
- A failed update check waits an hour instead of retrying on every wake.

## [1.9.21] - 2026-12-14

### Summary
The extension now works on every Classroom page and renders in the page language, including RTL.

### Added
- The extension works on every Classroom page, not just the stream.
- Buttons and notices render in the page language, including right-to-left layouts.

### Fixed
- Re-scans when Classroom navigates between courses or posts.
- In-page buttons stay accessible during navigation.

## [1.9.20] - 2026-12-14

### Summary
Reliable-downloads batch 2: resilient downloads, cleaner names, export URLs for native Google files.

### Added
- Failed group downloads stay on the button with a retry action.

### Fixed
- Real network errors are retried and interrupted downloads resume in place.
- Docs, Sheets and Slides download through their export URLs (docx/xlsx/pptx).
- Saved file names are valid on every desktop system.
- The same file in two posts finishes both buttons.
- A dead sign-in token is replaced and partial file lists are flagged.
- Abandoned attempts are cleared from the browser download list.

## [1.9.19] - 2026-12-14

### Summary
Batch 1 of broken-behavior fixes reported by users.

### Fixed
- Several broken behaviors reported by users (batch 1).

## [1.9.18] - 2026-12-14

### Summary
The shipped bundle drops source files and the background stops polling the download queue.

### Changed
- Much smaller download: source files are no longer shipped.
- The background no longer polls the queue — lighter on CPU and battery.

## [1.9.17] - 2026-12-14

### Summary
Comment badges read counts only from label-shaped text, not arbitrary page numbers.

### Fixed
- Comment badges no longer pick up numbers from unrelated page text.

## [1.9.16] - 2026-12-14

### Summary
A T0 deletion audit removed 7,286 lines of verified dead code across the workspace.

### Changed
- 7,286 lines of verified dead code removed; no behavior change.

## [1.9.15] - 2026-12-14

### Summary
Security hardening: bidi overrides are stripped from file names and saved files keep a safe extension.

### Fixed
- Bidirectional-override characters are stripped from saved file names.
- Saved files always keep a safe file extension.

## [1.9.14] - 2026-12-14

### Summary
Security hardening: history and queue messages are accepted only from extension pages.

### Fixed
- Internal messages are accepted only from the extension's own pages (security hardening).

## [1.9.13] - 2026-12-14

### Summary
Security hardening: /file/d/ download URLs are restricted to Google Drive and Docs hosts.

### Fixed
- File download links are restricted to Google Drive and Docs hosts (security hardening).

## [1.9.12] - 2026-12-14

### Summary
The halo design language now covers the popup, options page and in-page buttons.

### Changed
- Refreshed halo design for the popup, options page and in-page buttons.

## [1.9.11] - 2026-12-14

### Summary
Firefox users are asked before any usage stats are sent, with a full opt-out.

### Added
- On Firefox, the extension asks before sending anonymous usage stats.
- An opt-out toggle in the options page.

### Changed
- No stats are sent before explicit consent.

## [1.9.10] - 2026-12-14

### Summary
Injected badges and download buttons are keyboard-operable with visible focus.

### Fixed
- Injected badges and download buttons work with the keyboard and show a visible focus ring.

## [1.9.9] - 2026-12-14

### Summary
Button placement uses an index built once per batch instead of repeated scans.

### Changed
- Button placement is faster on busy class pages.

## [1.9.8] - 2026-12-14

### Summary
Highlight overlays keep their corner radius and the page text direction is no longer rewritten.

### Fixed
- Highlight overlay corner radius, including on right-to-left pages.
- The Classroom page text direction is no longer modified.

## [1.9.7] - 2026-12-14

### Summary
Internal type-safety cleanup with a type-coverage gate; no behavior change.

### Changed
- Internal type-safety cleanup; no behavior change.

## [1.9.6] - 2026-12-14

### Summary
Detection now checks page visibility only for candidate text instead of every node.

### Changed
- Less scanning work per batch; snappier on long Classroom streams.

## [1.9.5] - 2026-12-14

### Summary
A new type-aware lint gate found and fixed real promise bugs in the download background.

### Fixed
- Several background download bugs where errors could be swallowed (unawaited promises).

## [1.9.4] - 2026-12-14

### Summary
Brave is recognized again, so its users get the right rendering path.

### Fixed
- Brave is detected correctly again.

## [1.9.3] - 2026-10-25

### Summary

Live-Classroom HITL verification caught Google dropping `data-drive-id` from
attachment cards on assignment details pages. The legacy engine keyed file
detection on that attribute, so download buttons disappeared on details views
(likely the root cause of survey #818, sev 5/5). This release restores
injection for the new card markup and ships the live-harness fixes the
verification exposed.

### Added

- Live harness: teacher detection recognizes the collapsed stream composer
  ("New announcement" button); the assignment finder reaches classwork via the
  tab (the `/w/all` deep link now renders an empty shell) and expands
  click-driven rows before parsing `/details` anchors.
- Mega-E2E pre-deploy gate (`tools/mega-e2e/` + `scripts/mega-e2e`): the full
  browser matrix, live suites, popup QA, security suites, and a discovery
  report — required before any store dispatch.

### Fixed

- Details-page attachment detection (bead bs7c): when no known container
  matches, the anchor itself is treated as the card when its aria-label starts
  with "Attachment:" — Google's own contract on the new markup. Loose body
  links without that label stay button-free.
- Store workflow AMO leg: the API 404s GUID-form addon URLs since 2026-10-24;
  the publish flow now resolves the add-on by slug and uses the two-step
  upload-then-version API.

## [1.9.2] - 2026-10-24

Survey-fixes release: download levels seeded from legacy stats, Chrome
filename extensions preserved on save, flag-race fix on Classroom reopen,
aggregate-rating schema from real store reviews, nightly test pin, backups
D1-export fix, audit-gate dependency refresh under pnpm 12.

## [1.9.1] - 2026-10-09

### Summary
Lifetime download milestones: the extension celebrates your progress with confetti and shows a running download counter in the popup.

### Added
- Levels: you start at level 0 and climb one level per milestone, up to level 18.
- Milestone celebrations fire at 18 lifetime totals, from 1 through 1,000,000.
- Extra celebration points at 2,500, 7,500, 25,000, 75,000, and 750,000 keep milestones coming as the total grows.
- The popup shows a lifetime download counter.
- The popup shows progress toward the next milestone.
- The popup can replay a celebration toast.
- The active Classroom tab plays a once-per-milestone banner with confetti.
- The popup stays quiet for a milestone the Classroom page already played.
- A dormant per-install count reporting path feeds the worker and the admin dashboard once enabled.

### Changed
- Celebrations honor both the OS reduced-motion preference and the in-app reduce-motion setting.

### Fixed
- Fixed celebrations duplicating or losing count when many downloads finish at once.
- Stats writes serialize through the background worker; the celebration ack channel stays open for the asynchronous reply.

## [1.8.9] - 2026-10-09

### Summary
Phase-1 feature completion plus the New-engine repair wave: post-level and classroom-wide downloads work on the rewritten engine, change-detection highlights land on the changed post, and the popup gains history, an options page, a keyboard shortcut, and diagnostics.

### Added
- Added popup download history with per-file re-download (0h4d.1.6).
- Added the options page on the shared settings store (0h4d.1.8).
- Added the Alt+Shift+D keyboard shortcut for Download All (0h4d.1.9).
- Added the diagnostics page with Copy / Download / Regenerate and a deny-by-default scrubber (0h4d.1.7).
- Added the download queue engine with a bounded concurrency cap (0h4d.1.2).
- Added download size verification (0h4d.1.5).
- Added specific failure-reason copy for every terminal download state (0h4d.1.4).
- Added the reliability metric: download retry counts report to the worker (0h4d.1.10).
- Added bounded exponential backoff for transient download failures (0h4d.1.3).
- Added the approved Stillwater popup redesign.
- Added a segmented engine selector; it shows the truthfully selected mode.
- Added change-detection pills with the gated combined-flag pill.
- Added a liquid water loading effect with per-file progress on Download All.
- Added a star shimmer on the support button.
- Added an in-app reduce-motion setting; every surface also honors the OS prefers-reduced-motion.

### Changed
- The extension no longer fetches remote configuration at startup or daily; it runs on built-in defaults, and the remote-config path returns behind the Pro license gate (free-plan quota mitigation).
- The classroom-wide action is renamed to "Download Classroom".
- Typography is unified on one scale across the popup and injected pills; the options page shares the same tokens.
- A "Not affiliated with Google" notice ships in the popup and options footers.

### Fixed
- The post-level Download All button now appears on collapsed classwork items, anchored at the post header.
- The button shows each post's own file count, and the download decision counts every attachment type.
- Alt+Shift+D works on the New engine.
- Change-detection highlights now anchor to the changed post instead of the whole classroom; the anchor is restored on navigation and toggle-off.
- Classroom-wide download is available on the New engine (behind API config).
- The API engine asks for consent on click instead of failing silently, and denial settles as a clean failure.

## [1.8.7] - 2026-09-28

### Summary
Downloads now survive service-worker restarts: job records persist, so an MV3 suspension no longer orphans an in-flight download.

### Added
- Added persistent download job records: each download's request, account-sweep position and terminal status are written through and restored on restart, with the 150 s deadline re-armed against the restored record.

### Fixed
- Fixed MV3 restarts orphaning active downloads (a button stuck "trying" after the service worker slept).
- Test armor for the real-life edges: corrupt-record recovery, same-URL concurrency, authuser-sweep continuity across restart, TTL boundary, batch counters, live registry wiring.

## [1.8.6] - 2026-09-28

### Summary
The security-audit remediation: every finding from the 2026-09-24 extension audit fixed, each pinned with red/green/black regression armor.

### Security
- S1 — page-controlled filenames are path-hardened at the single download chokepoint (`stripPathCharacters`: separators, `:`, control characters, leading dots/tilde) before reaching the browser sink.
- S2 — every download start races a 15-second timeout with one shared settle body: a stalled host settles honestly, and a late callback cancels the stray download without resurrecting the settled flow.
- S3 — manifest least privilege: the severed Oracle host permission and unused accounts hosts/CSP entries are dropped.
- S5 — all 13 fire-and-forget `sendMessage` sites consume `lastError`; port interfaces take callbacks.
- S4 — the BroadcastChannel fallback is deleted.
- A CodeQL high-severity ReDoS in the S5 guard's literal stripper was defused (unambiguous alternation — linear on every input).

## [1.8.5] - 2026-09-26

### Summary
The phase-0 hardening gate: production verification, deploy-pipeline resilience, and honest claims.

### Added
- Added hourly production verification (pages, canonical, JSON-LD, 404 route, legacy pages.dev 301, worker health), with the legacy-301 contract extracted into a fixture-tested checker wired into the strict test pyramid.

### Changed
- Deploy smokes retry only server-side failures and send a browser UA — GitHub runner IPs no longer trip the edge 502; the severed-Oracle health check no longer blocks deploys.
- The extension typecheck is a CI gate; the live-Classroom canary journey now asserts its auth guard.
- Site privacy copy now says exactly what is true ("Private by design", "No personal data") instead of "We collect nothing".

## [1.8.4] - 2026-09-24

### Summary
Edge self-serve: the worker serves the website its own data, archives events, and backs itself up; Oracle is severed from the live path.

### Added
- The worker serves website data directly: DO metrics + store scraping, D1 event archive with 1-year retention, `/admin/storage-export`; daily backups to a repo CSV and a live Google Sheet; archive/mirror admin cards; downloads-trend strip; scrape-health webhook; `page_error` beacon with full CTA coverage.

### Changed
- Oracle severed from the live path (restorable via the optional `ORACLE_ENDPOINT` mirror); session artifacts untracked and gitignored.

## [1.8.3] - 2026-09-24

### Summary
Download All Classroom: one control downloads every attachment in the class.

### Added
- Added the route-context Download All Classroom button (engine v3): classroom-wide inventory via `CourseInventoryService`, the `classroom-download-controller`, and a shared 30/min API limiter — enumeration stays inside Classroom's quota while the downloads themselves remain quota-free.
- OAuth2 client wiring for the reserved API download tier.

## [1.8.2] - 2026-09-19

### Summary
The website experience wave: ambient footer, cursor-reactive background, magnetic CTAs, a branded cursor, testimonials, and the Buy Me a Coffee support button.

### Added
- Website: the footer shares the ambient page background (grid + lens), grid lines bend around the cursor (reduced-motion and touch fall back to static), magnetic hover on primary CTAs, the branded cursor with native-cursor suppression, the testimonials section, and the BMC support button.

### Fixed
- Fixed the BMC button shipping an empty image in production (asset referenced but never committed); a guard test now fails CI if the asset vanishes.

## [1.8.1] - 2026-09-18

### Summary
Release-line infrastructure: 147-locale i18n, a signed-Firefox CI leg, mutation testing, and a tamper-evident corpus.

### Added
- `_locales` generated from the translation source (147 locales) with a no-drift CI check; AMO signing pipeline with an env-gated signed-Firefox leg and a unique-per-run QA companion version; a Stryker mutation-score gate over `src/core`; a corpus checksum manifest — a silently edited label fails the build.

### Changed
- Workspace dependencies refreshed.

## [1.8.0] - 2026-09-17

### Summary
The no-dead-ends release: adversarial test program (outcome corpus run differentially against the pure machine AND production, fast-check property invariants, six new simulator failure shapes), the full interrupt taxonomy, the stall deadline, completion verification, the acquisition strategy chain, and the qa-08 resilience journey.

### Added
- Added the download-outcome corpus (`tests/acquire-corpus.test.ts`): 11 failure classes, each run twice — pure `nextAcquireState` and scripted production — which must agree.
- Added the fast-check property suite (`tests/acquire-properties.test.ts`): terminal absorption, sweep boundedness, deadline closure, effect discipline, resolver determinism, mapper totality.
- Added six simulator failure shapes (`srvfail-`, `signin-`, `resetmid-`, `slow-`, `zerobyte-`, `quota-`) with `destroyAfterSend` + `slowChunks` proxy support.
- Added the acquisition strategy chain as data (`direct` → `drive-auth` → reserved `api` tier, disabled per #398) and the chrome downloads BrowserPort adapter (`src/adapters/browser/`).
- Added the qa-08 resilience browser journey: transient 5xx, quota HTML and zero-byte files all reach a classified terminal with zero windows.

### Changed
- Interrupt taxonomy in `onChanged`: transient classes (`NETWORK_FAILED`, `SERVER_FAILED`, `NETWORK_TIMED_OUT`) retry once with a 2 s backoff; `USER_CANCELED` reports cancelled; permanent classes give specific guidance (disk full, file failed, crash, bad content, virus, blocked type).
- Browser-start failures retry once before the guided terminal.
- Completion now verifies the finished `DownloadItem` mime — Chromium can complete a 200 text/html Drive response with no Content-Disposition without ever firing `onDeterminingFilename`, which previously let error pages "succeed" as garbage files.
- Non-Drive HTML responses are refused with a sign-in message instead of being saved.

### Fixed
- Fixed Sheets export URLs being rejected as invalid; scoped content Drive patterns to Google hosts so doomed external buttons never appear.
- Fixed a residual finalized-pending race in the late-403 path.

### Security
- Kept the Google-only download surface; validator allowlist covers every legitimate attachment shape while external look-alikes stay blocked.

## [1.7.9] - 2026-09-17

### Summary
Firefox success honesty, the acquisition strategy chain as data, the BrowserPort chrome adapter, and the reserved API download tier design.

### Added
- Added the acquisition strategy chain (`src/strategies/acquire/strategy-chain.ts`): `direct` → `drive-auth` → reserved `api` tier with per-failure-class answering and a conformance test; the `api` tier is flag-gated off pending the #398 consent model (`docs/API_DOWNLOAD_TIER.md`).
- Added `src/adapters/browser/chrome-downloads-port.ts` — BrowserPort over the real `chrome.downloads` API; the port is no longer tests-only.

### Changed
- Firefox `onCreated` now correlates downloads only; success waits for the browser's own `complete` event, matching Chromium — a download that merely started is not a download that finished.

## [1.7.8] - 2026-09-17

### Summary
The stall deadline and the HTML response guards.

### Added
- Added the 150-second stall deadline (`PENDING_DOWNLOAD_TTL_MS` companion `PENDING_DEADLINE_MS` in `state.ts`): the registry fires an expiry hook that cancels the browser download, reports "This download timed out. Try again.", and cleans up — no button sits in "trying" until the silent TTL reap.

### Fixed
- Fixed non-Drive HTML responses being saved as garbage: both the Chromium filename hook and the Firefox mime guard now refuse them with "This link requires signing in…" on every host, not just Drive.
- Fixed the URL layer: the validator accepts Sheets exports, and content Drive patterns are scoped to Google hosts so external `/file/d/` links no longer produce download buttons that could only dead-end.

## [1.7.7] - 2026-09-17

### Summary
The interrupt taxonomy: every failure class classified, transient failures retried once, the user's own cancellations respected.

### Added
- Added classified handling for every `chrome.downloads` interrupt: transient (`NETWORK_FAILED`, `SERVER_FAILED`, `NETWORK_TIMED_OUT`) retry once in place with a 2 s backoff; `USER_CANCELED` reports cancelled — never an error; permanent classes get specific actionable guidance (disk full, file failed, crash, bad content, virus-infected, blocked type).
- Browser-start refusals retry once, then settle with "Browser blocked the download — check site permissions and try again."

## [1.7.6] - 2026-09-17

### Summary
The adversarial test program: the download-outcome corpus, the scripted production harness, and the differential contract between the pure machine and the real flow.

### Added
- Added the download-outcome corpus (`tests/acquire-corpus.test.ts`): 11 failure classes (validator reject, sweep exhaustion, mid-sweep success, transient retry-then-succeed, permanent fail-fast, storage full, user cancel, stall→timeout, browser-start retry, non-Drive HTML, late-403) each encoded as injected events + expected terminal outcome + expected message class.
- Added the scripted flow harness (`tests/helpers/background-flow.ts`): the real background listeners over a scriptable browser host (`id` / `lastError` / `never` per attempt).
- Every corpus case runs twice — the pure state machine AND production — and they must agree; a divergence is a defect by definition.

## [1.7.5] - 2026-09-14

### Summary
Property-based testing and the adversarial simulator vocabulary.

### Added
- Added the fast-check property suite (`tests/acquire-properties.test.ts`): terminal states absorb every event, the authuser sweep is monotonic and bounded, the deadline closes every non-terminal phase, settle effects are disciplined, and the simulator resolver plus the outcome mapper are deterministic/total.
- Added six adversarial simulator failure shapes: `srvfail-` (503), `signin-` (redirect), `resetmid-` (mid-stream destroy), `slow-` (chunked trickle), `zerobyte-` (empty success), `quota-` (HTML quota page) — with `destroyAfterSend` and `slowChunks` transport support in the MITM proxy.

## [1.7.4] - 2026-09-14

### Summary
S10 groundwork: the shared DOM port multiplexes all observation over one platform MutationObserver, and the V2 stack observes through it.

### Changed
- `src/adapters/dom/mutation-observer-dom-port.ts` multiplexes subscriptions over one platform observer; the V2 engine, route classifier and orchestrator observe through the port (S10 groundwork for gate G3 — the V1 strip itself remains gated on a clean store release).

## [1.7.3] - 2026-09-14

### Summary
Download All fully stabilized and the QA runbook reached full automated coverage.

### Fixed
- Fixed the Download All hang root cause: the aggregation loop seeded `inProgress` from the previous pass like the sticky flags, making in-progress permanent once buttons left the loading state — groups could never reach `allCompleted`. `inProgress` is now live, class-derived state.
- Fixed group rendering in background tabs: requestAnimationFrame is suspended in occluded tabs, so `scheduleRefresh` now flushes on a 250 ms timer when the document is hidden.
- Fixed the last three harness gaps in the QA journeys: the anchored-popup stub (synthetic active Classroom tab), the simulator submissions-container contract (`/g/tg/` viewer anchors; a function-as-attribute bug that dropped `data-submission-attachment-id` entirely), and journey corrections (popstate target, duplicate load-more id, delayed-post timer race).

## [1.7.2] - 2026-09-14

### Summary
Gate G2 complete: the S6 bridge (typed BridgePort, page relay, worker download service) and the Engine Mode popup control shipped; S5 closed.

### Added
- Added the Engine Mode popup control (#684, `cqdV2Mode`): a separate settings section (Legacy / New, API hidden until the OAuth phase), live switching via the mode controller, one-click rollback.
- Added the worker-side bridge download service: bridge requests drive the existing download state machine and terminal statuses settle each request exactly once (new `setDownloadStatusListener` seam firing before the tab guard, so no-tab bridge requests settle).

### Changed
- The page bus's `download:requested`/`download:settled` topics cross the BridgePort (`bridge-relay.ts`); decision topics flow through the S5 role bus.

## [1.7.1] - 2026-09-13

### Summary
S5 complete: the four roles (Detect/Compute/Render/Harden) wrap the existing engines verbatim behind the page event bus, with zero behavior change proven by the full suite.

### Added
- Added the page event bus topics (`route:changed`, `post:scanned`, `file:discovered`, `decision:flags`, `decision:placement`, `render:applied`, `correction:needed`, `budget:throttle`) published by the roles after each scan cycle.
- Added the architecture fitness rule banning role-to-role imports.

## [1.7.0] - 2026-09-13

### Summary
The zero-tab contract completed and verified in real browsers.

### Changed
- The bypass-tab mechanism was removed entirely (entry scripts, registry index, `CQD_BYPASS_SUCCESS`/`CQD_403_SEEN`/consent/register handlers, cancel-flow tab removal): `chrome.tabs.create` no longer exists anywhere in background code — verified in all three built bundles.
- Forbidden failures run the full account bound: an early-exit on identical failure reasons was deliberately rejected because identical reasons cannot distinguish "no account has access" from "a later account holds access".

### Fixed
- Fixed a late 403 from a still-bound tab resurrecting the cycle on an already-successful pending (finalized guard, covered by a flow test written red-first).
- Added the `authlocked-` simulator fixture (403 unless `authuser=1`) proving 403 → invisible sweep → bytes → button success end-to-end in qa-06.

## [1.6.9] - 2026-09-13

### Summary
The account-cycling fix for #537/#547 and the endpoint switch.

### Changed
- Drive downloads target `drive.usercontent.google.com/download?...&confirm=t` through the shared `drive-endpoint` module consumed by both the content URL layer and the background normalizer — the byte-serving endpoint Drive's own "Download anyway" link lands on.
- Forbidden failures cycle the signed-in accounts on both browsers (Firefox no longer terminal-fails on the first 403); a forbidden-family download interrupt (`SERVER_FORBIDDEN`/`ACCESS_DENIED`) now retries the next account instead of terminal-failing.
- Download All groups book failures stickily (`file.failed` survives the per-file auto-reset) so mixed groups settle.

### Fixed
- Fixed #537 (zen/Firefox, severity 5: "never ever works") and #547 (Brave: "download is unavailable") — downloads that start but fail now sweep accounts invisibly first.

## [1.6.8] - 2026-09-13

### Summary
The Manual-QA Replay pipeline completed: real-browser journeys for every runbook check, real download verification, the generated runbook report, and the gated live-Classroom canary.

### Added
- Journeys qa-01…qa-06 drive the built extension over the deterministic simulator: per-file downloads verify real bytes over TLS plus served Content-Disposition, the Drive gated-file flow runs the interstitial click-through, and the Download All, flags, popup and navigation flows are asserted end-to-end.
- Added the artifact-based report generator (`qa-artifacts/report.md` rebuilt from per-check `result.json` files only) and the `QA_LIVE_CLASSROOM=1`-gated read-only production canary.

## [1.6.7] - 2026-09-12

### Summary
The Manual-QA Replay pipeline foundation: a deterministic Classroom-shaped simulator served over a local MITM proxy, because route interception cannot feed Chromium's download manager — real downloads need real sockets.

### Added
- Added the typed scenario model, page builder, SPA router and Drive/Docs byte servers (`tests/simulator/`), a test-only CA with per-origin certificates, and the simulator-sanity journey proving the served surface under the real `classroom.google.com` origin.

## [1.6.6] - 2026-09-12

### Summary
Detection and naming hardening: the naming core extracted, the download registry rebuilt on one authoritative map, and four more labeled defects closed.

### Added
- Added the locale-driven `TypeLabelRegistry` with anchored, extension-corroborated label stripping (`core/name/{derive,strip,sanitize,verify}`), fixing localized type labels leaking into filenames (#541).
- Added the canonical action-button pattern table (D3) shared by keyword scoring, the smart detector and the exclusion engine.

### Fixed
- Fixed the four-map download registry races with one authoritative registry and indexes-over-truth (D11).
- Fixed V2-primary rendering through the render strategy (D8) and the docs/code default-mode mismatch (D9).
- Fixed locale-driven type labels (D10) and Google Sheets attachments not receiving download buttons (#546).

## [1.6.5] - 2026-09-12

### Summary
Corpus-first fixes for the second defect wave: count corroboration, chip-gated text, the canonical exclusion table, whole-token exclusions, and Unicode month keys.

### Fixed
- Fixed comment-count false positives from dates in count shells via a corroboration floor (D12) and chip-gated container text (D13).
- Fixed the canonical action-button exclusion boundary and count-ceiling edge (D3/D4).
- Fixed V2 text exclusion rules still substring-matching — moved to the shared whole-token matcher (D14).
- Fixed `parseUnicodeDate` month keys matching substrings (D15).

## [1.6.4] - 2026-09-11

### Summary
Whole-token matching for exclusion and phrase rules (D6), with its corpus cases written red-first.

### Fixed
- Fixed substring false positives in exclusion matching: the shared matcher operates on whole tokens with an attribute-context phrase policy (D6).

## [1.6.3] - 2026-09-10

### Summary
Detection defenses: the numeral layer sanity-checks the DOM truth it trusts, and the D6 false-positive corpus was captured red.

### Fixed
- Fixed blind trust in the L0 DOM signal — the numeral layer sanity-checks it (D5).
- Added the D6 false-positive corpus cases (red) pinning the substring-matching defect.

## [1.6.2] - 2026-09-10

### Summary
First labeled-defect wave: Armenian keyword coverage, token-exact word numbers, and Arabic tashkeel folding.

### Fixed
- Fixed Armenian keyword coverage (D1), substring word-number matching (D2), and Arabic tashkeel folding in keyword matching (D7).
- Added an own-property guard on the word-number token lookup.

## [1.6.1] - 2026-09-10

### Summary
The Engine V4 foundation (gates G0/G1): a labeled accuracy corpus with ratcheting floors, typed contracts + event bus + pure acquisition state machine, the extracted pure detection core, and hardened release gates.

### Added
- Added the accuracy corpus and gate: labeled expectations across locales, exact-match C1 with a ratcheting `knownFailures` list, statistical floors C2 (ADR-0008).
- Added `contracts/` (ports, topics), `bus/event-bus.ts` with subscriber isolation, the pure `core/acquire/state-machine.ts` (bounded authuser rotation as data, forced-deadline timeout, every path settles), and the architecture fitness suite (ADR-0007).
- Added hardened e2e, accuracy, and release gates to CI (#762).

### Changed
- Extracted the detection core into pure modules: `core/detect/{normalize,numerals,matching,action-buttons,ceilings}`.

## [1.6.0] - 2026-09-10

### Summary
The Engine V4 foundation (gates G0/G1): a labeled accuracy corpus with ratcheting floors, typed contracts + event bus + pure acquisition state machine, the extracted pure detection core — plus the security-audit and gate-hardening roll-up that closed the 1.5 line.

### Added
- Added the accuracy corpus and gate: labeled expectations across locales, exact-match C1 with a ratcheting `knownFailures` list, statistical floors C2 (ADR-0008).
- Added `contracts/` (ports, topics), `bus/event-bus.ts` with subscriber isolation, the pure `core/acquire/state-machine.ts` (bounded authuser rotation as data, forced-deadline timeout, every path settles), and the architecture fitness suite (ADR-0007).
- Added hardened e2e, accuracy, and release gates to CI (#762), including the security audit, dependency updates and CI hardening roll-in (#665).
- Added `crypto.randomUUID()`-based secure identifiers and student-work trust-boundary coverage.

### Changed
- Extracted the detection core into pure modules: `core/detect/{normalize,numerals,matching,action-buttons,ceilings}`.
- Adopted the wxt 0.21 strict tsconfig (`verbatimModuleSyntax`, `noImplicitOverride`); hardened index access in detection keyword lookups.

### Fixed
- Fixed the `pendingByUrl` race condition — concurrent same-URL downloads are now tracked independently (#672).
- Removed the unused `tabs` permission from the manifest (least privilege).

## [1.5.9] - 2026-06-10

### Summary
Consolidated low-risk fixes from reviewed draft PRs and repository hygiene.

### Changed
- Merged the consolidated safe draft-PR fix sets (#605, #606) and repo path/hygiene cleanups.

## [1.5.8] - 2026-05-26

### Summary
Accessibility and performance: popup controls fully labeled and DOM traversal optimized.

### Added
- Added explicit accessibility labels to popup controls (#558) and share-panel accessibility linkage (#557).

### Changed
- Optimized DOM traversal with combined CSS selectors (#539) — fewer passes over busy Classroom pages.

## [1.5.7] - 2026-04-04

### Summary
Security hardening of the debug surface and a toolchain upgrade.

### Fixed
- Hardened debug panel rendering against XSS: runtime values are escaped before HTML injection.

### Changed
- Upgraded the workspace toolchain and test stack.

## [1.5.6] - 2026-03-20

### Summary
Cryptography, accessibility and test coverage for Student Work resolution.

### Changed
- Replaced `Math.random` identifiers with Web Crypto (`crypto.randomUUID`) for secure IDs.
- Updated all workspace dependencies to latest.

### Fixed
- Added missing aria-labels and synced titles for icon-only buttons.

### Added
- Added student-work test coverage: runtime relay flow, channel timeout cleanup, cryptographic nonce format, and trust-boundary documentation.

## [1.5.5] - 2026-03-17

### Summary
A packaging optimization release focused on reducing extension size while preserving stable classroom behavior.

### Added
- Added tighter packaging checks for Student Work and core download modules to prevent unnecessary artifact growth.

### Changed
- Reduced bundled payload by trimming unused runtime paths and release artifacts.

### Fixed
- Fixed extension package bloat that increased install and update cost on slower networks.

## [1.5.4] - 2026-03-16

### Summary
A performance-focused release with two targeted throughput improvements across scan and download orchestration.

### Added
- Added lightweight scan throttling safeguards for busy Student Work pages.

### Changed
- Improved scan scheduling throughput for large submission boards.
- Improved download-state propagation throughput to reduce UI lag during multi-file runs.

### Fixed
- Fixed repeated heavy-pass work that could slow down larger Classroom pages.

## [1.5.3] - 2026-03-15

### Summary
Introduced a new flags/files detection layer to keep ownership and mapping stable across complex Classroom layouts.

### Added
- Added a dedicated correlation layer that aligns file cards and flag ownership with stricter DOM boundaries.

### Changed
- Updated detection order so file identity and flag identity resolve from the same scoped card context.

### Fixed
- Fixed edge cases where shared wrappers could cause mis-scoped file or flag decisions.

## [1.5.2] - 2026-03-14

### Summary
A focused stabilization release delivering bug fixes and stronger security hardening for production classrooms.

### Added
- Added stricter URL validation and safer resolver guardrails for indirect Student Work links.

### Changed
- Improved defensive checks around download-state transitions and resolver message-bridge handling.

### Fixed
- Fixed download-state and mapping regressions that could impact reliability under mixed attachment sets.

## [1.5.1] - 2026-03-13

### Summary
Expanded Student Work tap coverage so teachers can download attached files and media directly from submissions.

### Added
- Introduced support for Student Work tap downloads based on real user needs — big thanks to @Ahmed for the valuable feedback

### Changed
- Aligned Student Work button rendering and Download All wiring with the stable classroom download flow.

### Fixed
- Fixed early Student Work gaps where some submissions were not reachable through the normal download UX.

## [1.5.0] - 2026-03-10

### Summary
This release stabilizes the current DOM-first engine architecture and brings the extension to the best practical state it has reached so far for real Classroom usage. The main focus is accuracy: better download targeting, cleaner button placement, cleaner flag placement, stronger bad-link rejection, and a stronger V2 foundation without changing the live user experience unnecessarily.

### Added
- Added a clearer V2 foundation around discovery, scoring, validation, and repair so future engine work can move forward without rewriting the stable path.
- Added baseline tooling for selector catalogs, runtime capture, and regression verification to make future refactors safer.
- Added stronger test coverage for attachment targeting, invalid Docs-family links, URL normalization, popup behavior, and live toggle reactions.
- Added real-time flag toggle handling so comment and edited badges react immediately when settings are changed.

### Changed
- Tightened download-target classification so the extension prefers real attachment surfaces instead of loose post-body links.
- Improved Google URL normalization for real Classroom, Drive, and Docs flows, including `/u/<number>/...` variants.
- Improved popup settings behavior and changelog/settings interaction flow while keeping the extension runtime stable.
- Reframed the engine roadmap so the stable DOM-first milestone remains `1.5.0`, and API-assisted discovery becomes the later `1.6.0` step.

### Fixed
- Fixed random download buttons appearing on Google Forms and Google Sheets links that are not real downloadable file attachments.
- Fixed missing download buttons on real Classroom attachment cards after the stricter link filtering pass.
- Fixed duplicate or nested flag borders where both the full post and an inner section could receive styling.
- Fixed download completion states that could remain stuck in loading even after the browser finished the file.
- Fixed popup image loading regressions in development caused by an overly strict CSP allowance.
- Fixed several false-positive and false-negative paths around post-card detection and attachment promotion.

## [1.4.0] - 2026-03-08

### Summary
A large architecture and reliability milestone that introduced the V2 engine foundation in shadow mode. This release focused on building a safer internal future without sacrificing the current stable behavior that users already rely on.

### Added
- Added the V2 orchestrator, route classification, canonical model, placement pipeline, and flag-scoring foundation.
- Added shadow-mode comparison and diff tooling so V2 can be measured against the legacy engine before takeover.
- Added selector-scoring and fallback structures to prepare for Classroom DOM changes.
- Added deeper validation, correction-queue, and performance-budget modules for future runtime governance.
- Added debugging and baseline tooling for safer engine iteration.

### Changed
- Shifted engine work from isolated scripts toward a unified orchestrated runtime model.
- Improved internal separation between discovery, decision-making, rendering, validation, and repair.
- Updated release planning so future engine steps can be shipped in deliberate milestones instead of hidden rewrites.

### Fixed
- Fixed several legacy fragility points by introducing stronger structure around selectors and rendering responsibility.
- Fixed multiple hard-to-debug areas by giving the codebase clearer module boundaries and testing seams.

## [1.3.9] - 2026-03-06

### Summary
A release focused on changelog consistency and product communication across the extension and website.

### Added
- Added a clearer manual changelog source flow for predictable releases.
- Added stronger coverage for changelog publishing and display behavior.

### Changed
- Improved release communication consistency between extension and website surfaces.
- Standardized changelog formatting and release-note structure.

### Fixed
- Fixed inconsistent changelog visibility and stale update-state edge cases.

## [1.3.8] - 2026-03-02

### Summary
A changelog reliability release that made updates detectable even when the version number stayed the same.

### Added
- Added revision-aware changelog tracking for same-version republishes.
- Added stronger integration coverage for update and seen-state behavior.

### Changed
- Changed changelog detection to use version plus content revision instead of version alone.
- Improved update-state handling in changelog flows.

### Fixed
- Fixed same-version publish cases where users could miss important new changelog content.
- Fixed stale changelog state after content updates.

## [1.3.7] - 2026-03-01

### Summary
A UI and UX polish release for the changelog experience.

### Added
- Added stronger website changelog integration from extension surfaces.
- Added cleaner user-facing release communication.

### Changed
- Improved changelog action layout and button arrangement.
- Refined changelog interaction behavior for a smoother user experience.

### Fixed
- Fixed close-button layout and hover inconsistencies.
- Fixed footer/button layout issues in the changelog view.

## [1.3.6] - 2026-02-20

### Summary
A dependency and compatibility maintenance release.

### Added
- Added compatibility guardrails for the development and runtime toolchain.

### Changed
- Updated dependency routing and browser-development compatibility behavior.

### Fixed
- Fixed `minimatch` and ESM export compatibility failures that broke dev startup.

## [1.3.0] - 2026-02-09

### Summary
A major reliability and security hardening release across the extension, worker, and analytics path.

### Added
- Added stronger analytics resilience, runtime checks, and security-oriented hardening.
- Added stricter validation for extension-side data handling.

### Changed
- Improved analytics transport, buffering, and retry behavior.
- Improved queue integrity and safer processing defaults.

### Fixed
- Fixed cancellation accounting inconsistencies and flush edge cases.
- Fixed multiple reliability issues in the event-processing path.

## [1.2.7] - 2026-02-04

### Summary
A broad security and operations maturity release.

### Added
- Added stronger extension-side protections and wider security coverage.
- Added broader dashboard and telemetry integrations.

### Changed
- Improved resilience under heavy workloads and production-like flows.
- Improved ingestion and retry behavior across connected services.

### Fixed
- Fixed auth, telemetry, and integration regressions discovered under harder testing conditions.

## [1.2.3] - 2026-02-02

### Summary
A usability and telemetry consistency release.

### Added
- Added better feedback and uninstall integration paths.

### Changed
- Improved schema alignment between the extension and backend endpoints.

### Fixed
- Fixed inconsistent telemetry fields in specific event paths.

## [1.2.2] - 2026-01-31

### Summary
A cancellation polish release.

### Added
- Added extra coverage and safety checks for cancel behavior.

### Changed
- Improved cancel responsiveness and clearer cancel-state handling.

### Fixed
- Fixed inconsistent cleanup after cancellation.

## [1.2.1] - 2026-01-29

### Summary
A unified cancel-system iteration release.

### Added
- Added unified cancel-system handling for active operations.

### Changed
- Refined cancel and retry behavior.

### Fixed
- Fixed slow cancel-state reflection edge cases.

## [1.2.0] - 2026-01-27

### Summary
The first cancellation-focused release.

### Added
- Added core cancel-download functionality for in-progress operations.

### Changed
- Updated operation lifecycle handling to support cancellation.

### Fixed
- Fixed flows where in-flight operations could not be interrupted.

## [1.1.10] - 2026-01-25

### Summary
A late 1.1 stability release.

### Added
- Added more stability checks for repeated Classroom workflows.

### Changed
- Tuned runtime defaults for safer long-session operation.

### Fixed
- Fixed regressions discovered during prolonged usage sessions.

## [1.1.5] - 2026-01-22

### Summary
A mid-line quality and compatibility release.

### Added
- Added broader compatibility checks for supported browsers.

### Changed
- Improved popup and runtime consistency.

### Fixed
- Fixed smaller behavior mismatches in repeated task flows.

## [1.1.1] - 2025-12-21

### Summary
A post-1.1 stabilization release.

### Added
- Added background-flow instrumentation and coverage.

### Changed
- Improved queue defaults and error-handling behavior.

### Fixed
- Fixed early 1.1 runtime failures.

## [1.1.0] - 2025-12-21

### Summary
A feature and packaging expansion release.

### Added
- Added broader multi-browser support improvements.

### Changed
- Updated setup and runtime behavior for wider compatibility.

### Fixed
- Fixed packaging and configuration mismatches.

## [1.0.1] - 2025-12-20

### Summary
A post-launch stabilization release.

### Added
- Added better diagnostics for analytics and sync behavior.

### Changed
- Improved repeat-use compatibility and reliability.

### Fixed
- Fixed the first wave of regressions after 1.0.0.

## [1.0.0] - 2025-12-17

### Summary
The first stable production release of Classroom Quick Downloader.

### Added
- Added the core one-click Google Classroom download workflow.
- Added the baseline product and data contracts used by the stable extension line.

### Fixed
- Fixed pre-stable blockers before the public release.

## Before 1.0.0

The test versions. Each GitHub release has the full notes.

| Version | Date | What changed |
|---|---|---|
| 0.11.1 | 2025-12-10 | Usage events reach the server again |
| 0.11.0 | 2025-12-10 | The analytics server and a more robust client |
| 0.7.0 | 2025-11-29 | "Download all" button for groups of files |
| 0.6.7 | 2025-11-23 | Tooltips for flags; buttons and flags no longer disappear |
| 0.6.0 | 2025-11-22 | Edited and "both" frames, dark mode |
| 0.5.3 | 2025-11-22 | 75 languages |
| 0.4.37 | 2025-11-20 | "Trying" state, faster and more robust Drive downloads |
| 0.4.0 | 2025-11-19 | Comment frame and badge |
| 0.3.3 | 2025-11-19 | Fix for issue #41 |
| 0.3.0 | 2025-11-18 | More download cases, clear error messages |
| 0.2.2 | 2025-11-18 | Error handling, large files, no more random .html files |
| 0.2.1 | 2025-11-15 | First stable build to try |
| 0.2.0 | 2025-11-15 | Second test build |
| 0.1.0 | 2025-11-08 | First version: a download button beside each attachment |
