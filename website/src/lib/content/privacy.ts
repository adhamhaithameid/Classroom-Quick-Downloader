export type ManualPrivacySection = {
  id: string;
  title: string;
  summary: string;
  bullets: string[];
};

export type ManualPrivacyContent = {
  headline: string;
  description: string;
  lastUpdatedAtUtc: number;
  fullPrivacyUrl: string;
  sections: ManualPrivacySection[];
};

// Edit this file directly to update website privacy copy.
export const privacyContent: ManualPrivacyContent = {
  headline: 'Privacy at a glance',
  description:
    'Classroom Quick Downloader uses aggregated operational analytics to keep downloads reliable across browsers. We do not collect private classroom file contents.',
  lastUpdatedAtUtc: Date.UTC(2027, 0, 1, 0, 0, 0),
  fullPrivacyUrl:
    'https://github.com/adhamhaithameid/Classroom-Quick-Downloader/blob/main/PRIVACY.md',
  sections: [
    {
      id: 'what-we-collect',
      title: 'What we collect',
      summary:
        'After you say yes, the extension sends counts once a day. They hold no ID and no names of files, classes or people.',
      bullets: [
        'Only after you say yes: one message a day, on your first use, with no ID. Each line below is a field of it.',
        'v, vLast: the extension version now, and on your last day of use.',
        'ago: days since your last day of use (1 to 14). The counts are from that day.',
        'b, form, lang: browser, computer or phone, and the language of your browser.',
        'Country: taken from the request by Cloudflare. We do not store your address.',
        'first, newWeek, newMonth: first day of use of a new install, of this week, of this month.',
        'age, often, back: time since install and days of use, in groups, and a return in the second week.',
        'updated: the version changed.',
        'opened, saw: a Classroom page was open, and a button was on it.',
        'firstFile: when your first file was saved, as a group, sent once.',
        'noButton, noAccess: a page had files but no button, or site access is off.',
        'ok, fail, cancel, retried: numbers of files, never their names.',
        'why: up to 5 failure reasons from a fixed list.',
        'kind, wait: files by kind (PDF, slides and so on) and by how long they took.',
        'scan, less, scanTime, scanSize: how scans of a class ended, how long they took and how many files they found, in groups.',
        'used: which features you used.',
        'off: which switches are not at their normal value.',
        'page: whether you saw a teacher page or only other class pages.',
        'past, saved, level: sent once after your yes: your saved files as a group, files by kind as groups, age group and level.',
        'no: if you press "No thanks" or turn the switch off, we get {"no":1} once and nothing else. Not on Firefox. No answer sends nothing.',
        'Error reports when something in the extension fails: the place in our own code, the kind of error, the version, the browser and the operating system. No error text, page address, file name or class name. We keep them for 90 days.',
        'Aggregate page and interaction counts on the CQD website, with no personal identifiers.'
      ]
    },
    {
      id: 'what-we-do-not-collect',
      title: 'What we do not collect',
      summary:
        'We avoid collecting sensitive personal content and keep public data privacy-safe.',
      bullets: [
        'No classroom document content, file names, or assignment text is collected.',
        'No account passwords, emails, or Google credentials are accessed.',
        'No raw IP lists are published in public website data.',
        'No browsing history, search queries, or tab contents are tracked.',
        'No personally identifiable information (PII) is ever stored.',
        'Nothing is written to the browser console of the page you are on.'
      ]
    },
    {
      id: 'why-this-data-helps',
      title: 'Why this helps users',
      summary:
        'This limited data helps us prioritize fixes, improve stability, and keep downloads fast for students.',
      bullets: [
        'Improves reliability during high-volume download sessions.',
        'Helps focus engineering work on real-world issues.',
        'Supports safer, more stable releases across all browsers.'
      ]
    },
    {
      id: 'how-data-is-processed',
      title: 'How data is processed',
      summary:
        'All analytics are processed at the network edge using Cloudflare Workers. No raw data is stored — only pre-aggregated totals.',
      bullets: [
        'Data is aggregated in real-time at the edge, never stored as raw events.',
        'No central database of individual user interactions exists.',
        'Country-level resolution is derived from the request, then immediately aggregated — the raw signal is discarded.',
        'All processing happens within Cloudflare\'s global network infrastructure.'
      ]
    },
    {
      id: 'data-retention',
      title: 'Data retention',
      summary:
        'Aggregated counters are retained indefinitely to show lifetime stats. No personal data is retained because none is collected.',
      bullets: [
        'Aggregate download counts and country totals are kept for lifetime statistics.',
        'Error reports are deleted after 90 days.',
        'The daily message is not kept: it only adds to totals of the day. From version 2.0 the extension sends no ID. Older versions still send their events and a random install ID.',
        'Rate-limiting data (e.g. IP-based cooldowns) is ephemeral and expires automatically.',
        'You can request deletion of any data via the contact email — though there is no personal data to delete.'
      ]
    },
    {
      id: 'your-rights',
      title: 'Your rights',
      summary:
        'CQD respects your privacy rights. Because we don\'t collect personal data, most data rights are satisfied by default.',
      bullets: [
        'GDPR: Data minimization is met by design — no personal data is collected.',
        'CCPA: No personal information is sold or shared with third parties.',
        'Right to deletion: No user-specific data exists to delete.',
        'Right to access: The public overview page shows all aggregate data we hold.',
        'Right to opt-out: Turn off "Share anonymous usage stats" in the popup, under Settings, Privacy. On Firefox 140 and newer, nothing is sent unless you allow it. Uninstalling also stops all data collection.'
      ]
    },
    {
      id: 'childrens-privacy',
      title: 'Children\'s privacy',
      summary:
        'CQD is safe for users of all ages. No age verification is required because no personal data is collected.',
      bullets: [
        'The extension does not collect age, name, email, or any identifying information.',
        'No COPPA-regulated data is collected from any user, regardless of age.',
        'Google Classroom already handles age-appropriate access — CQD inherits those protections.',
        'Parents and educators can review the full source code on GitHub.'
      ]
    },
    {
      id: 'browser-permissions',
      title: 'Browser permissions explained',
      summary:
        'CQD requests only the minimum permissions needed to function. Here\'s what each one does and why.',
      bullets: [
        '"downloads" — Required to save files to your device through your browser\'s normal download flow.',
        '"storage" — Keeps your in-extension preferences and download state on your own device.',
        '"alarms" — Schedules background work: cleanup of old download records, the check for a new version, and the anonymous usage and error reports.',
        '"Host access to classroom.google.com" — Lets CQD detect attachments and add download buttons inside Classroom.',
        '"Host access to drive.google.com and drive.usercontent.google.com" — Used only when a bulk download has to fetch a file through Drive (including the "can\'t scan for viruses" interstitial), never to browse your Drive.',
        '"Host access to docs.google.com" — Saves Google Docs, Sheets and Slides as Office files.',
        '"Host access to our own service (cqd-analytics.adhamhaithameid.workers.dev)" — Receives the anonymous usage and error reports, and sends the release notes.',
        '"cookies" — Optional and never requested at install. It is reserved for downloads in Firefox containers.',
        'CQD does not ask for the "identity" permission, so it cannot get a Google token.',
        'No "tabs", "history", "bookmarks", or "activeTab" permissions are requested.',
        'All permissions are listed in the extension manifest, which is publicly auditable on GitHub.'
      ]
    },
    {
      id: 'contact-and-changes',
      title: 'Contact & policy changes',
      summary:
        'If you have questions about privacy, reach out anytime. We\'ll notify users of any material changes to this policy.',
      bullets: [
        'Contact: adhamhaithameid@gmail.com for any privacy questions.',
        'The full privacy policy is maintained at PRIVACY.md in the GitHub repository.',
        'Material changes will be communicated through extension update notes and this website.',
        'This summary page is updated whenever the underlying policy changes.'
      ]
    }
  ]
};
