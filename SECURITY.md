# Security Policy

Classroom Quick Downloader (CQD) is a browser extension that students and
teachers use to download Google Classroom files. Users trust it with their
Classroom pages and their Google sign-in. This page tells you how to report a
security problem and what happens after you report it.

## Supported versions

Browsers update the extension automatically. Only the latest version in the
stores gets security fixes.

| Component | Supported |
| --- | --- |
| Browser extension, latest store version (1.9.x) | Yes |
| Browser extension, older versions | No. Update to the latest version. |
| Website (`website/`), current deployment | Yes |
| Cloudflare Worker (`cloudflare-worker/`), current deployment | Yes |
| Oracle backend (`oracle-backend/`) | No. It is no longer in the live data path. |

## Report a vulnerability

Do not open a public issue, pull request, or discussion for a security problem.
A public report can put users at risk before a fix is available.

Report it privately in one of these ways:

1. **GitHub private reporting (preferred).** Go to the
   [Security tab](https://github.com/adhamhaithameid/classroom-quick-downloader/security)
   of this repository and select **Report a vulnerability**.
2. **Email.** Send the report to **adhamhaithameid@gmail.com**.

Include as much of this information as you can:

- The component and version (for example, extension 1.9.3 on Chrome 130).
- What the problem is and what an attacker can do with it.
- The steps to reproduce it. A small test page or a short video helps.
- Any logs, screenshots, or proof-of-concept code.

## What happens after you report

| Step | Target time |
| --- | --- |
| We confirm that we received your report | 48 hours |
| We tell you if we can reproduce the problem and how serious it is | 7 days |
| We release a fix for a confirmed high or critical problem | 30 days |

These times are targets. CQD has one maintainer, so some fixes can take
longer. If a fix takes longer, we tell you why and give you a new date.

After the fix is available in the stores, we publish a security advisory. We
give you credit in the advisory unless you ask us not to.

## Scope

In scope:

- The browser extension in `extension/` (Chrome, Edge, and Firefox builds).
- The Cloudflare Worker in `cloudflare-worker/`, which receives the
  extension's usage counts and license checks.
- The website in `website/`.
- The build and release pipeline in `.github/workflows/`.

Out of scope:

- Problems in Google Classroom, Google Drive, or other Google services. Report
  those to [Google](https://bughunters.google.com/).
- Attacks that need malware or physical access on the user's computer.
- Social engineering of the maintainer or users.
- Missing best-practice settings that have no real security impact.
- Denial-of-service tests against the live Worker or website.

## Rules for security research

We will not take legal action against you if you:

- Make a good-faith effort to avoid harm to users, their data, and the service.
- Test only with your own accounts and your own Classroom data.
- Do not access, change, or keep data that belongs to other people.
- Give us reasonable time to fix the problem before you make it public.

## More information

- [Extension threat model](docs/THREAT_MODEL_EXTENSION.md): how the extension
  protects users and where the risks are.
- [Website and Worker threat model](Classroom-Quick-Downloader-threat-model.md).
- [Licensing threat model](docs/security/THREAT_MODEL_LICENSES.md).
- [Privacy policy](PRIVACY.md): what data CQD collects and what it does not.
