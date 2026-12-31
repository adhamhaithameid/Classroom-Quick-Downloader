# Project pages

GitHub Pages serves a link hub with four cards. `.github/workflows/github-pages.yml` builds it on every PR and publishes it on every push to `main`.

| Path | Source | Rebuilt |
|---|---|---|
| `/` | `pages/index.html`, filled in by `tools/build_pages_hub.py` | Every PR and every merge |
| `/floorplan/` | `pages/floorplan-src/`, built by `tools/build_floorplan.sh` | Every PR and every merge |
| `/graph/` | `tools/rebuild_graph.py` output | Every PR and every merge |
| `/links/` | `pages/repodeck/repodeck.config.json`, built by [Repodeck](https://github.com/adhamhaithameid/repodeck) | Every PR and every merge |
| Website card | `vars.PUBLIC_SITE_URL` | After each website deploy |

Each PR uploads the built site as the `pages-preview` artifact. Download it from the workflow run to check the change before you merge.

## Theme and background

The page opens in dark mode. The button at the top right switches to light mode, and the browser remembers the choice. The background reuses the website's floating icons from `website/src/lib/svgCatalog/`.

## The links page

To change it, run `npx github:adhamhaithameid/repodeck --root pages/repodeck` and use the manager. The workflow pins Repodeck to one commit.

## The AI step

Gemini is the agent for both maps, on every PR and every push to `main`. It uses the `GEMINI_API_KEY` secret.

- **Knowledge graph:** Gemini adds links between docs and code. `tools/rebuild_graph.py` passes graphify a model that the key can use.
- **Floorplan:** `tools/floorplan_ai_describe.py` sends each description worksheet to Gemini, so new and changed files get a name and a one-line description. A CI cache keeps these descriptions, so each file is described once.

`tools/gemini.py` asks Gemini which models the key can use and takes the newest stable "flash" model, so a retired model cannot break the build. Set the repository variable `GEMINI_MODEL` to choose one yourself.

Without the key, or when Gemini fails, both maps still build, with code-derived text. The log then shows Gemini's reason.

## Floorplan inputs

CI builds the map from two tracked inputs, with the public floorplan scripts pinned to one version:

- `pages/floorplan-src/architecture.json`: the parts of the app and the files in each part.
- `pages/floorplan-src/descriptions/`: the plain-language descriptions.

New files appear on the map at once, and the AI step describes them. The AI writes only empty descriptions and ones whose code changed. To write your own:

1. Update the floorplan locally with the floorplan plugin.
2. Copy `floorplan/architecture.json` and `floorplan/descriptions/` into `pages/floorplan-src/`.
3. Commit them.

The published map leaves out local paths, assistant prompts and the health check.

`tools/build_floorplan.sh` resets `floorplan/`, so it runs only in CI. It stops on a machine that already has a map.
