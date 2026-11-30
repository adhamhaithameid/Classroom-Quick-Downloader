# Issue tracker

This repository tracks work in Beads (`bd`). The issues live in a local Dolt
database. GitHub issues are the incoming surface for user reports.

## Tracker

Run each command from the repository root of the primary checkout.

- Read the workflow: `bd prime`.
- Create a ticket: `bd create --title="..." --description="..." --type=bug --priority=2`.
- Set the parent: `--parent=Classroom-Quick-Downloader-<id>`. The short id without the prefix is not found.
- Add a blocker: `bd dep add <ticket> <blocker>`.
- Start work: `bd update <id> --claim`.
- Finish work: `bd close <id> --reason="..."`.
- Print the `BEAD ME UP` block in chat after each change. `AGENTS.md` defines the format.

## GitHub issues

Each GitHub issue maps to one bead. The bead holds the work, and the issue is
the report. The bead description names the issue number.

## Triage roles

| Role | Bead state | Label |
|---|---|---|
| needs-triage | open | `needs-triage` |
| needs-info | open | `needs-info` |
| ready-for-agent | open, with acceptance criteria | `ready-for-agent` |
| ready-for-human | open | `ready-for-human` |
| wontfix | closed | `wontfix` |

## Rules for the writing skills

- `to-spec` writes the spec to `docs/superpowers/specs/<date>-<slug>.md`. The bead names the spec path.
- `to-tickets` creates one bead for each ticket. The description holds what to build, the acceptance criteria, and the blockers.
- `triage` writes each comment for a reporter as a draft on the bead. The owner approves the draft before anyone posts it.
