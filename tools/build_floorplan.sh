#!/usr/bin/env bash
# Build the floorplan map from the tracked inputs and export a shareable copy.
#
#   tools/build_floorplan.sh <output-html>
#
# Inputs: pages/floorplan-src/ (architecture.json and descriptions/), tracked in git.
# Tool:   the public floorplan scripts (MIT), pinned to one tag and commit.
# Agent:  Gemini fills descriptions for new and changed files (GEMINI_API_KEY).
# Output: one self-contained HTML file with no local paths, no assistant prompts
#         and no health check (the export default).
#
# Used by .github/workflows/github-pages.yml. Runs locally too.
set -euo pipefail

out="${1:?usage: tools/build_floorplan.sh <output-html>}"
root="$(cd "$(dirname "$0")/.." && pwd)"
tool_repo="https://github.com/haydenschmitty/floorplan.git"
tool_tag="floorplan--v0.11.0"
tool_sha="94f81b463b7617e06d873ac71323ce71644c8399"
tool_dir="${FLOORPLAN_TOOL_DIR:-$(mktemp -d)/floorplan-tool}"

if [ ! -d "$tool_dir/.git" ]; then
  git clone --quiet --depth 1 --branch "$tool_tag" "$tool_repo" "$tool_dir"
fi
actual_sha="$(git -C "$tool_dir" rev-parse HEAD)"
if [ "$actual_sha" != "$tool_sha" ]; then
  echo "error: floorplan tool is $actual_sha, expected $tool_sha" >&2
  exit 1
fi
scripts="$tool_dir/skills/floorplan/scripts"

# floorplan/ is the tool's working folder, and git ignores it. On a developer
# machine it holds the owner's live map, which must never be deleted: only CI
# starts it fresh.
work="$root/floorplan"
if [ -e "$work" ] && [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "error: $work exists. This script resets it, so it runs only in CI." >&2
  echo "Locally, update the map with the floorplan plugin, then run:" >&2
  echo "  node floorplan/serve.mjs --export <file>" >&2
  exit 1
fi
rm -rf "$work"
mkdir -p "$work"
cp -R "$root/pages/floorplan-src/." "$work/"

cd "$root"
ai_cache="${FLOORPLAN_AI_CACHE:-}"
FLOORPLAN_UNATTENDED=1 node "$scripts/scan.mjs" "$root" --unattended
FLOORPLAN_UNATTENDED=1 node "$scripts/build.mjs" "$root" --unattended
# The agent step: reuse earlier AI descriptions (CI cache), then Gemini describes
# what is still new or changed (skipped without GEMINI_API_KEY).
FLOORPLAN_AI_CACHE="$ai_cache" python3 tools/floorplan_ai_describe.py "$scripts/describe.mjs"
FLOORPLAN_UNATTENDED=1 node "$scripts/build.mjs" "$root" --unattended
if [ -n "$ai_cache" ]; then python3 tools/floorplan_ai_describe.py --save "$ai_cache"; fi
mkdir -p "$(dirname "$out")"
node "$work/serve.mjs" --export "$out"

if grep -q '/Users/\|/home/runner' "$out"; then
  echo "error: the export contains a local path" >&2
  exit 1
fi
echo "floorplan export: $out"
