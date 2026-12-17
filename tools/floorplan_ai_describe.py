#!/usr/bin/env python3
"""Fill the floorplan's description worksheets with Gemini.

The floorplan tool writes one worksheet per part of the app for every file or
route that has no description yet, or whose code changed ("review"). This
script sends each worksheet to Gemini and writes the names and descriptions
back into floorplan/descriptions/<key>.json. Then build.mjs runs again.

    GEMINI_API_KEY=... python3 tools/floorplan_ai_describe.py <describe.mjs path>
    python3 tools/floorplan_ai_describe.py --overlay <cache dir>   before the build
    python3 tools/floorplan_ai_describe.py --save <cache dir>      after the build

The cache keeps descriptions that Gemini wrote on earlier runs, so each file is
described once. --overlay fills only entries that the tracked inputs leave
empty: a description a person wrote always wins.

Without GEMINI_API_KEY it does nothing, and the map keeps the code-derived text.
It never fails the build: a worksheet that Gemini cannot fill stays as it was.

GEMINI_MODEL picks the model; otherwise tools/gemini.py picks one (see there).
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gemini import API, call, pick_model  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
MAX_WORKSHEETS = int(os.environ.get("FLOORPLAN_AI_MAX_WORKSHEETS", "40"))
GUIDE_LIMIT = 12000


def fill(worksheet: str, skeleton: dict, guide: str, model: str, key: str) -> dict:
    prompt = (
        "You write the names and one-line descriptions on a codebase map.\n"
        "Follow the writing guide and the worksheet instructions exactly.\n"
        "Return only JSON with the same structure and the same keys as the skeleton.\n"
        "Fill every empty description, improve every name, and remove every \"review\" field.\n"
        "Do not add or remove keys. Never repeat a secret value.\n\n"
        f"## Writing guide\n{guide}\n\n## Worksheet\n{worksheet}\n\n"
        f"## Skeleton\n{json.dumps(skeleton, ensure_ascii=False, indent=1)}\n"
    )
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    }
    reply = call(f"{API}/models/{model}:generateContent", key, body)
    text = reply["candidates"][0]["content"]["parts"][0]["text"]
    return json.loads(text)


def merge(skeleton: dict, answer: dict) -> tuple[dict, int]:
    """Take only names and descriptions for keys the skeleton already has."""
    done = 0
    for section in ("files", "routes"):
        for path, entry in skeleton.get(section, {}).items():
            new = (answer.get(section) or {}).get(path)
            if not isinstance(new, dict):
                continue
            name = str(new.get("name", "")).strip()
            description = str(new.get("description", "")).strip()
            if not description:
                continue
            if name:
                entry["name"] = name[:80]
            entry["description"] = description[:300]
            entry.pop("review", None)
            done += 1
    return skeleton, done


DESCRIPTIONS = ROOT / "floorplan" / "descriptions"


def overlay(cache: Path) -> None:
    filled = 0
    for cached in sorted(cache.glob("*.json")) if cache.is_dir() else []:
        target = DESCRIPTIONS / cached.name
        if not target.is_file():
            continue
        old = json.loads(cached.read_text(encoding="utf-8"))
        current = json.loads(target.read_text(encoding="utf-8"))
        for section in ("files", "routes"):
            for path, entry in current.get(section, {}).items():
                prior = (old.get(section) or {}).get(path) or {}
                if not str(entry.get("description", "")).strip() and str(prior.get("description", "")).strip():
                    entry["name"] = prior.get("name") or entry.get("name", "")
                    entry["description"] = prior["description"]
                    filled += 1
        target.write_text(json.dumps(current, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[floorplan-ai] reused {filled} cached descriptions")


def save(cache: Path) -> None:
    cache.mkdir(parents=True, exist_ok=True)
    for source in DESCRIPTIONS.glob("*.json"):
        (cache / source.name).write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"[floorplan-ai] saved descriptions to {cache}")


def main() -> None:
    if len(sys.argv) == 3 and sys.argv[1] in ("--overlay", "--save"):
        (overlay if sys.argv[1] == "--overlay" else save)(Path(sys.argv[2]))
        return
    describe = Path(sys.argv[1])
    guide_path = describe.parent.parent / "references" / "writing-descriptions.md"
    guide = guide_path.read_text(encoding="utf-8")[:GUIDE_LIMIT] if guide_path.is_file() else ""

    def worksheets() -> dict:
        result = subprocess.run(
            ["node", str(describe), str(ROOT), "--json"], cwd=ROOT, capture_output=True, text=True, check=True
        )
        return json.loads(result.stdout)

    # describe.mjs adds a slot for every new file. Fill slots from the cache
    # first, then ask again: only what is still missing goes to Gemini.
    index = worksheets()
    cache = os.environ.get("FLOORPLAN_AI_CACHE", "").strip()
    if cache and not index.get("nothingToDo"):
        overlay(Path(cache))
        index = worksheets()

    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("[floorplan-ai] no GEMINI_API_KEY: the rest stays code-derived")
        return
    if index.get("nothingToDo"):
        print("[floorplan-ai] every file and route already has a description")
        return

    try:
        model = pick_model(key)
    except RuntimeError as error:
        print(f"::warning::[floorplan-ai] cannot reach Gemini, descriptions stay code-derived: {error}")
        return
    print(f"[floorplan-ai] model {model}")

    total = 0
    for sheet in index["worksheets"][:MAX_WORKSHEETS]:
        target = ROOT / sheet["descriptions"]
        try:
            skeleton = json.loads(target.read_text(encoding="utf-8"))
            answer = fill((ROOT / sheet["worksheet"]).read_text(encoding="utf-8"), skeleton, guide, model, key)
            merged, done = merge(skeleton, answer)
            target.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            total += done
            print(f"[floorplan-ai] {sheet['key']}: {done} entries")
        except (RuntimeError, KeyError, IndexError, ValueError) as error:
            print(f"::warning::[floorplan-ai] {sheet['key']} skipped: {error}")
    print(f"[floorplan-ai] described {total} entries")


if __name__ == "__main__":
    main()
