export type FaqItem = {
  id: string;
  q: string;
  a: string;
};

export type FaqSection = {
  title: string;
  icon: string;
  summary: string;
  items: FaqItem[];
};

// Single source of truth for FAQ content. The /faq page and llms-full.txt
// both render from this module so the human page and the machine-readable
// export cannot drift apart.
export const faqSections: FaqSection[] = [
    {
      title: 'Basics',
      icon: 'package',
      summary: 'What the extension does and who it is for.',
      items: [
        {
          id: 'basics-what',
          q: 'What is Classroom Quick Downloader?',
          a: 'Classroom Quick Downloader is a browser extension that adds one-click file downloads and batch download controls inside Google Classroom pages.'
        },
        {
          id: 'basics-who',
          q: 'Who should use it?',
          a: 'Students, teachers, and anyone who regularly downloads assignment files from Google Classroom can use it to reduce repetitive clicks and save time.'
        },
        {
          id: 'basics-free',
          q: 'Is it free?',
          a: 'Yes. The extension is completely free to use and has no premium tier.'
        },
        {
          id: 'basics-account',
          q: 'Do I need to create an account?',
          a: 'No account is required. Install it, open Classroom, and the download controls appear where supported.'
        },
        {
          id: 'basics-classwork',
          q: 'Does it work on the Classwork tab?',
          a: 'Yes. CQD supports both the Stream tab and the Classwork tab. It detects downloadable attachments across all supported Classroom views.'
        },
        {
          id: 'basics-mobile',
          q: 'Does it work on mobile?',
          a: 'Not directly. Browser extensions are a desktop feature. On mobile, you would need to use a mobile browser that supports extensions (like Firefox for Android), but this is not officially tested.'
        },
        {
          id: 'basics-how-many-files',
          q: 'Is there a limit to how many files I can download at once?',
          a: 'CQD itself doesn\'t impose a limit. However, your browser may throttle concurrent downloads — typically 6–10 at a time. CQD queues the rest and downloads them as slots free up.'
        },
        {
          id: 'basics-file-format',
          q: 'Does it change the file names or formats?',
          a: 'Your files keep their names and formats. There are two exceptions: Google Docs, Sheets and Slides are saved as Office files, and characters that your system does not allow in a file name are replaced.'
        }
      ]
    },
    {
      title: 'Installation & Browser Support',
      icon: 'globe',
      summary: 'Where it runs and how to install it.',
      items: [
        {
          id: 'install-browsers',
          q: 'Which browsers are supported?',
          a: 'Chrome, Firefox, Edge, and most Chromium-based browsers like Brave, Arc, Opera, and Vivaldi are supported.'
        },
        {
          id: 'install-safari',
          q: 'Does it support Safari?',
          a: 'Not currently. The extension depends on browser extension APIs that are not fully available in Safari for this workflow.'
        },
        {
          id: 'install-workspace',
          q: 'Does it work with Google Workspace school accounts?',
          a: 'Yes. It works with both personal Google accounts and Google Workspace accounts used by schools and institutions.'
        },
        {
          id: 'install-links',
          q: 'Where can I install it?',
          a: 'Use the official store links in the website header or from the project page on GitHub. It is available on the Chrome Web Store, Firefox Add-ons, and Edge Add-ons.'
        },
        {
          id: 'install-uninstall',
          q: 'How do I uninstall it?',
          a: 'Right-click the extension icon in your browser toolbar and choose "Remove". You can also go to your browser\'s extensions page and remove it from there.'
        },
        {
          id: 'install-size',
          q: 'How large is the extension?',
          a: 'The download is about 1 MB. Most of that is the text of the buttons in many languages. It does not load any third-party scripts.'
        },
        {
          id: 'install-brave',
          q: 'Does it work on Brave with Shields enabled?',
          a: 'Yes. CQD works normally with Brave Shields enabled since it operates entirely within Google Classroom\'s existing page context and doesn\'t inject cross-site resources.'
        },
        {
          id: 'install-chromebook',
          q: 'Can I use it on a Chromebook?',
          a: 'Absolutely. Chromebooks support Chrome extensions natively. Install CQD from the Chrome Web Store and it will work the same as on any desktop Chrome browser.'
        }
      ]
    },
    {
      title: 'Privacy & Data',
      icon: 'lock',
      summary: 'What is collected and why.',
      items: [
        {
          id: 'privacy-collect',
          q: 'Does CQD collect personal data?',
          a: 'CQD is designed to avoid collecting personal content. Operational analytics are limited to service-level metrics needed to monitor reliability and usage trends.'
        },
        {
          id: 'privacy-files',
          q: 'Are my downloaded files uploaded anywhere?',
          a: 'No. Files are downloaded directly to your own device using the browser\'s built-in download mechanism. Nothing is routed through external servers.'
        },
        {
          id: 'privacy-ips',
          q: 'Do you store raw IP addresses?',
          a: 'Public-facing analytics are country-level aggregates. The system is designed to avoid exposing raw IP information in public endpoints.'
        },
        {
          id: 'privacy-cookies',
          q: 'Does CQD use tracking cookies?',
          a: 'No. CQD does not set any cookies, tracking pixels, or analytics beacons. There are no third-party analytics libraries included.'
        },
        {
          id: 'privacy-gdpr',
          q: 'Is CQD compliant with GDPR?',
          a: 'CQD minimizes data collection by design. It does not collect or store personally identifiable information, which aligns with GDPR data minimization principles.'
        },
        {
          id: 'privacy-full',
          q: 'Where can I read the full privacy policy?',
          a: 'Use the Privacy page on this website for the user summary, then open the full policy document from that page for complete details.'
        },
        {
          id: 'privacy-network',
          q: 'Does CQD make network requests?',
          a: 'CQD sends anonymous usage counts and error reports to our own service, and it checks for release notes there. No file content, file names or classroom details are sent. You can turn the reports off in the popup, under Settings, Privacy.'
        }
      ]
    },
    {
      title: 'Download Behavior',
      icon: 'download',
      summary: 'How downloads work in real Classroom pages.',
      items: [
        {
          id: 'downloads-batch',
          q: 'How does "Download All" work?',
          a: 'Each post with two or more files has a "Download post" button. One click downloads all files of that post, one after the other. If a file fails, the button lets you try only that file again.'
        },
        {
          id: 'downloads-single',
          q: 'Can I still download files one by one?',
          a: 'Yes. Individual file download controls remain available in addition to batch actions. CQD adds buttons, it does not remove existing ones.'
        },
        {
          id: 'downloads-blocked',
          q: 'Why does Google Drive still show a warning sometimes?',
          a: 'Some files can still trigger Google or browser safety checks (e.g. virus scanning for large files). CQD reduces steps but cannot bypass provider-level security prompts.'
        },
        {
          id: 'downloads-speed',
          q: 'Does this make file transfer speed faster?',
          a: 'It improves workflow speed by reducing clicks and page transitions. Actual network transfer speed still depends on Google\'s servers and your internet connection.'
        },
        {
          id: 'downloads-types',
          q: 'What file types are supported?',
          a: 'All file types that Google Classroom supports can be downloaded. This includes PDFs, documents, spreadsheets, presentations, images, videos, and any other attachment format.'
        },
        {
          id: 'downloads-gdrive',
          q: 'Does it bypass Google Drive download limits?',
          a: 'No. CQD works within Google\'s normal download flow. If a file has exceeded its Drive download quota, CQD cannot override that restriction.'
        },
        {
          id: 'downloads-where',
          q: 'Where do downloaded files go?',
          a: 'Files go to your browser\'s default download location. You can change this in your browser\'s settings under the Downloads section.'
        },
        {
          id: 'downloads-zip',
          q: 'Does CQD zip the files into one download?',
          a: 'No. Each file is downloaded individually as a separate file. This preserves original file names and formats, and avoids the overhead of zipping and unzipping.'
        }
      ]
    },
    {
      title: 'For Students',
      icon: 'graduation',
      summary: 'Real classroom scenarios and student-specific questions.',
      items: [
        {
          id: 'student-multi-class',
          q: 'Can I download files from multiple classes at once?',
          a: 'CQD works on one Classroom page at a time, and it downloads one post in one click. A button for a whole class is not available yet.'
        },
        {
          id: 'student-exam-period',
          q: 'Is it safe to use during exam periods?',
          a: 'Yes. CQD only downloads files you already have access to. It doesn\'t bypass any access restrictions, viewing locks, or exam-specific protections set by your instructor.'
        },
        {
          id: 'student-shared-account',
          q: 'Does it work on shared school computers?',
          a: 'Yes, as long as the browser has the extension installed. Since CQD stores no personal data, using it on shared computers doesn\'t create privacy concerns.'
        },
        {
          id: 'student-offline',
          q: 'Can I use CQD offline?',
          a: 'CQD needs Google Classroom to be loaded (which requires internet). However, once files are downloaded, they are available offline on your device.'
        },
        {
          id: 'student-old-posts',
          q: 'Does it work on archived or old class posts?',
          a: 'Yes. CQD detects downloadable attachments on any accessible Classroom page, including archived classes and older posts, as long as the files are still available.'
        },
        {
          id: 'student-google-docs',
          q: 'Can it download Google Docs, Sheets, and Slides?',
          a: 'Yes. A Google Doc is saved as .docx, a Sheet as .xlsx and a Slides file as .pptx.'
        },
        {
          id: 'student-teacher-notice',
          q: 'Will my teacher know I\'m using CQD?',
          a: 'No. CQD works entirely on the client side in your browser. It doesn\'t modify any server-side data or send notifications to your teacher. It simply adds download buttons to the page.'
        },
        {
          id: 'student-study-notes',
          q: 'Can I organize downloads by assignment or topic?',
          a: 'CQD downloads files with their original names. For organization, you can create folders on your device and move files after downloading. CQD doesn\'t rename or reorganize files.'
        }
      ]
    },
    {
      title: 'Troubleshooting',
      icon: 'tool',
      summary: 'Common issues and quick fixes.',
      items: [
        {
          id: 'trouble-button-missing',
          q: 'I do not see download buttons. What should I check?',
          a: 'Reload the Classroom page, and check that the extension is on in its popup. If the buttons are still missing, open Options, then Diagnostics, and copy the report into a bug report. It holds no personal data.'
        },
        {
          id: 'trouble-permissions',
          q: 'What permissions are required?',
          a: 'The extension needs permission to run on Classroom pages and to trigger browser downloads. It does not request unrelated site permissions or access to other tabs.'
        },
        {
          id: 'trouble-conflicts',
          q: 'Can other extensions interfere with CQD?',
          a: 'Yes. Content blockers, ad blockers, or script-modifying extensions can conflict. Try temporarily disabling other extensions to isolate the issue.'
        },
        {
          id: 'trouble-update',
          q: 'How do I get the latest fixes?',
          a: 'Browser stores usually update extensions automatically. You can also force-check updates from your browser\'s extension management page (chrome://extensions or about:addons).'
        },
        {
          id: 'trouble-popup',
          q: 'The popup shows but nothing happens when I click download.',
          a: 'This can happen if the page structure changed or if your session expired. Try signing out and back into Google Classroom, then refresh the page.'
        },
        {
          id: 'trouble-csp',
          q: 'I see CSP errors in the console. Is this a problem?',
          a: 'Content Security Policy errors can appear in some institutional environments. CQD is designed to work within CSP constraints, but some strict school policies may need adjustment by IT administrators.'
        },
        {
          id: 'trouble-slow-download',
          q: 'Downloads are starting but seem slow.',
          a: 'Download speed depends on your internet connection and Google\'s servers, not CQD. If many files are queued, your browser may serialize some downloads. Try downloading fewer files at a time on slower connections.'
        },
        {
          id: 'trouble-blocked-school',
          q: 'My school\'s network blocks the extension. What can I do?',
          a: 'Some school networks or managed Chromebooks restrict extension installation. Contact your IT administrator and reference the extension store listing and GitHub repository for review.'
        }
      ]
    },
    {
      title: 'Updates & Versioning',
      icon: 'refresh',
      summary: 'How updates work and what each version means.',
      items: [
        {
          id: 'updates-auto',
          q: 'Does CQD update automatically?',
          a: 'Yes. Browser extension stores handle automatic updates. When a new version is published, your browser will download and apply it within a few hours to a couple of days.'
        },
        {
          id: 'updates-force',
          q: 'How can I force an update?',
          a: 'Go to your browser\'s extensions page (chrome://extensions), enable "Developer mode", and click "Update". This will check for and install the latest version immediately.'
        },
        {
          id: 'updates-version-check',
          q: 'How do I check which version I have?',
          a: 'Open your browser\'s extensions page and find Classroom Quick Downloader in the list. The version number is displayed there. You can also see the latest version on the Changelog page.'
        },
        {
          id: 'updates-rollback',
          q: 'Can I go back to a previous version?',
          a: 'Browser stores don\'t support rollback natively. If you need an older version, you can download the source code from GitHub, check out a specific tag, and load it as an unpacked extension in developer mode.'
        },
        {
          id: 'updates-changelog',
          q: 'Where can I see what changed in each version?',
          a: 'The Changelog page on this website shows user-facing release notes. The GitHub repository has the full technical commit history for every change.'
        },
        {
          id: 'updates-beta',
          q: 'Is there a beta or preview channel?',
          a: 'Not currently. All releases go through the standard store review process. You can follow the GitHub repository for early visibility into upcoming changes.'
        }
      ]
    },
    {
      title: 'For Developers',
      icon: 'laptop',
      summary: 'Architecture, contributing, and technical details.',
      items: [
        {
          id: 'dev-code',
          q: 'Where is the source code?',
          a: 'The full repository is public on GitHub, including extension, backend, and website code. Anyone can review, fork, or contribute.'
        },
        {
          id: 'dev-architecture',
          q: 'What is the extension built with?',
          a: 'CQD uses the WebExtensions API (Manifest V3 for Chrome/Edge, V2 for Firefox). The content script runs on Google Classroom pages, and a background service worker handles download orchestration.'
        },
        {
          id: 'dev-mv3',
          q: 'Is CQD Manifest V3 compatible?',
          a: 'Yes. The Chrome and Edge versions use Manifest V3 with a service worker. The Firefox version uses V2 due to Firefox\'s MV3 adoption timeline. Both share the same core logic.'
        },
        {
          id: 'dev-content-script',
          q: 'How does the content script work?',
          a: 'The content script runs on Google Classroom pages, scans the DOM for downloadable attachments, and injects download buttons. It communicates with the background script via message passing for actual download triggering.'
        },
        {
          id: 'dev-backend',
          q: 'What powers the backend?',
          a: 'CQD uses a Cloudflare Worker + Durable Object as the ingestion gateway, with a private managed data service for durable telemetry and public snapshots. The website is a SvelteKit static site deployed on Cloudflare Pages.'
        },
        {
          id: 'dev-report-bug',
          q: 'How do I report a bug or request a feature?',
          a: 'Use the in-product feedback links or open an issue on GitHub with clear reproduction steps, browser name/version, and what you expected to happen.'
        },
        {
          id: 'dev-security-report',
          q: 'How can I report a security issue responsibly?',
          a: 'Follow the repository\'s security policy (SECURITY.md) and report privately through the documented security contact path instead of posting sensitive details publicly.'
        },
        {
          id: 'dev-contribute',
          q: 'Can I contribute to the project?',
          a: 'Absolutely. Pull requests, bug reports, feature suggestions, and even documentation improvements are welcome. Check the CONTRIBUTING guidelines in the repository.'
        },
        {
          id: 'dev-license',
          q: 'What license does CQD use?',
          a: 'Check the LICENSE file in the GitHub repository for the exact terms and conditions currently used by this release.'
        },
        {
          id: 'dev-build',
          q: 'How do I build the extension from source?',
          a: 'Clone the repository, install dependencies with npm/pnpm, and run the build script. Detailed build instructions are in the README. You can then load the built extension as an unpacked extension in developer mode.'
        },
        {
          id: 'dev-testing',
          q: 'How is the extension tested?',
          a: 'CQD uses Vitest for unit and integration tests, with CI pipelines running on every pull request. The website and backend have their own comprehensive test suites as well.'
        }
      ]
    }
  
];
