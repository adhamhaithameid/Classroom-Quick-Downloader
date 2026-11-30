# Spec: popup document title

Tracker: `Classroom-Quick-Downloader-sqa9.8.9`. Parent: `sqa9.8`.

## Problem Statement

The popup document has the title "Default Popup Title". The title is a
placeholder from the build tool. It shows in the tab list of the extension
page and in the inspector.

## Solution

The popup document title is the name of the extension.

## User Stories

1. As a user, I want the correct name on the popup page, so that I know which extension the page belongs to.
2. As a supporter, I want the correct name in a screenshot of the inspector, so that I can identify the page.
3. As a maintainer, I want a check that the title equals the manifest name, so that the two cannot drift apart.

## Implementation Decisions

- The title is a static line in `extension/entrypoints/popup/index.html`.
- The title equals the `name` in `extension/wxt.config.ts`.
- No script sets the title. The extension name is one literal string in every locale.
- The plan said that a script sets the title at popup start. A static line is the smaller change, and it is correct before the first script runs.

## Testing Decisions

- A good test reads the two source files and compares the title with the manifest name.
- The test file is `extension/tests/popup-document-title.test.ts`.

## Out of Scope

- A localized extension name. The manifest name is one literal string.
- The other literal English text of the popup.

## Further Notes

- The cause is confirmed. The literal is at `extension/entrypoints/popup/index.html:6`.
