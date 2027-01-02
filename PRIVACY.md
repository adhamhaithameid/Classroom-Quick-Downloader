# 🔒 Privacy Policy

> Update (2026-02-28): Latest full-repository scan baseline is documented in /docs/MAJOR_SCAN_2026-02-28.md; deployment/rollout actions are tracked in /docs/DEPLOYMENT_RUNBOOK.md.

**Classroom Quick Downloader** — Privacy Policy

> *Last Updated: January 2027*

---

## 🎯 Our Privacy Commitment

Your privacy is our **top priority**. We built Classroom Quick Downloader to help students save time—not to collect personal data.

Here's the honest truth:

- ✅ The extension runs **entirely on your machine**
- ✅ We only collect **anonymous usage metrics** (like "100 downloads today")
- ❌ We **never** see your files, passwords, or personal information
- ❌ We **cannot** identify you as an individual

---

## 📊 Data We Collect

**Only after you say yes.** No answer means no. On Firefox the browser asks you, and nothing is sent unless you allow it.

From version 2.0 the extension sends **one message a day**, on the first day you use it. It has **no ID**: no install ID, no random number, no session, no exact time. Each message holds at most these fields. Our worker adds them to daily totals and does not keep the message.

### Who and how often

| Field | What it says |
|---|---|
| `v` | The extension version |
| `vLast` | The version on your last day of use |
| `ago` | Days since your last day of use (1 to 14). The counts below are from that day |
| `b` | Browser: Chrome, Edge, Firefox, Opera, Safari or other |
| `form` | Computer or phone |
| `lang` | The language of your browser, first part only |
| `first` | First day of use of a new install |
| `newWeek` | First day of use this week |
| `newMonth` | First day of use this month |
| `age` | Time since install, in 4 groups. The install day stays on your device |
| `often` | Days of use in the last 7, in 3 groups |
| `back` | You used it again 8 to 14 days after install (sent once) |
| `updated` | The version changed |

Cloudflare gives our worker your **country** from the address of the request. We store only the country. We do not store the address.

### First steps and trouble

| Field | What it says |
|---|---|
| `opened` | A Classroom page was open |
| `saw` | A download button was on the page |
| `firstFile` | Your first saved file ever: on day 0, in week 1, or later (sent once) |
| `noButton` | A page had files but no button |
| `noAccess` | Access to a Google site is off |

### Files and scans: counts and groups, never names

| Field | What it says |
|---|---|
| `ok` | Saved files (at most 500) |
| `fail` | Failed files |
| `cancel` | Downloads you stopped |
| `retried` | Downloads that needed a second try |
| `why` | Up to 5 reasons for failures, only from a fixed list in our code |
| `kind` | Files in 8 groups: PDF, slides, document, sheet, picture, sound or video, zip, other |
| `wait` | Files that took under 5 seconds, 5 to 30 seconds, or more |
| `scan` | Scans of a class: complete, not complete, stopped by you, failed |
| `less` | A scan found fewer files than the page shows |
| `scanTime` | Scans in 4 time groups |
| `scanSize` | Scans in 4 size groups |

### Features and settings

| Field | What it says |
|---|---|
| `used` | Which features you used: `one`, `post`, `topic`, `class`, `choose`, `todo`, `grades`, `dark`, `popup`, `history`, `zoom` |
| `off` | Which switches are not at their normal value: `all`, `flags`, `due`, `status`, `celebrate`, `icon`, and whether a `folder` or `template` is set (never its text) |
| `page` | `t` if you saw a teacher page that day, `s` if only other class pages |

### The past of this browser: sent once

| Field | What it says |
|---|---|
| `past` | Sent with one message after your yes, then never again |
| `saved` | Your saved files in total, as a group: 0, 1 to 9, 10 to 99, 100 to 499, 500 or more. `past` also holds the same groups for each kind of file and the age group |
| `level` | Your level in the popup |

### If you say no

| Field | What it says |
|---|---|
| `no` | When you press "No thanks", or turn the switch off later, the extension sends `{"no":1}` **once** and nothing else: no version, no browser, no language. We add 1 to a counter of the day and keep no country. Not on Firefox. If you give no answer, nothing is sent |

After a "no", no usage data is sent, and the counts that waited on your device are deleted.

### Other requests

- **Release notes:** the extension asks our worker for the notes of a new version.
- **License:** only if you typed a license key. It sends the key and a license ID made for this. No other user has an ID.
- **When you remove the extension:** the browser opens our uninstall page with the source, browser and version. After a yes, it also has two download counts as groups (0, 1 to 9, 10 to 99, 100 or more), never the exact totals.

### Error reports (since extension 1.9.24)

When something in the extension fails, it sends a short report to our Cloudflare Worker. A report holds:

- the place in our own code and the line in our own files, for example `engine.start`, `background.js:1:2345`
- the kind of error, for example `TypeError`, and how many times it happened
- the extension version, the browser name and the operating system

A report does **not** hold the text of the error, a page address, a file name, a class name, an install ID or an IP address. An error text can contain any of these, so the extension never sends it. An install sends a problem at most once a day. The worker adds equal reports together and deletes them after 90 days.

The last 20 problems also stay on your device, for the Diagnostics page. Error reports follow the same switch as usage stats: turn off **Share anonymous usage stats** to stop them. The extension writes nothing to the browser console.

---

## 🏛️ Data Storage & Security

- All data goes over **HTTPS** to our own **Cloudflare Worker** and its databases.
- The worker adds each daily message to totals of the day. It does not keep the message or your address.
- Daily totals are kept to see trends. After three days, a country or language with fewer than 5 moves into "other".
- Error reports are deleted after 90 days.
- A daily backup of the totals goes to a restricted Google Sheet and to the project repository.
- **Older versions** (before 2.0) send one event for each file, and since 1.9.23 a random install ID with the total number of files. The worker still accepts them. An update to 2.0 deletes the ID and the waiting events from your device. The counters that the worker already has are kept.

---

## 🤝 Third-Party Services

We use the following infrastructure providers to operate the analytics pipeline:

| Provider | Role | Data Exposure |
|---|---|---|
| **Cloudflare** | Edge processing, geo-IP lookup | Cloudflare processes requests to derive country codes but does not retain user data per our Worker configuration. |
| **Google Sheets API** | Daily backup | The backup holds aggregated counters. No individual user data is involved. |

We do **not** use any third-party analytics services (Google Analytics, Mixpanel, etc.). All telemetry is processed by our own infrastructure.

---

## 🧒 Children's Privacy

Classroom Quick Downloader is designed for use in educational settings, which may include users under 13 years of age. We are committed to complying with the **Children's Online Privacy Protection Act (COPPA)** and similar regulations.

Because we:
- Do **not** collect names, emails, or any PII
- Do **not** create user accounts or profiles
- Collect only **anonymous, aggregate data**

We believe our data practices are inherently safe for all ages.

---

## 🔄 Changes to This Policy

If we make material changes to this privacy policy, we will:

1. Update the "Last Updated" date at the top of this document.
2. Include a notice in the extension's update notes (where applicable).

We encourage you to review this policy periodically.

---

## 📬 Contact Us

If you have any questions or concerns about your privacy, please reach out:

- **Email:** `adhamhaithameid@gmail.com`
- **GitHub Issues:** [Open an Issue](https://github.com/adhamhaithameid/Classroom-Quick-Downloader/issues)

We take every privacy concern seriously and will respond promptly.

---

## 📜 Summary

| Question | Answer |
|---|---|
| **Do you collect personal data?** | No. We collect only anonymous usage metrics. |
| **Can you see my files?** | No. We get only counts by kind of file, never names or contents. |
| **Do you know who I am?** | No. There is no login, and from version 2.0 no ID. |
| **Where is my data stored?** | On servers operated by Cloudflare. |
| **Can I opt out?** | Yes. Say "No thanks", or turn off **Share anonymous usage stats** in the popup settings. On Firefox 140 and newer, the browser also asks you at install, and nothing is sent unless you allow it. |

---

<p align="center">
  <strong>Classroom Quick Downloader</strong><br/>
  Built with ❤️ for students, by students.
</p>
