import { APP_VERSION, STORE_LINKS } from '#lib/config.ts';

// Shared content for llms.txt and llms-full.txt. Both machine-readable files
// are generated from these constants so the summary and the key facts cannot
// drift between the short and full exports.

export const LLMS_SUMMARY =
  'Classroom Quick Downloader (CQD) is a free, source-available browser extension for Chrome, Firefox, and Edge that adds one-click bulk download buttons inside Google Classroom, so students and teachers can download every attachment of an assignment or class without opening files one at a time. It is not affiliated with Google or Google Classroom.';

export const LLMS_KEY_FACTS = [
  'Price: free, no account required.',
  'Browsers: Chrome, Firefox, Edge, and all Chromium browsers (Brave, Opera, Vivaldi, Arc).',
  'Core problem solved: Google Classroom has no native "download all attachments" action.',
  'Also handles Google Drive\'s "Can\'t scan this file for viruses" interstitial during bulk downloads.',
  'Developer: Adham Haitham — independent developer.',
  'License: source-available (PolyForm Noncommercial 1.0.0); free for personal and educational use.',
  `Latest version: ${APP_VERSION}.`,
  'Support: adhamhaithameid@gmail.com or GitHub issues.',
  `Source code: ${STORE_LINKS.github}`
] as const;
