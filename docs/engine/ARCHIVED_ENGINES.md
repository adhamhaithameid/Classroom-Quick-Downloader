# Archived engines, and "Download all classroom" on hold

Decision of the owner, 2026-12-26. V4 is the one engine that users get. The other
engines stay in the code as an archive. Do not delete them (confirmed the same day, #677).

## What a shipped build does now

| Part | State |
|---|---|
| V4 | Always runs, whatever engine an old install has stored |
| Legacy (V1), V2, V3, Shadow | Archived. A shipped build never starts them |
| `comment_frame`, `edited_frame`, `download_all` | Not in a shipped build. These are the page scripts of Legacy, over 600 KB in each tab |
| Engine router, shadow comparison, debug panel | Not started in a shipped build |
| Classic download engine | Never chosen. V4 always saves with the new one |
| Engine section in the popup | Removed, with the API option in it |
| "Download all classroom" | On hold, not shown. It was never tested to the end |
| `identity` permission and `oauth2` block | Not in the manifest. Only the two parts above needed them |

When V4 fails on a page, V4 starts again, once. Before the archive, Legacy took
over there.

## Where the switches are

- **Engines:** `ARCHIVED_ENGINES_RUN` in `extension/src/engines/engine-profile.ts`.
  It is false in a production build. Unit tests and the lab build still start the
  archived engines, so a comparison stays possible.
- **Page scripts:** `ARCHIVED_PAGE_SCRIPTS` in `extension/tools/shipped-build-faults.ts`. The production
  build leaves them out, and fails if one comes back or if any file writes to the console.
- **"Download all classroom" and the API option:** the manifest in
  `extension/wxt.config.ts`. `isApiConfigured()` finds no permission there, so the
  button, the option and every API call are off.

## Why

The live test on real classes ([report](../research/2026-12-25-live-engine-lab.md)):
V3 had 0 of 16 correct "Download post" buttons, and Shadow 0 of 8. V2 is the base
of V4 without its fixes. Legacy needs six times more text work than V4.

## To bring "Download all classroom" back

1. Add `'identity'` to `permissions`, and this block, to `extension/wxt.config.ts`:

   ```ts
   oauth2: {
     client_id: "1002516920728-9lsgcjbbk2rvheeibaktfoigm0t02goi.apps.googleusercontent.com",
     scopes: [
       "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
       "https://www.googleapis.com/auth/classroom.coursework.students.readonly",
       "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
     ],
   },
   ```

2. Give the button a time limit and a clear text. Today it waits without end when
   the Google window gets no answer, and says only "Could not list the files" when
   the user is not signed in to Chrome.
3. Test it in the lab with a person: `downloads.mjs ... class`.
4. Turn the guard in `extension/tests/manifest-least-privilege.guard.test.ts`.

## To delete the archive later

V4 is made of parts of the old engines. Do not delete these with them:

- `src/engines/v2/engine-v2.ts` and `src/v2/`: the page part of V4.
- `src/engines/v3/`: the class that V4 extends. The API parts can go if
  "Download all classroom" is dropped for good.
- `src/download-all/` and `entrypoints/student_work_*`: student work uses them.

What can go: `src/engines/v1/`, `src/compare/`, `src/v2/compat/`,
`src/engines/router/`, the classic download engine, and the scripts
`comment_frame`, `edited_frame` and `download_all`, after a check of each import.
