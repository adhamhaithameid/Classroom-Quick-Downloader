# Manual Changelog Operations

## 1. Goal
Operate extension and website changelog content through source-controlled manual files.

## 2. Source Files
- `data/changelog/extension-changelog.manual.md`: the one source for the popup, the website,
  the feed, `user-friendly-changelog.md` and the GitHub release notes.
- `data/changelog/extension-pill-rules.manual.json`
- `data/changelog/release-version.manual.json`

## 3. Required Format (Markdown)
One block per version, newest version first. Each block has all three parts. Write
"- Nothing in this version." in an empty part. Use plain words, no emoji, and at most
160 characters in a line. A part with more than five lines needs `####` groups.

```md
## v1.3.9
### Summary
...
### Added
- ...
### Changed
- Nothing in this version.
### Fixed
- ...
```

A large release can be split into smaller entries. The heading says which release an entry
belongs to; the marker "Part of X. Not a separate store release." is added for you.
Each split entry comes from real commits, with their real date:

```md
## v1.8.9.1 (part of 1.8.9, 2026-09-29)
```

Do not give a split entry a number that has a tag or a store version of its own.

## 4. Generate Runtime Artifacts
Run from repo root:

```bash
pnpm run sync:manual-changelog
```

Generator outputs:
- `website/src/lib/content/changelog.manual.generated.{json,ts}`
- `website/src/lib/content/release-version.manual.generated.{json,ts}`
- `extension/entrypoints/utils/manual-changelog.generated.{json,ts}`
- `user-friendly-changelog.md`

## 5. Validation
Run:

```bash
pnpm run check:changelog
pnpm -C website check
pnpm -C website test
pnpm -C extension compile
pnpm -C extension test
```

## 6. Publish Checklist
1. Update manual source files.
2. Run `sync:manual-changelog`.
3. Run validation commands.
4. Verify website changelog page and extension popup locally.
5. Commit both source and generated files together.

## 7. Pill Rules (Extension)
- Managed by `extension-pill-rules.manual.json`.
- Current critical behavior requirement:
  - major red pulse for target versions `1.3.7` and `1.3.8`.

## 8. Legacy Runtime Customization
Cloudflare/Oracle legacy changelog runtime controls are retained for rollback but are not the active source in manual mode.
