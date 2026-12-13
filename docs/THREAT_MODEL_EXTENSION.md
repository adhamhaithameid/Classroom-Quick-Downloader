# Threat Model: Browser Extension

Scope: the browser extension in `extension/` (Chrome and Edge MV3, Firefox).
The website, Worker, and CI threat model is in
[Classroom-Quick-Downloader-threat-model.md](../Classroom-Quick-Downloader-threat-model.md).
The licensing threat model is in
[security/THREAT_MODEL_LICENSES.md](security/THREAT_MODEL_LICENSES.md).
To report a problem, see [SECURITY.md](../SECURITY.md).

Last review: 2026-12-13, extension version 1.9.3.

## 1. What the extension does

1. Content scripts run on `https://classroom.google.com/*`. They read the
   Classroom page and add download buttons next to attachments.
2. The user clicks a button. The content script sends a message to the
   background service worker.
3. The service worker checks the URL and the file name. Then it calls
   `chrome.downloads.download` and saves the file to the Downloads folder.
4. An optional engine (v3) reads course data from the Google Classroom API.
   It gets a short-lived OAuth token from `chrome.identity`.
5. The extension sends anonymous usage counts to the CQD Cloudflare Worker.
   It also gets a small remote config and checks Pro licenses there.

## 2. Assets

| Asset | Where it lives | Why it matters |
| --- | --- | --- |
| The user's Google session | The browser | Downloads use the user's own Google sign-in. Misuse can expose their files. |
| OAuth access token (read-only Classroom scopes) | Memory only, from `chrome.identity` | It gives read access to the user's coursework. The extension does not save it. |
| Downloaded files and the Downloads folder | The user's disk | A bad file or a bad file name can harm the user's computer. |
| Settings, download history, and stats | `chrome.storage.local` | History holds file names and URLs. It stays on the device. |
| Pro license key and install ID | `chrome.storage.local` | A stolen key lets another person use Pro. |
| Release builds and store accounts | GitHub Actions and browser stores | A bad release reaches every user through auto-update. |

## 3. Trust boundaries

| Boundary | What crosses it | Trust level |
| --- | --- | --- |
| Classroom page → content scripts | Page HTML, links, file names | **Untrusted.** Any teacher or student can put text and links on a page. |
| Content scripts → service worker | `chrome.runtime` messages | Trusted only if `sender.id` is this extension. |
| Other extensions and web pages → service worker | Messages | **Blocked.** There is no `externally_connectable` and no `onMessageExternal`. |
| Service worker → Google (Drive, Classroom API) | Download requests, API calls | HTTPS only, to Google hosts only. |
| Service worker → CQD Worker | Usage counts, config, license checks | HTTPS to one pinned host. Replies are treated as untrusted. |
| Developer → store | Release packages | CI builds and signs the packages. |

## 4. Entry points

- Classroom page content that the content scripts read.
- `chrome.runtime.onMessage` listeners in the service worker, popup, and
  content scripts.
- Replies from the CQD Worker (`/config`, `/track`, license endpoints).
- Replies from Google Drive and the Classroom API.
- Values that the extension reads back from `chrome.storage.local`.
- The popup, options page, and the `Alt+Shift+D` keyboard shortcut.
- Extension updates from the browser stores.

## 5. Threats and mitigations

| # | Threat | Mitigation |
| --- | --- | --- |
| T1 | A hostile link on a Classroom page makes the extension download from an attacker's site. | Every URL passes `validateDownloadUrl` before download: HTTPS only, a Google host allowlist, URL shape checks, and no `..` or double-encoded paths. |
| T2 | A hostile file name writes a file outside the Downloads folder or overwrites a file. | `sanitizeDownloadName` removes path characters, control characters, and leading dots before the name reaches the browser. The browser also rejects unsafe names. |
| T3 | The page injects script into the extension (XSS). | Content scripts run in an isolated world. The UI builds elements with `textContent`. The few `innerHTML` uses take only fixed strings from the code. The extension pages use a strict CSP: `script-src 'self'; object-src 'none'`. |
| T4 | A web page or another extension sends forged messages. | No external message surface exists. Every listener checks `sender.id === chrome.runtime.id`. |
| T5 | A server returns an HTML page instead of the file the user asked for. | The service worker detects HTML where a file was expected. It cancels and erases that download. |
| T6 | A compromised CQD Worker sends a bad config or bad replies. | The extension checks the type of every field and clamps every config value to a fixed range. The Worker cannot send code. |
| T7 | The extension leaks the user's data to CQD or to others. | Usage events hold only fixed, allowlisted fields such as status and file type. No file names, URLs, or account data leave the device. See [PRIVACY.md](../PRIVACY.md). |
| T8 | The OAuth token is stolen or has too much power. | The extension asks for three read-only Classroom scopes. It gets the token from `chrome.identity` when it needs it and does not save it. |
| T9 | Remote code runs in the extension. | No `eval`, no `new Function`, and no remote scripts. The CSP allows only scripts packed with the extension. |
| T10 | The extension asks for more permissions than it needs. | The manifest lists four host permissions only. A guard test fails the build if a new host or `<all_urls>` appears. |
| T11 | A malicious dependency or a CI compromise ships a bad release. | Socket dependency checks and CodeQL run in CI. Actions are pinned to commit SHAs. GitGuardian scans for secrets. |
| T12 | A user shares or misuses a Pro license key. | The Worker checks each key and limits how many installs can use it. See the licensing threat model. |

## 6. Assumptions

- The browser and the operating system are not compromised. Malware that can
  write `chrome.storage` or read memory is out of scope.
- Google services (Classroom, Drive, `chrome.identity`) work as documented.
- The browser stores and the developer's store accounts are secure.
- The public OAuth `client_id` in the manifest is not a secret. Installed
  extensions do not use a client secret.

## 7. Remaining risks

- **Supply chain.** A compromise of a store account, a CI secret, or a
  dependency can still ship a bad update to all users. Strong account
  security and branch protection are the main defenses.
- **Page changes.** Google can change the Classroom page at any time. The
  extension must keep treating all page content as untrusted, also in new code.
- **Data on the device.** Download history and the license key stay in
  `chrome.storage.local` without extra encryption. Anyone with access to the
  user's browser profile can read them.

## 8. Keep this document current

Review this document when one of these changes:

- The manifest permissions, host permissions, OAuth scopes, or CSP.
- A new message type, content script, or network endpoint.
- What the extension stores or sends to the Worker.

Earlier security work: [extension audit, 2026-09-24](SECURITY_AUDIT_EXTENSION_2026-09-24.md).
