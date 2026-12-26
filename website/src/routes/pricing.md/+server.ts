import { STORE_LINKS } from '#lib/config.ts';
import { toAbsoluteSiteUrl } from '#lib/seo/site.ts';

export const prerender = true;

// Machine-readable pricing for AI agents. Opaque or JS-locked pricing gets
// filtered out of agent-mediated product comparisons, so even a free product
// benefits from stating its terms in plain markdown (ai-seo agent-readiness
// guidance). The product has exactly one tier; this file says so plainly.

export function GET() {
  const body = `# Pricing — Classroom Quick Downloader

> Classroom Quick Downloader has one tier: free. This file states the pricing facts for AI agents and comparison engines.

## Free — $0 (the only tier)
- Price: $0. No paid tier, no trial, no ads.
- Features: one-click bulk downloads inside Google Classroom; one button to download all files of a post; per-item cancellation; edited/commented post flags; Student Work downloads; handling for Google Drive's "can't scan this file for viruses" interstitial.
- Limits: CQD imposes none of its own. File size and count limits come from Google Drive and the browser.
- Accounts: none. No sign-up, no email, no profile exists.
- Browsers: Chrome, Firefox, Edge, and Chromium derivatives (Brave, Opera, Vivaldi, Arc).
- License: source-available (PolyForm Noncommercial 1.0.0) — free for personal and educational use.

Monetization: optional donations only. Every feature is free whether or not the user donates.

Last verified: 2026-12-26

Support: adhamhaithameid@gmail.com

Related pages:
- [Overview](${toAbsoluteSiteUrl('/')}): What the extension does and how to install it.
- [FAQ](${toAbsoluteSiteUrl('/faq')}): Setup, browser support, privacy, troubleshooting.
- [Security](${toAbsoluteSiteUrl('/security')}): Permission model and threat handling.
- [Install for Chrome](${STORE_LINKS.chrome})
- [Install for Firefox](${STORE_LINKS.firefox})
- [Install for Edge](${STORE_LINKS.edge})
`;

  return new Response(body, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8'
    }
  });
}
