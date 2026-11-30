# Spec: orient hidden-file count

Tracker: `Classroom-Quick-Downloader-sqa9.8.10`. Parent: `sqa9.8`.

## Problem Statement

`scripts/orient` lists six dirty files. It then prints how many more files exist.
With more than six dirty files, Bash 3.2 reports a syntax error, and the line
shows no count. Bash 3.2 is the default shell on macOS.

## Solution

The line shows the count of the files that the list hides.

## User Stories

1. As an agent, I want the count of the hidden dirty files, so that I know the size of an uncommitted change.
2. As an agent, I want no error on the standard error stream, so that a hook that reads the output stays clean.

## Implementation Decisions

- The subtraction uses arithmetic expansion with an unquoted variable name.
- The line format stays `  ... N more`.
- The test runs the script with `/bin/bash`, because that path is Bash 3.2 on macOS.

## Testing Decisions

- A good test drives the script through a real temporary Git repository and reads the script output.
- The test asserts `dirty:  8 files` and `... 2 more`.
- The test creates eight untracked files after one empty commit.

## Out of Scope

- The 15-line output budget.
- The `bd ready` summary lines.

## Further Notes

- The cause is confirmed by a direct run. Bash 3.2 reports `operand expected (error token is ""8" - 6")` for the quoted operand.
- Bash 5 accepts the quoted operand, so the defect appears only on macOS with the default shell.
