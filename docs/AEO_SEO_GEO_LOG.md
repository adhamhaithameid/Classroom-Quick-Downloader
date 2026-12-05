# AEO / SEO / GEO Log

**Status: Current.** This is the master log and playbook for search visibility work on
the CQD website. Each round: read the toolbox, run the cycle, write a round entry,
extend the roadmap. Do not duplicate the companion docs; link them.

- Companion docs: [SEO_DEPLOY_CHECKLIST.md](SEO_DEPLOY_CHECKLIST.md) (post-deploy checks),
  [SEO_WEEKLY_MAINTENANCE.md](SEO_WEEKLY_MAINTENANCE.md) (weekly routine),
  [ai-visibility-log.md](ai-visibility-log.md) (prompt-test results log),
  [STORE_LISTINGS.md](STORE_LISTINGS.md) (store copy), [BOTS.md](BOTS.md).
- Site: `https://classroom-quick-downloader.adhamhaithameid.is-a.dev` (Cloudflare Pages,
  SvelteKit static, config inline in `website/vite.config.ts`; kit 3 rejects `svelte.config.js`).

## The toolbox

| Tool | Command / source | What it gives you |
|---|---|---|
| Build auditor | `cd website && pnpm build && node scripts/audit-build.mjs` | JSON-LD validity per page, dead internal links, machine-file sanity, sitemap/llms coverage. Exit 1 on any failure. |
| Scoped gate | `./scripts/check website` | Typecheck + tests for the website workspace. Run before every commit. |
| Lighthouse | chrome-devtools MCP `lighthouse_audit` (mobile) | SEO, Accessibility, Best Practices, and the **Agentic Browsing** category. Findings may be PROD-STALE: compare against `website/build/` before fixing. |
| Performance | chrome-devtools MCP `performance_start_trace` | LCP / CLS / render-blocking insight. Round 2 baseline: LCP 680 ms, CLS 0.02. |
| Live snapshot | `curl -s https://cqd-analytics.adhamhaithameid.workers.dev/api/public/website/snapshot -H "User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/137.0.0.0 Safari/537.36 CQD-CI/1.0"` | Downloads, country map (`map.countries`), changelog, testimonials. Datacenter UAs get 502; the browser UA is required. |
| Build-time dataset | `website/static/data/bootstrap-snapshot.json` | The public telemetry the site builds from (18,437 downloads, 95.3% success). `src/lib/content/stats.ts` imports it. |
| SERP sampling | WebSearch each money query | Who ranks, which competitors own which intent, where CQD surfaces. |
| Production verifier | `node tools/verify-production.mjs` | Live checks for every machine surface. CI runs it post-deploy and on the scheduled endpoint monitor; never on PR CI. |
| Rich Results Test | https://search.google.com/test/rich-results (owner, after deploy) | Google's view of the structured data. |

## The cycle (one round)

1. **Pull data.** Live snapshot (countries, downloads) plus the build dataset. Completion: you can name the top non-English markets and the current totals.
2. **Sample SERPs.** Run every money query (table below) through search. Record who ranks, what intent they serve, and any gap. Completion: each money query has a ranked competitor list.
3. **Audit live.** Lighthouse mobile + performance trace on the homepage and one money page. Compare every finding against the current build; stale production lies. Completion: a fix list split into "already fixed in source" and "real".
4. **Audit build.** `audit-build.mjs` after a fresh build. Completion: 0 invalid JSON-LD, 0 dead links.
5. **Implement.** Money pages first, then cluster/schema/machine files. One factual rule: verify competitor claims against their live site before writing them down, and date the check.
6. **Verify.** Gate + build + auditor, all green.
7. **Ship.** Pathspec-limited commit (the checkout is shared; parallel sessions leave unrelated edits), push, PR, watch checks, admin merge.
8. **Deploy.** The release train (`production.yml`) is dispatch-only; main merges do not deploy. Until it runs, prod serves the old build and the endpoint monitor fails the new checks.
9. **Measure.** Post-deploy: `verify-production`, Rich Results Test, then the weekly routine and prompt tests (results go to `ai-visibility-log.md`).

## Keyword map

The bare word "Google Classroom" belongs to Google; it is not a target. Own the
compound, intent-carrying queries:

| Query family | Owning page | Notes |
|---|---|---|
| download all attachments google classroom | `/download-all-attachments-google-classroom` | Flagship; hreflang cluster head (en). Surfaced via the AMO listing in live sampling. |
| bulk download google classroom assignments | `/bulk-download-google-classroom-assignments` | |
| google classroom download all files zip | `/google-classroom-download-as-zip` | ZIP-intent query; a paid Edge extension competes here. CQD already surfaced #2 in sampling. |
| descargar todos los adjuntos google classroom | `/descargar-adjuntos-google-classroom` | ES + LatAM bloc. |
| scaricare tutti gli allegati google classroom | `/scaricare-allegati-google-classroom` | IT bloc. |
| install classroom quick downloader {browser} | `/install/{chrome,firefox,edge}` | |
| classroom quick downloader vs {competitor} | `/compare/...` | Competitors: One Click Downloader, ClassMate, ClassFetch. |
| google drive can't scan this file for viruses | `/google-drive-cant-scan-virus-warning-download` | High-intent troubleshooting query. |

Country evidence (downloads, live snapshot 2026-12-05; 256,931 total, 132 countries):
IN 54,194 (English search, no page needed), ES 16,284, IT 15,119, EG 12,861, PK 10,257,
HK 9,522, BE 8,613, BD 7,974, US 7,823, BR 7,190, PE 7,134, GB 6,439, CA 6,086, PH 4,915.
Language blocs, not city pages, are the "near" strategy for an online-only product.

## Gotchas that cost time

- Guard tests vs Svelte SSR: `render()` injects scoping classes on styled elements.
  Assert structure with attribute-tolerant regex, never exact tags.
- Uninterpolated template literals in asset paths 404 silently in production.
  The site-assets guard bans every `images/{placeholder}` pattern; keep it that way.
- A Lighthouse finding against prod may already be fixed in source. Prod deploys only
  via the train; check `website/build/` before writing a fix.
- `verify-production.mjs` additions must only assert post-deploy facts; it never runs on PR CI.
- Kit 3 has no `transformPageChunk` in the inline config. Per-page `<html lang>` is
  therefore not available; language signals ride on hreflang, og:locale, and schema `inLanguage`.
- The shared checkout carries parallel sessions' edits. Stage with explicit paths only.
- `gh pr merge --admin` needs `</dev/null` if it ever hangs; admin merge is the norm (ruleset blocks non-admin).
- Locales: write them, never machine-translate them. One genuinely helpful page per
  language beats ten thin ones (Google's scaled-content policy). Extend to the next
  language only when the download map earns it.

## Round log

### Round 1 (2026-12-04 to 12-05, PR #954, merged)

Baseline audit found a mature base (SoftwareApplication with recomputed AggregateRating,
TechArticle, BreadcrumbList, VideoObject, 64-question FAQPage, explicit AI-crawler robots,
llms.txt, curated-lastmod sitemap). Added: `/llms-full.txt` (full-site markdown export),
`/pricing.md` ($0 agent-readable pricing), 5 newer AI crawler agents in robots.txt,
HowTo JSON-LD on 5 step pages, FAQPage `dateModified` everywhere, real comparison tables
on the 3 compare pages, FAQ data single-sourced into `faqContent.ts`, sitemap lastmod
refresh, verify-production coverage for every surface. Independent review: 2 P3 findings,
both fixed (overbroad llms-full claim; unpinned pricing date).

### Round 2 (2026-12-05, PR #955)

Reverse-engineered the live SERPs per the treg_ai post (find the pages that drive a
competitor's traffic; Base44 grew 21x with 2 landing pages doing 44% of the work).
Found and fixed: the ClassMate comparison was factually wrong (rewritten against
classmateextension.dev facts, dated December 2026); the ZIP-intent query had no page
(new `/google-classroom-download-as-zip` with an honest methods table). Added the
es/it money pages with the reciprocal hreflang cluster, first-party stats blocks
(build-time, dated), changelog RSS, `security.txt`, Organization founder/contactPoint.
Lighthouse explained: perf already top-tier (LCP 680 ms); 2 of 3 failed audits were
prod-stale, and the third surfaced 2 real icon 404s (`{browser}`, `{detectedBrowser}`
literals), fixed with a generalized guard. Final audit: 36 pages, 170 JSON-LD blocks,
0 invalid, 0 dead links, titles 42 to 50 chars.

## Roadmap (next increments, in order)

1. Owner: dispatch the release train. It carries PRs #954 + #955. Until then prod is
   stale and the endpoint monitor fails the new checks.
2. Post-deploy: `node tools/verify-production.mjs` (all new checks green), Rich Results
   Test on the homepage, one guide, one compare page, one locale page.
3. Owner: verify in Bing Webmaster Tools and set `PUBLIC_BING_SITE_VERIFICATION` in
   Cloudflare Pages. Bing feeds ChatGPT and Copilot; live HTML has no Bing meta.
4. Prompt portfolio (OpenAEO method): 20 to 25 buyer prompts, 3 to 5 runs each, monthly.
   Split by persona and stage: "best", "vs", "alternatives", price, safety. Log every
   result in `ai-visibility-log.md`.
5. Store-listing localization for ES and IT (owner, store consoles). The web pages
   convert better when the listing speaks the searcher's language.
6. Pick the next language from the download map, not from assumptions. Arabic (EG) and
   Portuguese (BR) are the current candidates; write only genuinely helpful pages.
7. Add key-takeaways boxes (GEO item O02) and anchor IDs on guide-page FAQ headings.
8. Review Search Console monthly: Generative AI performance report, coverage, and the
   queries each money page actually wins. Feed winners back into this map.
9. Mine support email and GitHub issues for real buyer phrasing; new queries become new
   sections or pages only when they have real demand.
