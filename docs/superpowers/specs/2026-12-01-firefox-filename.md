# Spec: Firefox downloads get the real filename (#940)

Tracker: `Classroom-Quick-Downloader-sqa9.8.4`. Parent: `sqa9.8`.

## Problem Statement

A user on Firefox clicks the download button for a PDF attachment. The file
saves as `download` with no extension. Three attachments from one post save as
`download`, `download(1)`, and `download(2)`. The file content is correct.
Only the name is wrong, so the operating system cannot open the file.

## Solution

Firefox saves each file under its Classroom title with its extension. An
active folder template shapes the name in the same way as on Chromium.

## User Stories

1. As a student on Firefox, I want each download to keep its real name, so that I can open the file.
2. As a student on Firefox, I want three attachments to have three distinct names, so that I can tell the files apart.
3. As a Pro user on Firefox, I want my folder template to apply, so that Firefox and Chromium save files in the same shape.
4. As a Chromium user, I want no change, so that my downloads keep their current names.
5. As a user who re-downloads from history on Firefox, I want the browser to name a file that has no title, so that the download still starts.

## Implementation Decisions

- One function resolves the filename from the facts of a download. It composes the base name and applies the folder template.
- The Chromium naming event calls the function with the response facts. Those facts are the MIME type and the name that the browser suggests.
- The download call passes the result as `filename` on Firefox. The response facts are absent there, because the response has not arrived.
- The download call passes no filename in two cases. The first case is Chromium. The second case is a download without a title, such as a re-download from history.
- The Chromium download call does not change.

## Testing Decisions

- A good test drives the real background listeners through a download request. It asserts the options that `chrome.downloads.download` receives.
- The test file is `extension/tests/background-940-firefox-filename.test.ts`. It uses the harness `tests/helpers/background-flow.ts` with `isFirefox: true`.
- The folder template case reads the template through the real settings store.
- A real-browser check belongs in the Firefox QA suite. One click saves one file with its real name.

## Out of Scope

- A folder template on Firefox, when the response gives a different extension from the page.
- The `SIZE_MISMATCH` entry in the diagnostics of the reporter.
- The console error of the language controller. That is `sqa9.8.5`.

## Further Notes

- The cause is confirmed. The naming logic existed only in the listener at `extension/entrypoints/background/index.ts`, behind `!IS_FIREFOX`. The download call passed only the URL, the save option, and the conflict option.
- Firefox has no `onDeterminingFilename` event. The naming decision now lives in `resolveDownloadFilename` in `name-template.ts`.
- The earlier fix for #821 stated that Firefox needs nothing, because the server name is enough. That statement is not correct for Drive export responses.
- The reporter proposed the same change in the issue. The fix here also applies the folder template and shares the function with Chromium.
