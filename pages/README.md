# Project pages

GitHub Pages serves a link hub with three cards. `.github/workflows/github-pages.yml` builds it on every PR and publishes it on every push to `main`.

| Path | Source | Rebuilt |
|---|---|---|
| `/` | `pages/index.html`, filled in by `tools/build_pages_hub.py` | Every PR and every merge |
| `/floorplan/` | `pages/floorplan-src/`, built by `tools/build_floorplan.sh` | Every PR and every merge |
| `/graph/` | `tools/rebuild_graph.py` output | Every PR and every merge |
| Website card | `vars.PUBLIC_SITE_URL` | After each website deploy |

Each PR uploads the built site as the `pages-preview` artifact. Download it from the workflow run to check the change before you merge.

## Theme and background

The page opens in dark mode. The button at the top right switches to light mode, and the browser remembers the choice. The background reuses the website's floating icons from `website/src/lib/svgCatalog/`.

## Floorplan inputs

CI builds the map from two tracked inputs, with the public floorplan scripts pinned to one version:

- `pages/floorplan-src/architecture.json`: the parts of the app and the files in each part.
- `pages/floorplan-src/descriptions/`: the plain-language descriptions.

New files appear on the map at once, with descriptions taken from the code. To improve the descriptions:

1. Update the floorplan locally with the floorplan plugin.
2. Copy `floorplan/architecture.json` and `floorplan/descriptions/` into `pages/floorplan-src/`.
3. Commit them.

The published map leaves out local paths, assistant prompts and the health check.

`tools/build_floorplan.sh` resets `floorplan/`, so it runs only in CI. It stops on a machine that already has a map.
