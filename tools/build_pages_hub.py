#!/usr/bin/env python3
"""Assemble the GitHub Pages site: a link hub with four cards.

    /            pages/index.html, with each card's last update time filled in
    /floorplan/  the exported floorplan map (tools/build_floorplan.sh)
    /graph/      the knowledge graph that tools/rebuild_graph.py builds
    /links/      every link of the project, built by Repodeck from pages/repodeck

The background reuses the website's floating icons: the icon catalog and the
placements in website/src/lib/svgCatalog/.

Used by .github/workflows/github-pages.yml and runnable locally:
    python3 tools/build_pages_hub.py --graph-site graphify-out/site \
        --floorplan-page <export.html> --links-site <repodeck out> --out _site

Times come from, in order:
    floorplan  the export's own "generatedAt" stamp
    graph      GRAPH_UPDATED, else now (the graph is rebuilt on every deploy)
    website    WEBSITE_UPDATED (the last good website deploy), else the last
               commit that touched website/
"""

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "pages"
CATALOG = ROOT / "website" / "src" / "lib" / "svgCatalog"
SAFE_SVG = re.compile(r'^(?:<(?:path|rect|circle|line|polyline|polygon|ellipse|g)\b[^<>]*/?>|</g>|\s)*$')
DEFAULT_WEBSITE_URL = "https://classroom-quick-downloader.adhamhaithameid.is-a.dev/"


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.strip().replace("Z", "+00:00"))


def text(dt: datetime) -> str:
    """Readable UTC text for readers without script."""
    return dt.astimezone(timezone.utc).strftime("%d %b %Y, %H:%M UTC")


def floorplan_time(page: Path) -> datetime:
    match = re.search(r'"generatedAt":"([^"]+)"', page.read_text(encoding="utf-8", errors="replace"))
    if not match:
        sys.exit(f"error: no generatedAt stamp in {page}")
    return parse_iso(match.group(1))


def last_commit_time(path: str) -> datetime:
    out = subprocess.run(
        ["git", "log", "-1", "--format=%cI", "--", path],
        cwd=ROOT, capture_output=True, text=True, check=False,
    ).stdout.strip()
    return parse_iso(out) if out else datetime.now(timezone.utc)


def icon_catalog() -> dict:
    """Map icon id to inner SVG markup, from the website's catalog files."""
    icons = {}
    entry = re.compile(r"S\('([^']+)','[^']*','([^']*)'\)")
    for source in sorted(CATALOG.glob("float*.ts")) + [CATALOG / "doodles.ts"]:
        for icon_id, svg in entry.findall(source.read_text(encoding="utf-8")):
            icons[icon_id] = svg
    builtin = re.compile(r"'(builtin:[a-z0-9-]+)':\s*\{\s*viewBox:\s*'[^']*',\s*svg:\s*'([^']*)'", re.S)
    icons.update(builtin.findall((CATALOG / "placements.ts").read_text(encoding="utf-8")))
    return icons


def background() -> str:
    """The website's visible icon placements, as positioned inline SVGs."""
    icons = icon_catalog()
    doc = json.loads((CATALOG / "defaultPlacements.v2.json").read_text(encoding="utf-8"))
    parts = []
    for spot in doc["placements"]:
        svg = icons.get(spot["sampleId"])
        if spot.get("hidden") or not svg:
            continue
        if not SAFE_SVG.match(svg):
            sys.exit(f"error: icon {spot['sampleId']} has markup outside the allowed shapes")
        size = max(24, min(140, float(spot["size"])))
        style = (
            f"left:{float(spot['x']):.1f}%;top:{float(spot['y']):.1f}%;"
            f"width:{size:.0f}px;height:{size:.0f}px;"
            f"--o:{float(spot['opacity']):.2f};--r:{float(spot.get('rotate') or 0):.0f}deg;"
            f"--d:{float(spot.get('animDuration') or 8):.0f}s"
        )
        parts.append(f'<svg viewBox="0 0 64 64" style="{style}">{svg}</svg>')
    if not parts:
        sys.exit("error: no background icons found in the website catalog")
    return "".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--graph-site", required=True, type=Path, help="built knowledge-graph site folder")
    parser.add_argument("--floorplan-page", required=True, type=Path, help="exported floorplan HTML")
    parser.add_argument("--links-site", required=True, type=Path, help="built Repodeck folder")
    parser.add_argument("--out", required=True, type=Path, help="output folder for the Pages artifact")
    args = parser.parse_args()

    floorplan_page = args.floorplan_page
    if not (args.graph_site / "index.html").is_file():
        sys.exit(f"error: {args.graph_site}/index.html is missing")
    if not (args.links_site / "index.html").is_file():
        sys.exit(f"error: {args.links_site}/index.html is missing")
    if not floorplan_page.is_file():
        sys.exit(f"error: {floorplan_page} is missing")

    website_url = os.environ.get("WEBSITE_URL") or DEFAULT_WEBSITE_URL
    if not website_url.startswith("https://"):
        sys.exit("error: WEBSITE_URL must start with https://")

    graph_env = os.environ.get("GRAPH_UPDATED")
    website_env = os.environ.get("WEBSITE_UPDATED")
    times = {
        "FLOORPLAN": floorplan_time(floorplan_page),
        "GRAPH": parse_iso(graph_env) if graph_env else datetime.now(timezone.utc),
        "LINKS": last_commit_time("pages/repodeck"),
        "WEBSITE": parse_iso(website_env) if website_env else last_commit_time("website"),
    }

    page = (PAGES / "index.html").read_text(encoding="utf-8")
    page = page.replace("{{WEBSITE_URL}}", html.escape(website_url, quote=True))
    page = page.replace("{{BACKGROUND}}", background())
    for key, when in times.items():
        page = page.replace(f"{{{{{key}_UPDATED}}}}", iso(when))
        page = page.replace(f"{{{{{key}_UPDATED_TEXT}}}}", text(when))
    left = re.findall(r"\{\{[A-Z_]+\}\}", page)
    if left:
        sys.exit(f"error: unfilled placeholders: {sorted(set(left))}")

    out = args.out
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / "index.html").write_text(page, encoding="utf-8")
    shutil.copytree(PAGES / "assets", out / "assets")
    (out / "floorplan").mkdir()
    shutil.copyfile(floorplan_page, out / "floorplan" / "index.html")
    shutil.copytree(args.graph_site, out / "graph")
    shutil.copytree(args.links_site, out / "links")

    for key, when in times.items():
        print(f"{key.lower():<10} {iso(when)}")
    print(f"website    {website_url}")
    print(f"wrote      {out}")


if __name__ == "__main__":
    main()
