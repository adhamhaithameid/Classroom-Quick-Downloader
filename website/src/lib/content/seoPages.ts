import { STORE_LINKS } from '#lib/config.ts';

export type SeoCta = {
  label: string;
  href: string;
  external?: boolean;
};

export type SeoSectionLink = {
  label: string;
  href: string;
  external?: boolean;
};

export type SeoSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: SeoTable;
  links?: SeoSectionLink[];
};

export type SeoFaq = {
  question: string;
  answer: string;
};

// Comparison tables render as real <table> markup — the most extractable
// format for answer engines evaluating "X vs Y" queries (GEO guidance: data
// in tables, not prose).
export type SeoTable = {
  caption?: string;
  columns: string[];
  rows: string[][];
};

// HowTo schema payload for pages with a true step sequence. Google retired
// HowTo rich results, but answer engines still parse the type.
export type SeoHowTo = {
  name: string;
  steps: string[];
};

export type SeoPageConfig = {
  path: string;
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  intro: string;
  keywords: string;
  sections: SeoSection[];
  howto?: SeoHowTo;
  faqs?: SeoFaq[];
  primaryCta?: SeoCta;
  secondaryCta?: SeoCta;
  /** Content language — drives og:locale, html lang, and hreflang self-reference. */
  language?: 'en' | 'es' | 'it';
  /** Render the first-party telemetry block (downloads, success rate, sync date). */
  showProductStats?: boolean;
};

const defaultPrimaryCta: SeoCta = {
  label: 'Install for Chrome',
  href: STORE_LINKS.chrome,
  external: true
};

const defaultSecondaryCta: SeoCta = {
  label: 'View FAQ',
  href: '/faq'
};

/* Locale pages get their default CTA labels in their own language. */
const localizedCtaLabels = {
  es: { primary: 'Instalar para Chrome', secondary: 'Ver preguntas frecuentes' },
  it: { primary: 'Installa per Chrome', secondary: 'Vedi le domande frequenti' }
} as const;

function withDefaults(config: SeoPageConfig): SeoPageConfig {
  const labels = config.language && config.language !== 'en' ? localizedCtaLabels[config.language] : null;
  return {
    ...config,
    primaryCta: config.primaryCta ?? (labels ? { ...defaultPrimaryCta, label: labels.primary } : defaultPrimaryCta),
    secondaryCta: config.secondaryCta ?? (labels ? { ...defaultSecondaryCta, label: labels.secondary } : defaultSecondaryCta)
  };
}

export const seoPages = {
  downloadAllAttachments: withDefaults({
    path: '/download-all-attachments-google-classroom',
    title: 'Download All Google Classroom Attachments (1 Click)',
    description:
      'Download every attachment from a Google Classroom assignment in one click. Free extension for Chrome, Firefox, and Edge — no account, no file upload.',
    eyebrow: 'Use Case',
    h1: 'How to download all attachments from Google Classroom',
    intro:
      'To download all attachments from Google Classroom in one pass, install a bulk-download extension such as Classroom Quick Downloader (CQD), open the class or the assignment, and click "Download post" — every file of that post saves to your device in one queued run. Manually, you would open each file\'s preview and save it one at a time.',
    keywords:
      'download all google classroom attachments, bulk download google classroom files, classroom quick downloader',
    showProductStats: true,
    howto: {
      name: 'How to download all attachments from Google Classroom',
      steps: [
        'Install Classroom Quick Downloader from the Chrome Web Store, Firefox Add-ons, or Edge Add-ons — no account required.',
        'Open classroom.google.com and go to the class with the files you need.',
        'Open the Classwork tab; CQD detects downloadable attachments on every post automatically.',
        'Click "Download post" on the assignment whose attachments you want.',
        'Let the browser queue and save every file to your Downloads folder under original names.'
      ]
    },
    sections: [
      {
        heading: 'Why this workflow matters',
        paragraphs: [
          'Google Classroom was not built for high-volume attachment downloading. When a teacher posts an assignment with a worksheet, a slide deck, a PDF, and three reference links, Classroom treats each attachment as its own mini-task: click the file, wait for the preview to load, find the download control, save it, go back, and find your place again for the next one.',
          'That loop costs roughly ten to twenty seconds per file depending on preview load times. Across thirty attachments in one assignment, you have spent five to ten minutes doing nothing but clicking and waiting. Multiply that across six classes and a full exam-prep week, and collecting your own materials becomes one of the most time-expensive parts of studying.',
          'Classroom Quick Downloader (CQD) removes that loop entirely. The extension adds download controls directly inside the Google Classroom interface, so the files come to you instead of you going to each file.'
        ]
      },
      {
        heading: 'Step-by-step: download every attachment in one click',
        paragraphs: ['Once the extension is installed, the whole workflow happens on pages you already use:'],
        bullets: [
          'Install CQD from the Chrome Web Store, from [our Firefox install guide](/install/firefox), or from [our Edge install guide](/install/edge) — no account or sign-up is required.',
          'Open Google Classroom normally and navigate to any class.',
          'On the Classwork tab (or Stream), CQD automatically detects the downloadable attachments on each post — nothing to configure or toggle.',
          'Click the Download All control on the assignment you need.',
          'Your browser queues and saves every detected file natively, exactly as if you had downloaded each one by hand.',
          'Keep working while downloads finish in the background; progress is visible and in-flight downloads can be cancelled individually.'
        ],
        links: [
          { label: 'Firefox install guide', href: '/install/firefox' },
          { label: 'Edge install guide', href: '/install/edge' }
        ]
      },
      {
        heading: 'What happens under the hood',
        paragraphs: [
          'CQD reads the Classroom page structure to find attachment cards, then triggers the same browser download flow you would get from manual clicks. Files travel directly from Google\'s servers to your device — the extension never uploads your files anywhere and never routes them through a third-party server.',
          'Because downloads are queued through the browser itself, saved files land in your normal Downloads folder with their original names. There is no proprietary archive format and no re-download tax if you close the tab mid-run.'
        ]
      },
      {
        heading: 'Edge cases worth knowing',
        bullets: [
          'Links vs files: web links posted in Classroom are not downloadable files, so CQD targets actual file attachments (PDFs, Docs exports, images, videos, spreadsheets) and skips plain URLs.',
          'Drive-only large files: very large files may show Google\'s "can\'t scan for viruses" interstitial when opened manually; see our dedicated guide for handling that warning.',
          'Refresh after install: if buttons do not appear right after installing, reload the Classroom tab once so the extension can attach to the page.',
          'Student Work: recent versions also support downloading attachments from student submissions in class tools where your teacher has enabled access.'
        ],
        links: [
          { label: 'Fix the Drive virus-scan warning', href: '/google-drive-cant-scan-virus-warning-download' },
          { label: 'Works with Google Workspace for Education', href: '/google-workspace-school-accounts-support' }
        ]
      },
      {
        heading: 'Who benefits most',
        paragraphs: [
          'Students preparing offline study packs before exams, teachers archiving their own course materials at the end of a term, and anyone on a slow or metered connection who wants to grab everything in one scheduled pass instead of drip-feeding clicks all day.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is downloading all attachments from Google Classroom allowed?',
        answer:
          'Yes for your own course materials. You are downloading files your teacher explicitly shared with you, through your own logged-in account, using your browser\'s normal download mechanism. CQD does not bypass any permission — if you cannot open a file manually, it will not be downloaded.'
      },
      {
        question: 'Does CQD work without a Google account sign-up?',
        answer:
          'There is nothing to register. Install the extension from your browser\'s official store, open Classroom, and the download controls appear. No CQD account, email, or profile exists at all — check the security overview for what little data the extension does collect.'
      },
      {
        question: 'Will my teacher know I bulk-downloaded the files?',
        answer:
          'CQD uses the same download endpoints as manual clicking, from your own account. It does not post, comment, or modify anything in the classroom. There is no CQD-side activity feed for teachers because there is no CQD-side activity beyond aggregate reliability metrics.'
      },
      {
        question: 'Where do the downloaded files go?',
        answer:
          'Into your browser\'s standard Downloads folder, under their original filenames, ready to organize into per-class folders. Nothing is zipped or renamed by the extension.'
      },
      {
        question: 'Does it work on Chromebook?',
        answer:
          'If your Chromebook runs the Chrome browser and allows extension installs (most personal and many school devices do), CQD works the same as on desktop. School-managed devices may require IT approval — see our Workspace for Education guide.'
      }
    ]
  }),

  bulkDownloadAssignments: withDefaults({
    path: '/bulk-download-google-classroom-assignments',
    title: 'Bulk Download Google Classroom Assignments — Free',
    description:
      'Bulk download every Google Classroom assignment file at once with one-click queueing and browser-native downloads. Free extension, no sign-up needed.',
    eyebrow: 'Use Case',
    h1: 'Bulk download Google Classroom assignments',
    intro:
      'When one class has dozens of files, manual downloads waste time. CQD provides a practical bulk-download workflow built for students.',
    keywords: 'bulk download google classroom assignments, classroom assignment downloader, download class materials fast',
    showProductStats: true,
    sections: [
      {
        heading: 'The bulk problem, quantified',
        paragraphs: [
          'A single term of a typical course load produces a surprising amount of file traffic: syllabi, weekly worksheets, lecture slides, reading PDFs, lab handouts, rubrics, and reference material. It is common for one class to accumulate fifty or more downloadable files by midterm.',
          'At manual-click pace, pulling all of that down means well over an hour of pure clicking, waiting on previews, and re-navigating. Worse, it is error-prone: lose concentration halfway through assignment 14 of 30 and you will not notice the missing file until you are offline with no access to it.'
        ]
      },
      {
        heading: 'How CQD handles bulk downloads',
        paragraphs: ['CQD makes bulk downloads predictable by handling discovery and queueing inside the Classroom page you are already using:'],
        bullets: [
          'No account creation — install from your browser\'s store and you are done.',
          'No external file proxy — files stream straight from Google to your device.',
          'Browser-native download flow — your browser\'s own download manager handles queueing, retries, and pauses.',
          'Per-post controls — grab all files of one assignment, or go from post to post without leaving Classroom.'
        ]
      },
      {
        heading: 'A weekly routine that works',
        paragraphs: [
          'Students who get the most out of bulk downloading tend to settle into the same rhythm: once a week, open each class, run Download All on anything new, then sort the fresh files into per-class folders while context is still fresh. The whole pass takes minutes instead of evenings.',
          'Because CQD preserves original filenames, sorting afterward stays simple — no renaming archaeology to figure out which worksheet belongs to which week.'
        ]
      },
      {
        heading: 'A folder system that survives the semester',
        paragraphs: [
          'Bulk downloading only pays off if files stay findable afterward. A structure that scales well with Classroom\'s own hierarchy:',
        ],
        bullets: [
          'One top folder per school term, so old material never pollutes the current year.',
          'Inside it, one folder per class, named exactly as Classroom names it.',
          'Within each class, subfolders per unit or week — CQD\'s original filenames sort chronologically inside them without renaming.',
          'A single "_to-review" folder for anything you downloaded but have not opened, so nothing silently disappears.'
        ]
      },
      {
        heading: 'Term-end archiving',
        paragraphs: [
          'Classroom access often ends when the term does — and with it, every attachment you never saved. The last week of term is the best moment for a bulk pass: go through each class once, copy the folders to an external drive or secondary cloud location, and future-you inherits a complete offline record of every handout and slide deck.',
          'Students who lost access to a class know exactly how much those files were worth. The archive takes minutes while it is still possible.'
        ]
      },
      {
        heading: 'Reliability under load',
        paragraphs: [
          'Bulk runs are exactly where naive downloader scripts fall over — duplicated buttons, missed cards, downloads stuck in pending. CQD has been hardened specifically for large pages: detection is scoped per attachment card, duplicate triggers are filtered, and stuck download states clear instead of blocking the rest of the queue.',
          'If something does go wrong mid-run, in-flight downloads can be cancelled individually from the extension\'s progress UI without losing the files already saved.'
        ]
      },
      {
        heading: 'When not to bulk download',
        paragraphs: [
          'Honest limits matter: if you only need one small file right now, clicking it directly is fine — CQD adds nothing there. The tool earns its keep when files stack up: multi-part assignments, end-of-unit review packs, archiving a class before access expires at the end of the term.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Can I bulk download entire classes at once?',
        answer:
          'Not with one button yet. CQD downloads all files of one post in one click, and every post with files has its own button. For a whole class, go through its posts one by one. Very long class pages may need scrolling first, so that every post is on the page.'
      },
      {
        question: 'Do bulk downloads slow down my browser?',
        answer:
          'Downloads are queued natively, so your browser paces them the same way it would any batch of files. On limited connections you can cancel individual items; completed files are never re-fetched.'
      },
      {
        question: 'Is there a limit on file size or count?',
        answer:
          'CQD imposes none of its own — limits come from Google Drive itself. Extremely large Drive files can hit Google\'s scan interstitial; that behavior and its fix are covered in our virus-warning guide.'
      },
      {
        question: 'Does bulk downloading work with school accounts?',
        answer:
          'Yes, wherever the school allows extension installation. Workspace for Education accounts use the same Classroom interface; the practical gate is usually device policy, not account type. See the Workspace compatibility guide for IT-approval tips.'
      },
      {
        question: 'What if a download fails halfway through?',
        answer:
          'Already-saved files stay saved. Cancel the stuck item, refresh the page, and re-run Download All — CQD will detect the remaining attachments and you can skip files you already have in your Downloads folder.'
      }
    ]
  }),

  driveVirusWarning: withDefaults({
    path: '/google-drive-cant-scan-virus-warning-download',
    title: "Fix Google Drive Can't Scan This File For Viruses",
    description:
      "Why Google Drive says it can't scan a file for viruses, whether the file is safe, and how to download large Google Classroom files past the warning fast.",
    eyebrow: 'Troubleshooting',
    h1: "Fix: Google Drive Can't Scan This File For Viruses",
    intro:
      "That warning appears when a file is too large for Drive's automated scan preview. It does not always mean the file is malicious.",
    keywords:
      "google drive can't scan this file for viruses, google classroom download warning, large file download",
    howto: {
      name: "How to download a file Google Drive can't scan for viruses",
      steps: [
        'Confirm the source is trusted — for Classroom work, the file should come from a teacher post.',
        'On the warning page, click "Download anyway" to save the file through the normal flow.',
        'For many large files, install CQD and run Download All on the Classroom post so the browser queues each fetch.',
        'After download, run a local antivirus scan if you want a deeper check — your machine\'s scanner is not size-limited the way Drive\'s preview scan is.'
      ]
    },
    sections: [
      {
        heading: 'What the warning actually means',
        paragraphs: [
          'When you try to download or preview certain files from Google Drive — including files shared through Google Classroom — Google sometimes shows an interstitial reading "Google Drive can\'t scan this file for viruses."',
          'The trigger is size and type, not detection. Drive\'s inline antivirus scan has file-size limits; once a file exceeds what the scanner can process, Google cannot certify it, so it shows the warning and asks you to confirm before downloading. A two-hour lecture recording, a high-resolution lab image set, or a 200 MB dataset will all trip it while being perfectly ordinary course materials.',
          'In other words: the warning means "too big to auto-scan," not "we found malware." Genuine malware findings produce a different block entirely.'
        ]
      },
      {
        heading: 'Is the file safe to open?',
        paragraphs: [
          'That depends on the source, not the warning. If your teacher posted the file directly to Classroom, you have a trusted chain: teacher → Classroom → your account. The same caution you would apply to any email attachment applies here — unexpected executables (.exe, .bat) from anyone are worth questioning, regardless of size.',
          'The practical habit: verify the sender context first, then let your local antivirus do the deep check after download if you want belt-and-suspenders certainty. Your machine\'s scanner is not size-limited the way Drive\'s preview scan is.'
        ]
      },
      {
        heading: 'How to download past the warning',
        bullets: [
          'Manual route: click Download anyway on the interstitial — one extra confirmation per large file.',
          'Faster route: install CQD and trigger downloads straight from the Classroom post, skipping repeated preview-and-confirm loops.',
          'For many large files: run Download All once and let the browser queue handle each file\'s fetch without you babysitting every interstitial.'
        ],
        paragraphs: [
          'CQD keeps download actions inside the assignment flow, which matters most when a class posts several heavyweight files at once — recorded lectures and design assets being the classic cases.'
        ]
      },
      {
        heading: 'Why Google shows it at all',
        paragraphs: [
          'The scan exists so that casual Drive preview users get a baseline safety check before running unknown files. Because scanning everything is impossible at Drive\'s scale, Google draws a size line and warns past it. The result is a warning that fires mostly on legitimate large media — an acceptable trade-off for Google, but noisy for students.'
        ]
      },
      {
        heading: 'Safety reminders that still apply',
        paragraphs: [
          'CQD accelerates the workflow; it does not replace judgment or your institution\'s security policy. Keep your browser and OS updated, let school-managed antivirus tools run their scheduled scans, and treat any file you were not expecting — from any source — as worth a second look.',
          'CQD itself reads no file contents: detection happens on the Classroom page structure, and bytes flow from Google\'s servers to your disk without passing through anything of ours.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Does "can\'t scan for viruses" mean the file has a virus?',
        answer:
          'No. It means the file exceeded the size limit of Google Drive\'s automatic scan, so Google is telling you it could not certify either way. Most flagged files are ordinary large media or data files shared by teachers.'
      },
      {
        question: 'How do I bypass the warning safely?',
        answer:
          'Confirm the file comes from someone you trust, then click "Download anyway" — or use CQD to pull it from the Classroom post directly. After download, your local antivirus can scan it without Drive\'s size restriction.'
      },
      {
        question: 'Why does the warning appear for my teacher\'s file but not others?',
        answer:
          'Almost always because that file is larger than the others. Scan limits apply per file, so a 25 MB worksheet sails through while a 300 MB lecture video triggers the interstitial.'
      },
      {
        question: 'Can CQD remove the virus warning itself?',
        answer:
          'No extension can remove Google\'s interstitial, and be suspicious of any claiming to. What CQD does is reduce how often you meet the warning manually by queueing downloads from the Classroom page in one action.'
      },
      {
        question: 'Are there file types Drive refuses to scan entirely?',
        answer:
          'Drive\'s scanner handles common document, image, audio, and video formats up to its size cap. Obscure binary formats and archives above the cap reliably trigger the manual-confirmation path instead.'
      }
    ]
  }),

  workspaceSupport: withDefaults({
    path: '/google-workspace-school-accounts-support',
    title: 'Google Workspace For Education Account Support',
    description:
      'How Classroom Quick Downloader works with Google Workspace for Education accounts, school-managed browser policies, and admin extension restrictions.',
    eyebrow: 'Compatibility',
    h1: 'Works with Google Workspace for Education accounts',
    intro:
      'CQD is built for the Google Classroom interface used by schools and universities using Workspace for Education.',
    keywords: 'google workspace education extension, school google classroom downloader, classroom quick downloader support',
    sections: [
      {
        heading: 'Account compatibility',
        paragraphs: [
          'CQD works with both personal Google accounts and managed Google Workspace for Education accounts. School and university Classroom tenants render the same core interface as personal ones — same Classwork tab structure, same attachment cards — which is why the extension\'s detection works identically once it is allowed to run.',
          'The practical gate is rarely the account itself; it is whether your school\'s device policy permits installing extensions in the first place.'
        ]
      },
      {
        heading: 'If your school manages the browser',
        paragraphs: ['Managed Chromebooks and school-controlled browsers can restrict what gets installed. If CQD is blocked or missing from the store on a school device, that is policy, not a technical failure. What tends to work:'],
        bullets: [
          'Send your IT admin the official store link plus the public GitHub repository, where the manifest and code can be reviewed directly.',
          'Point out the privacy posture: no file contents read, no third-party tracking, aggregate-only metrics.',
          'Ask whether your school allows a student-requested extension allowlist process — many do.',
          'On personal devices, install from the same store links with no restrictions.'
        ]
      },
      {
        heading: 'Common setups, honestly categorized',
        bullets: [
          'Personal laptop + school Classroom account: works out of the box — this is the most common configuration.',
          'School-managed Chromebook: depends entirely on your district\'s extension allowlist; many schools approve study tools through a request process.',
          'Personal browser signed into a managed account: the browser profile is yours, so installation follows your device\'s rules, not Google\'s.',
          'Teacher devices: same story as students — CQD only reads pages you already have open and downloads files already shared with you.'
        ],
        paragraphs: [
          'If your setup falls into a gray area, the fastest resolution has always been a two-line email to IT with the store link and repository URL attached. Admins respond better to transparent, auditable extensions than to any workaround — which is exactly why none is offered here.'
        ]
      },
      {
        heading: 'What CQD never touches',
        paragraphs: [
          'Even on managed accounts, CQD does not read your email, grades, docs, or file contents. It operates on the Classroom page you already have open, triggers downloads you could have triggered manually, and sends back only aggregate reliability counters (counts of detections and download outcomes) designed so no personal profile can be built from them.',
          'For the full permission-by-permission breakdown, see the security overview; for data handling details, see the privacy summary.'
        ]
      },
      {
        heading: 'Teachers and admins',
        paragraphs: [
          'Teachers evaluating CQD for their classes: students using it are downloading materials you already shared with them through Classroom, via their own accounts. Nothing is posted, edited, or exfiltrated. Schools that permit "download helper" style extensions generally clear CQD quickly because the repository is public and auditable.',
          'If you want a second opinion before recommending it to a class, point your IT department at the changelog — every feature and fix since v1.0 is documented there in plain language.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Does CQD work with Google Workspace for Education accounts?',
        answer:
          'Yes. Education accounts use the same Classroom interface the extension is built against. Once installed on an allowed browser, everything — detection, Download All, flags — behaves exactly as on a personal account.'
      },
      {
        question: 'Why is the extension blocked on my school Chromebook?',
        answer:
          'School-managed devices commonly enforce extension allowlists. That is an IT policy decision, not a bug. Share the store listing and GitHub repo with your admin and ask about the school\'s extension request process.'
      },
      {
        question: 'Can my school see that I use CQD?',
        answer:
          'School admins can audit installed extensions on managed browsers — that is true of any extension, so install only where permitted. CQD itself reports no per-student activity anywhere.'
      },
      {
        question: 'Does it need extra permissions for school accounts?',
        answer:
          'No. Permissions are identical for every account type because the extension interacts with Classroom pages, not with account administration. Nothing education-specific is requested or stored.'
      },
      {
        question: 'Will admins consider it safe to approve?',
        answer:
          'The strongest case you can present is transparency: public source code, minimal scoped permissions, no file-content access, and documented data practices. Those four points answer most IT review checklists directly.'
      }
    ]
  }),

  downloadMaterialsFast: withDefaults({
    path: '/download-google-classroom-materials-fast',
    title: 'How To Download Google Classroom Materials Fast',
    description:
      'Download a whole week of Google Classroom materials in minutes instead of clicking file by file. Free browser extension built for students and teachers.',
    eyebrow: 'Performance',
    h1: 'Download Google Classroom materials fast',
    intro:
      'CQD is designed for speed: fewer clicks, fewer context switches, and faster access to your study files.',
    keywords: 'download google classroom materials fast, google classroom speed extension, student productivity extension',
    showProductStats: true,
    sections: [
      {
        heading: 'Where the time actually goes',
        paragraphs: [
          'Manual downloading is not slow because your connection is slow — it is slow because of interaction overhead. Every file costs you a context switch: find the card, click the preview, wait for it to render, locate the small download control, click it, dismiss or navigate back, remember which file was next. Ten seconds each is typical, and none of those seconds involve bandwidth.',
          'That is why "just download them one by one" advice always underestimates: the cost compounds across files and across weeks.'
        ]
      },
      {
        heading: 'Before vs after CQD',
        bullets: [
          'Before: open preview → wait → download → back → repeat, per file, per post, per class.',
          'After: open Classwork → Download All → walk away while the browser queue drains.',
          'Net effect: minutes per class instead of an evening; a full exam-prep sweep in one sitting.'
        ],
        paragraphs: [
          'The biggest gains show up on exactly the pages students dread: end-of-unit posts with ten-plus attachments and recorded-lecture classes where every file weighs hundreds of megabytes.'
        ]
      },
      {
        heading: 'Speed tactics that stack',
        paragraphs: ['CQD removes clicks; you can compound that with three habits:'],
        bullets: [
          'Weekly sweep: run every class once at a fixed time instead of ad-hoc grabbing all week.',
          'Sort immediately: file downloads into class folders right after the sweep while names are fresh.',
          'Archive before access ends: term-end is when Classroom access disappears — one final bulk pass preserves everything offline.'
        ]
      },
      {
        heading: 'Measure the difference yourself',
        paragraphs: [
          'You do not have to take our word for the numbers. Pick one class with at least ten attachments and time both flows this week.',
          'Keep the comparison honest: files download at your network\'s pace no matter what, Google throttles bursts, and huge videos take as long as they take. What CQD eliminates is the interaction tax — the waiting-on-previews and click-recovery loops that never show up in any bandwidth chart.'
        ],
        bullets: [
          'Manual pass: stopwatch on, collect every file the traditional way. Note the final time.',
          'CQD pass: open the Classwork tab, Download All once, stop timing when the queue drains.',
          'Compare clicks too — most people count 30–60 interactions manually versus 2 with CQD.'
        ]
      },
      {
        heading: 'Why it stays fast on big pages',
        paragraphs: [
          'Detection runs locally against the page structure with per-card scoping, so large Classwork pages do not turn into a laggy mess. Downloads themselves are handed to your browser\'s native manager, which already knows how to pace parallel fetches without freezing tabs.',
          'Recent releases focused specifically on throughput: scan scheduling on heavy submission boards and faster state propagation during multi-file runs both got measurable improvements in v1.5.x.',
          'The engineering direction behind that is deliberate: CQD stays DOM-first — reading the page you already have open rather than calling extra APIs for each file — because it keeps detection fast, permission-light, and resilient when Classroom tweaks its markup between school terms.'
        ]
      }
    ],
    faqs: [
      {
        question: 'How much time does CQD actually save?',
        answer:
          'Roughly ten to twenty seconds per attachment versus manual clicking. A thirty-file assignment saves five to ten minutes; weekly sweeps across six classes save well over an hour compared with doing it by hand.'
      },
      {
        question: 'Does downloading many files at once slow my computer?',
        answer:
          'No more than downloading them manually would. Your browser\'s native download manager paces the queue; CQD adds no background processing after the initial detection pass completes.'
      },
      {
        question: 'Will it work on a slow school Wi-Fi connection?',
        answer:
          'Yes — and it helps most there, because queued batch downloading makes one reliable pass possible instead of many interrupted manual attempts. Files already saved are never re-fetched if you cancel partway.'
      },
      {
        question: 'Is there any premium tier for more speed?',
        answer:
          'No tiers exist. CQD is completely free; speed is a property of the architecture (native browser queueing), not a paid unlock.'
      }
    ]
  }),

  installChrome: withDefaults({
    path: '/install/chrome',
    title: 'Install Classroom Quick Downloader For Chrome (Free)',
    description:
      'Add Classroom Quick Downloader to Chrome in under a minute and download all Google Classroom attachments in one click. Free, no account.',
    eyebrow: 'Install Guide',
    h1: 'Install CQD for Chrome',
    intro: 'Chrome is the fastest way to get started with CQD. Installation takes less than a minute.',
    keywords: 'install classroom quick downloader chrome, chrome classroom extension, classroom downloader chrome',
    howto: {
      name: 'How to install Classroom Quick Downloader for Chrome',
      steps: [
        'Open the Chrome Web Store listing via the install button on this page.',
        'Click "Add to Chrome", then confirm "Add extension" in the permission dialog.',
        'Pin CQD from the extensions menu for one-click popup access.',
        'Open classroom.google.com — if the tab was already open, refresh it once.'
      ]
    },
    primaryCta: { label: 'Install from Chrome Web Store', href: STORE_LINKS.chrome, external: true },
    sections: [
      {
        heading: 'What you need first',
        bullets: [
          'Chrome (or any Chromium browser: Brave, Opera, Vivaldi, Arc) on desktop or Chromebook.',
          'A Google account with Classroom access — personal or Workspace for Education.',
          'Permission to install extensions (personal devices: yes by default; managed devices: possibly IT approval).'
        ],
        paragraphs: ['Installation takes under a minute and there is no account creation, sign-up, or configuration step afterwards.']
      },
      {
        heading: 'Installation steps',
        bullets: [
          'Open the Chrome Web Store listing via the install button on this page.',
          'Click "Add to Chrome", then confirm "Add extension" in the permission dialog.',
          'Pin CQD from the extensions menu if you want one-click access to its popup.',
          'Open classroom.google.com — if the tab was already open, refresh it once.'
        ],
        paragraphs: ['After installation, CQD appears automatically on supported Classroom pages: download controls on attachment cards and a Download All action on posts.']
      },
      {
        heading: 'What the permissions are for',
        paragraphs: [
          'CQD requests only what it needs to do its one job: seeing Classroom pages so it can detect attachment cards, and triggering downloads you could have made manually. It does not read file contents, does not touch your other sites, and stores nothing personal. The full breakdown lives on the security overview page, and the source code is public on GitHub if you would rather verify than trust.'
        ]
      },
      {
        heading: 'Troubleshooting',
        bullets: [
          'Buttons not appearing: refresh the Classroom tab — the extension attaches when the page loads, not retroactively.',
          'Still nothing: check chrome://extensions that CQD is enabled and not paused; re-open the browser if it was just installed.',
          'School device blocking the store: your organization manages extensions; send IT the store link and GitHub repository (see the Workspace guide).',
          'Odd behavior after a Classroom redesign: update the extension, then report it via GitHub Issues — layout shifts are fixed fast in patch releases.'
        ]
      },
      {
        heading: 'Your first download: what success looks like',
        bullets: [
          'Download controls appear on attachment cards inside Classroom — no toolbar detour required.',
          'One click on Download All queues every detected file through Chrome\'s native download manager.',
          'Files land in your Downloads folder under original names, ready to sort.',
          'The popup shows progress, and any in-flight item can be cancelled individually.'
        ],
        paragraphs: [
          'If a post also has edited or commented history, CQD\'s flags mark it visually so you can spot what changed without opening anything. Total time from install to first completed batch is typically under two minutes, most of which is Classroom loading.'
        ]
      },
      {
        heading: 'Keeping it updated',
        paragraphs: [
          'Chrome updates extensions automatically in the background. Release notes for every version are published in the changelog, so you can always see what changed and why before it lands in your browser.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is Classroom Quick Downloader free on Chrome?',
        answer:
          'Completely — no premium tier, no trial limits, no ads. The full codebase is publicly available on GitHub, so you can audit it at any time.'
      },
      {
        question: 'Does it work on Chromebooks?',
        answer:
          'Yes, wherever the device allows Chrome extension installs. School-managed Chromebooks may require IT approval; personal Chromebooks install the same as any desktop.'
      },
      {
        question: 'Do I need to restart Chrome after installing?',
        answer:
          'No restart needed — but already-open Classroom tabs need one refresh so the extension can attach to them. New tabs pick it up automatically.'
      },
      {
        question: 'Will CQD slow Chrome down?',
        answer:
          'It activates only on Google Classroom pages and stays dormant elsewhere. Detection is a lightweight pass over page structure; you will not notice it in day-to-day browsing.'
      }
    ]
  }),

  installFirefox: withDefaults({
    path: '/install/firefox',
    title: 'Install Classroom Quick Downloader For Firefox',
    description:
      'Add Classroom Quick Downloader from Firefox Add-ons and bulk download Google Classroom attachments in one click. Free, no account required.',
    eyebrow: 'Install Guide',
    h1: 'Install CQD for Firefox',
    intro: 'CQD is available on Firefox Add-ons with the same one-click download workflow.',
    keywords: 'install classroom quick downloader firefox, firefox classroom extension',
    howto: {
      name: 'How to install Classroom Quick Downloader for Firefox',
      steps: [
        'Open the Firefox Add-ons listing via the install button above.',
        'Click "Add to Firefox", then approve the permission prompt.',
        'Open classroom.google.com; refresh any already-open Classroom tab once.',
        'Click Download All on a post with attachments to test on a real class.'
      ]
    },
    primaryCta: { label: 'Install from Firefox Add-ons', href: STORE_LINKS.firefox, external: true },
    sections: [
      {
        heading: 'What you need first',
        bullets: [
          'Firefox on desktop (Windows, macOS, or Linux).',
          'A Google account with Classroom access.',
          'Permission to install add-ons (automatic on personal machines; managed devices may restrict).'
        ],
        paragraphs: ['Firefox users get the same one-click workflow as Chrome users — detection, Download All, flags, and browser-native download queueing.']
      },
      {
        heading: 'Installation steps',
        bullets: [
          'Open the Firefox Add-ons listing via the install button above.',
          'Click "Add to Firefox", then approve the permission prompt.',
          'Open classroom.google.com; refresh any already-open Classroom tab once.',
          'Download controls appear on posts with attachments — click Download All to test on a real class.'
        ]
      },
      {
        heading: 'What makes the Firefox build different',
        paragraphs: [
          'Under the hood, Firefox uses the same WebExtension standard as Chrome, which is why feature parity is exact rather than approximate. Where the platforms genuinely differ — download API quirks, storage limits, private-window handling — CQD abstracts those details so your workflow never changes between browsers.',
          'One practical difference is release timing: Mozilla and Chrome Web Store review queues move at different speeds, so a given version may land in Firefox a few days after Chrome. Functionality is identical once it arrives; the changelog notes what shipped when.'
        ]
      },
      {
        heading: 'First-week tips',
        bullets: [
          'Run one Download All on your busiest class to see queue behavior with real file sizes.',
          'Enable "Run in Private Windows" if you do study sessions in private mode.',
          'Pin the extension for popup access to progress and cancellation.',
          'Bookmark the changelog — every release documents exactly what changed.'
        ],
        paragraphs: [
          'By the end of that first week you will know whether CQD fits your routine: most students keep a fixed weekly sweep and stop thinking about downloads entirely. If anything feels off, the support page lists exactly what to include in a bug report so fixes land fast.'
        ]
      },
      {
        heading: 'Feature parity with Chrome',
        paragraphs: [
          'The Firefox build is the same product, not a stripped port. Bulk downloads, in-flight cancellation, edited/commented post flags, Student Work support, and the privacy posture all match the Chrome version. Where browsers differ technically (download APIs, storage limits), CQD abstracts it so your workflow is identical.'
        ]
      },
      {
        heading: 'Troubleshooting',
        bullets: [
          'Controls missing: refresh the Classroom tab after first install.',
          'Still missing: check about:addons that CQD is enabled, then restart Firefox.',
          'Private windows: extensions can be restricted there by default — allow CQD in private windows via its Add-ons settings if you study in that mode.',
          'Strict tracking protection quirks: Classroom itself is unaffected; if you ever see odd behavior, report it via GitHub Issues with your Firefox version.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is the Firefox version the same as the Chrome one?',
        answer:
          'Functionally yes — same features, same privacy posture, same release cadence. Only the browser-integration layer differs to match Firefox\'s APIs.'
      },
      {
        question: 'Does it work in Firefox private windows?',
        answer:
          'Only if you allow it: open about:addons, find CQD, and enable "Run in Private Windows". Otherwise Firefox keeps extensions out of private tabs by default.'
      },
      {
        question: 'Can I use it alongside the Chrome version?',
        answer:
          'Yes — many students run CQD in two browsers. There is no account to conflict, since nothing is synced anywhere; each browser manages its own downloads.'
      },
      {
        question: 'Is CQD on Firefox Mobile?',
        answer:
          'No — CQD targets desktop Classroom workflows where bulk downloading makes sense. Firefox on Android does not support the desktop extension model this is built on.'
      }
    ]
  }),

  installEdge: withDefaults({
    path: '/install/edge',
    title: 'Install Classroom Quick Downloader For Microsoft Edge',
    description:
      'Add Classroom Quick Downloader from Microsoft Edge Add-ons and download every Google Classroom attachment in one click. Free, no account.',
    eyebrow: 'Install Guide',
    h1: 'Install CQD for Edge',
    intro: 'Edge users can install CQD directly from Microsoft Edge Add-ons.',
    keywords: 'install classroom quick downloader edge, edge google classroom extension',
    howto: {
      name: 'How to install Classroom Quick Downloader for Microsoft Edge',
      steps: [
        'Open the Edge Add-ons listing via the install button above.',
        'Click "Get", then confirm in the permission dialog.',
        'Open classroom.google.com; refresh already-open Classroom tabs once.',
        'Look for download controls on attachment cards and run Download All on a real post.'
      ]
    },
    primaryCta: { label: 'Install from Edge Add-ons', href: STORE_LINKS.edge, external: true },
    sections: [
      {
        heading: 'What you need first',
        bullets: [
          'Microsoft Edge on desktop (Chromium-based — any version from the last few years).',
          'A Google account with Classroom access.',
          'Permission to install extensions (standard on personal machines).'
        ],
        paragraphs: ['Edge is Chromium under the hood, so CQD behaves exactly as it does in Chrome once installed from Microsoft\'s own store.']
      },
      {
        heading: 'Installation steps',
        bullets: [
          'Open the Edge Add-ons listing via the install button above.',
          'Click "Get", then confirm in the permission dialog.',
          'Open classroom.google.com; refresh already-open Classroom tabs once.',
          'Look for download controls on attachment cards and run Download All on a real post.'
        ]
      },
      {
        heading: 'Why a native Edge build matters',
        paragraphs: [
          'Because Edge is Chromium-based, CQD could technically be side-loaded from the Chrome Web Store — but that path triggers "third-party store" warnings and depends on cross-store update timing. Publishing natively through Edge Add-ons means Microsoft\'s own review process, automatic updates through your browser, and no scary dialogs for students who just want their files.',
          'For schools standardized on Edge with managed extension policies, a native listing also gives IT a familiar approval target with a clean permission list rather than a workaround to evaluate.'
        ]
      },
      {
        heading: 'Your first download',
        bullets: [
          'Open a class with real attachments on the Classwork tab.',
          'Confirm download controls appear on attachment cards.',
          'Run Download All once; watch files arrive in Downloads under original names.',
          'Try cancelling one in-flight item from the popup to see per-file control.'
        ],
        paragraphs: [
          'That is the entire learning curve. If any step misbehaves, the troubleshooting notes below cover the common causes, and the support page explains what details to include when reporting an issue.'
        ]
      },
      {
        heading: 'Edge-specific notes',
        paragraphs: [
          'Edge occasionally shows "extensions from other stores" warnings for Chrome Web Store items — installing from Edge Add-ons sidesteps that entirely, which is why we publish there natively.',
          'Collections, vertical tabs, and other Edge features are unaffected; CQD only activates on Classroom pages. If your school ships Edge with managed extension policies, the same IT-approval path applies as with Chromebooks.'
        ]
      },
      {
        heading: 'Troubleshooting',
        bullets: [
          'Buttons missing after install: refresh the Classroom tab once.',
          'Still missing: open edge://extensions, confirm CQD is enabled, restart the browser if it was a fresh install.',
          'Signed into the wrong profile: Edge profiles each carry their own extensions — make sure you installed on the profile you use for school.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is CQD available in the official Edge Add-ons store?',
        answer:
          'Yes — that is the recommended install path for Edge users. It avoids the third-party-store warnings Edge shows for Chrome Web Store extensions and keeps updates flowing through Microsoft\'s channel.'
      },
      {
        question: 'Does it behave differently than in Chrome?',
        answer:
          'No. Edge shares Chromium\'s extension APIs, so detection, Download All, flags, and cancellation all work identically. Updates may arrive days apart due to store review timing.'
      },
      {
        question: 'Will it work with multiple Edge profiles?',
        answer:
          'Extensions install per profile. Install CQD on whichever profile holds your school Google account; other profiles are unaffected either way.'
      },
      {
        question: 'Does it run on old Edge or Internet Explorer?',
        answer:
          'No. Legacy Edge and Internet Explorer predate the modern extension platform entirely. Current Chromium-based Edge (2020 onward) is fully supported.'
      }
    ]
  }),

  security: withDefaults({
    path: '/security',
    title: 'Security & Permissions — Classroom Quick Downloader',
    description:
      'Exactly which permissions Classroom Quick Downloader requests, what data never leaves your browser, and how to report a security issue responsibly.',
    eyebrow: 'Trust',
    h1: 'Security overview',
    intro:
      'CQD is built with minimal data collection and clear permission boundaries to keep student workflows safe and predictable.',
    keywords: 'classroom quick downloader security, browser extension security, google classroom extension privacy',
    secondaryCta: { label: 'Read Privacy Summary', href: '/privacy' },
    sections: [
      {
        heading: 'Requested permissions, line by line',
        paragraphs: [
          'CQD requests three browser permissions plus scoped host access. All of it is declared in the public manifest, and nothing on this page is hidden in fine print:'
        ],
        bullets: [
          '"downloads" — saves files to your device through your browser\'s normal download flow.',
          '"storage" — keeps your in-extension preferences and download state on your own device.',
          '"alarms" — schedules background work: cleanup of old download records, the check for a new version, and the anonymous usage and error reports.',
          'Host access to classroom.google.com — detects attachments and adds download buttons inside Classroom.',
          'Host access to drive.google.com and drive.usercontent.google.com — used only when a bulk download has to fetch a file through Drive, including the "can\'t scan for viruses" interstitial.',
          'Host access to docs.google.com — saves Google Docs, Sheets and Slides as Office files.',
          'Host access to our own service — receives the anonymous usage and error reports, and sends the release notes.',
          '"cookies" is optional and never requested at install. It is reserved for downloads in Firefox containers.',
          'No "tabs", "history", "bookmarks", or "activeTab" permissions are requested.'
        ]
      },
      {
        heading: 'Data boundaries',
        paragraphs: [
          'CQD does not read or upload classroom file contents.',
          'Files travel directly from Google\'s servers to your browser — they are never proxied through a CQD server.',
          'Operational reliability metrics are aggregate-only and designed to avoid personal profiling.',
          'When the extension itself fails, it reports the place in our code and the kind of error. The report holds no error text, page address, file name or class name.',
          'You can turn all of this off with "Share anonymous usage stats" in the popup, under Settings, Privacy.'
        ]
      },
      {
        heading: 'Disclosure process',
        paragraphs: [
          'Security issues can be reported through the repository\'s security channels (see SECURITY.md) for triage and coordinated fixes.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Does CQD need access to my Google account?',
        answer:
          'CQD never sees your password or credentials. It runs inside the Classroom pages you are already signed in to and uses the same download endpoints your browser uses when you click a file manually.'
      },
      {
        question: 'What data does CQD send anywhere?',
        answer:
          'Only aggregate reliability counters: download outcomes (success, fail, cancel), file type, browser and extension version, country-level totals, error reports from our own code, and your total number of downloads with a random install ID. No file contents, file names, credentials, or personal details. The full list is on the privacy page.'
      },
      {
        question: 'Can I verify any of this myself?',
        answer:
          'Yes. The manifest, source code, issue tracker, and release history are all public on GitHub, so every permission and claim on this page can be checked against the code that ships.'
      }
    ]
  }),

  support: withDefaults({
    path: '/support',
    title: 'Support & Help — Classroom Quick Downloader Guide',
    description:
      'Get help with Classroom Quick Downloader: fix missing download buttons, resolve failed downloads, report a bug, request a feature, and contact the team.',
    eyebrow: 'Help',
    h1: 'Support and contact',
    intro:
      'Need help with CQD? Use these channels to report bugs, request features, and get guidance.',
    keywords: 'classroom quick downloader support, report bug classroom extension',
    secondaryCta: { label: 'Open GitHub Issues', href: `${STORE_LINKS.github}/issues`, external: true },
    sections: [
      {
        heading: 'Where to ask for help',
        bullets: [
          'GitHub Issues for reproducible bugs.',
          'Feature requests via issue templates.',
          'Direct email for high-priority operational issues.'
        ],
        paragraphs: ['Include browser name, extension version, and reproducible steps to speed up diagnosis.']
      },
      {
        heading: 'Response guidance',
        paragraphs: ['Critical issues are prioritized first. Non-critical improvements are grouped into upcoming releases.']
      }
    ]
  }),

  featured: withDefaults({
    path: '/featured',
    title: 'Featured Mentions & Reviews — Classroom Quick Downloader',
    description:
      'Where Classroom Quick Downloader has been featured: product mentions, student community highlights, reviews, and external references, updated regularly.',
    eyebrow: 'Community',
    h1: 'Featured mentions',
    intro: 'This page tracks notable mentions, write-ups, and community references for CQD.',
    keywords: 'classroom quick downloader reviews, mentions, featured',
    sections: [
      {
        heading: 'How this page is used',
        paragraphs: [
          'Featured mentions help students and educators discover trusted references before installing tools.',
          'It also acts as a transparent public changelog of where CQD has been showcased.'
        ]
      },
      {
        heading: 'Submission note',
        paragraphs: ['If you wrote about CQD and want to be listed, open an issue with the article link and publication details.']
      }
    ]
  }),

  downloadAllZip: withDefaults({
    path: '/google-classroom-download-as-zip',
    title: 'Google Classroom ZIP Download: What Works',
    description:
      'All the working ways to get Google Classroom files as a ZIP: Takeout, the Drive folder, paid ZIP extensions — and why CQD saves original files.',
    eyebrow: 'Use Case',
    h1: 'Google Classroom ZIP download: every working method',
    intro:
      'There is no native "download everything as ZIP" button in Google Classroom. The working paths are Google Takeout, the Classroom folder in Drive, a paid ZIP extension, or a bulk downloader like CQD that saves original files you can zip yourself in one step.',
    keywords:
      'google classroom download all files zip, zip google classroom files, google classroom zip download, download google classroom folder',
    showProductStats: true,
    sections: [
      {
        heading: 'Comparison at a glance',
        table: {
          caption: 'Every method that produces Classroom files in bulk, honestly compared.',
          columns: ['Method', 'What You Get', 'Limits'],
          rows: [
            ['Google Takeout', 'A ZIP archive of Classroom data, including attachments.', 'School-dependent: Workspace admins can disable Takeout. Slow for big accounts.'],
            ['Drive Classroom folder', 'Select the class folder in Drive and download it as a ZIP.', 'Drive download limits; folder structure is by class, not by assignment.'],
            ['Paid ZIP extensions', 'Every attachment of an assignment packed into one ZIP.', 'Typically paid (a common example charges a one-time fee); ZIP only, single browser.'],
            ['CQD + one zip step', 'Every attachment saved natively under original names; zip the folder yourself.', 'No automatic ZIP — a deliberate design choice, not a missing feature.']
          ]
        }
      },
      {
        heading: 'The official route: Google Takeout',
        paragraphs: [
          'Takeout is Google\'s own export tool, and it is the only method where Google does the packaging for you. Request your Classroom data, wait for the archive email, and download the resulting ZIP. For school accounts the catch is administrative: Workspace for Education admins can restrict Takeout entirely, so many students never see the option work.'
        ]
      },
      {
        heading: 'The Drive folder method',
        paragraphs: [
          'Classroom stores attachment copies in a "Classroom" folder in your Drive. Select a class folder, choose Download, and Drive builds a ZIP. It works without extensions, but Drive throttles large downloads, the structure mirrors classes rather than assignments, and Drive\'s own "can\'t scan for viruses" interstitial waits for large files.'
        ]
      },
      {
        heading: 'Why CQD downloads original files instead of a ZIP',
        paragraphs: [
          'CQD hands every file to your browser\'s native download manager under its original name — worksheet_03.pdf stays worksheet_03.pdf. That is a deliberate design choice: original names survive unzipping unchanged, you can cancel one bad file without losing the batch, and nothing waits on a server-side packaging step. When you genuinely need a single archive, run Download All, then zip the result folder once — a right-click on Windows, a Compress on macOS, or a terminal one-liner.'
        ]
      },
      {
        heading: 'Which method should you pick',
        paragraphs: [
          'Need an official archive of everything, including announcements and grades data, and your school allows it: Takeout. Need one class\'s files and dislike extensions: the Drive folder method. Need assignment-level speed with real filenames: CQD, then zip the folder if a single archive is required.'
        ]
      }
    ],
    howto: {
      name: 'How to get Google Classroom files as a ZIP with CQD',
      steps: [
        'Install Classroom Quick Downloader from your browser\'s official store — free, no account.',
        'Open the class and run Download All; every attachment saves under its original name.',
        'Create a folder and move the downloaded files into it.',
        'Right-click the folder and choose Compress (macOS) or Send to → Compressed folder (Windows).',
        'Share or store the resulting ZIP; the originals stay untouched beside it.'
      ]
    },
    faqs: [
      {
        question: 'Does Classroom Quick Downloader create a ZIP file?',
        answer:
          'No — and that is deliberate. CQD saves every attachment separately under its original name through your browser\'s native download manager. Zip the resulting folder afterwards if you need one archive; two clicks, no re-download.'
      },
      {
        question: 'Is Google Takeout available for school accounts?',
        answer:
          'Sometimes not. Workspace for Education administrators can disable Takeout for the domain, so the official export route may simply be unavailable to students. The Drive folder method and browser extensions keep working regardless.'
      },
      {
        question: 'Why do paid extensions charge for zipping?',
        answer:
          'Because server-side packaging is their whole value proposition. Zipping files yourself after a free bulk download takes one right-click, which is why CQD treats the ZIP as your decision rather than a paid feature.'
      },
      {
        question: 'Are ZIP files from Classroom attachments safe to open?',
        answer:
          'A ZIP is a container, not a safety check — the same caution applies to its contents as to the original files. Files your teacher posted come through a trusted chain; scan anything unexpected with your local antivirus before opening.'
      }
    ]
  }),

  downloadAllEs: withDefaults({
    path: '/descargar-adjuntos-google-classroom',
    title: 'Descargar Todos Los Adjuntos De Google Classroom',
    description:
      'Descarga todos los adjuntos de Google Classroom de una sola vez. Extensión gratuita para Chrome, Firefox y Edge — sin cuenta, sin registro y sin subidas.',
    eyebrow: 'Guía',
    h1: 'Cómo descargar todos los adjuntos de Google Classroom',
    intro:
      'Para descargar todos los adjuntos de Google Classroom de una sola vez, instala una extensión de descarga masiva como Classroom Quick Downloader (CQD), abre la clase y pulsa Download All: todos los archivos se guardan en tu dispositivo en una sola pasada. A mano, tendrías que abrir la vista previa de cada archivo y guardarlo uno por uno.',
    keywords:
      'descargar todos los adjuntos google classroom, descargar archivos google classroom, descargar tareas google classroom rapido',
    language: 'es',
    showProductStats: true,
    sections: [
      {
        heading: 'Por qué este flujo importa',
        paragraphs: [
          'Google Classroom no tiene un botón nativo para descargar todo. Cuando un profesor publica una tarea con una hoja de trabajo, una presentación, un PDF y tres enlaces, Classroom trata cada adjunto como una tarea aparte: abrir el archivo, esperar la vista previa, buscar el botón de descarga, guardarlo y volver para repetir el proceso con el siguiente.',
          'Ese ciclo cuesta entre diez y veinte segundos por archivo. En una tarea con treinta adjuntos son de cinco a diez minutos solo pulsando y esperando. Multiplicado por seis clases en una semana de exámenes, recopilar tus propios materiales se convierte en una de las partes más lentas de estudiar.',
          'Classroom Quick Downloader elimina ese ciclo: la extensión añade los controles de descarga dentro de la propia interfaz de Google Classroom.'
        ]
      },
      {
        heading: 'Paso a paso: descargar todo en un clic',
        paragraphs: ['Una vez instalada la extensión, todo ocurre en las páginas que ya usas:'],
        bullets: [
          'Instala CQD desde la Chrome Web Store, desde [nuestra guía de Firefox](/install/firefox) o desde [nuestra guía de Edge](/install/edge) — sin cuenta ni registro.',
          'Abre Google Classroom y entra en cualquier clase.',
          'En la pestaña Trabajo de clase (o en el muro), CQD detecta automáticamente los adjuntos de cada publicación.',
          'Pulsa Download All en la tarea que necesites.',
          'Tu navegador encola y guarda todos los archivos detectados con sus nombres originales.',
          'Sigue trabajando mientras termina la cola; puedes cancelar descargas individuales en curso.'
        ]
      },
      {
        heading: 'Qué pasa por debajo',
        paragraphs: [
          'CQD lee la estructura de la página de Classroom para encontrar las tarjetas de adjuntos y dispara el mismo flujo de descarga del navegador. Los archivos van directamente de los servidores de Google a tu dispositivo: la extensión nunca sube tus archivos a ningún sitio ni los pasa por servidores de terceros.',
          'Los archivos aterrizan en tu carpeta de Descargas con sus nombres originales. Sin formatos propietarios y sin penalización si cierras la pestaña a mitad de la descarga.'
        ]
      },
      {
        heading: 'Casos límite que conviene conocer',
        bullets: [
          'Enlaces frente a archivos: los enlaces web no son descargables; CQD descarga adjuntos reales (PDF, Docs exportados, imágenes, vídeos, hojas de cálculo).',
          'Archivos grandes de Drive: pueden mostrar el aviso de "no se puede analizar en busca de virus"; tenemos una guía dedicada para ese aviso.',
          'Recarga tras instalar: si los botones no aparecen, recarga la pestaña de Classroom una vez.',
          'Trabajos de alumnos: las versiones recientes también descargan adjuntos de entregas donde el profesor lo permite.'
        ],
        links: [
          { label: 'Solucionar el aviso de virus de Drive', href: '/google-drive-cant-scan-virus-warning-download' },
          { label: 'Compatible con Google Workspace for Education', href: '/google-workspace-school-accounts-support' }
        ]
      },
      {
        heading: 'Quién se beneficia más',
        paragraphs: [
          'Estudiantes que preparan paquetes de estudio sin conexión antes de los exámenes, profesores que archivan sus materiales al final del curso y cualquiera con una conexión lenta o limitada que prefiera una sola pasada en lugar de pulsaciones durante todo el día.'
        ]
      }
    ],
    howto: {
      name: 'Cómo descargar todos los adjuntos de Google Classroom',
      steps: [
        'Instala Classroom Quick Downloader desde la Chrome Web Store, Firefox Add-ons o Edge Add-ons — sin cuenta.',
        'Abre classroom.google.com y entra en la clase con los archivos que necesitas.',
        'Abre la pestaña Trabajo de clase; CQD detecta los adjuntos de cada publicación automáticamente.',
        'Pulsa Download All en la tarea cuyos adjuntos quieras.',
        'Deja que el navegador guarde todos los archivos en Descargas con sus nombres originales.'
      ]
    },
    faqs: [
      {
        question: '¿Está permitido descargar todos los adjuntos de Google Classroom?',
        answer:
          'Sí, para tus propios materiales. Descargas archivos que tu profesor compartió contigo, desde tu propia cuenta, con el mecanismo normal del navegador. CQD no omite ningún permiso: si no puedes abrir un archivo a mano, no se descargará.'
      },
      {
        question: '¿Necesito crear una cuenta?',
        answer:
          'No hay nada que registrar. Instala la extensión desde la tienda oficial de tu navegador, abre Classroom y los controles de descarga aparecen. No existe ninguna cuenta, correo ni perfil de CQD.'
      },
      {
        question: '¿Sabrá mi profesor que descargué los archivos?',
        answer:
          'CQD usa los mismos endpoints de descarga que un clic manual, desde tu propia cuenta. No publica, comenta ni modifica nada en la clase, y no hay ningún feed de actividad para profesores.'
      },
      {
        question: '¿Dónde se guardan los archivos descargados?',
        answer:
          'En la carpeta de Descargas estándar de tu navegador, con sus nombres originales, listos para organizar en carpetas por clase. La extensión no comprime ni renombra nada.'
      },
      {
        question: '¿Funciona en Chromebook?',
        answer:
          'Sí, siempre que el Chromebook ejecute Chrome y permita instalar extensiones. Los dispositivos gestionados por el centro pueden requerir aprobación del administrador — consulta nuestra guía de Workspace for Education.'
      }
    ]
  }),

  downloadAllIt: withDefaults({
    path: '/scaricare-allegati-google-classroom',
    title: 'Scaricare Tutti Gli Allegati Di Google Classroom',
    description:
      'Scarica tutti gli allegati di Google Classroom in un clic. Estensione gratuita per Chrome, Firefox ed Edge — senza account, senza registrazione e senza upload.',
    eyebrow: 'Guida',
    h1: 'Come scaricare tutti gli allegati da Google Classroom',
    intro:
      'Per scaricare tutti gli allegati da Google Classroom in una sola passata, installa un\'estensione di download in blocco come Classroom Quick Downloader (CQD), apri la classe e premi Download All: ogni file viene salvato sul tuo dispositivo in una volta sola. Manualmente, dovresti aprire l\'anteprima di ogni file e salvarlo uno alla volta.',
    keywords:
      'scaricare tutti gli allegati google classroom, scaricare file google classroom, scaricare compiti google classroom veloce',
    language: 'it',
    showProductStats: true,
    sections: [
      {
        heading: 'Perché questo flusso è importante',
        paragraphs: [
          'Google Classroom non ha un pulsante nativo per scaricare tutto. Quando un insegnante pubblica un compito con un foglio di lavoro, una presentazione, un PDF e tre link, Classroom tratta ogni allegato come un compito a sé: apri il file, aspetti l\'anteprima, trovi il pulsante di download, salvi e torni indietro per il successivo.',
          'Quel ciclo costa dai dieci ai venti secondi per file. Con trenta allegati in un compito sono dai cinque ai dieci minuti passati solo a cliccare e aspettare. Moltiplicato per sei materie in una settimana di verifiche, raccogliere i tuoi materiali diventa una delle parti più lente dello studiare.',
          'Classroom Quick Downloader elimina il ciclo: l\'estensione aggiunge i controlli di download direttamente nell\'interfaccia di Google Classroom.'
        ]
      },
      {
        heading: 'Passo per passo: scaricare tutto con un clic',
        paragraphs: ['Dopo l\'installazione, tutto avviene nelle pagine che usi già:'],
        bullets: [
          'Installa CQD dal Chrome Web Store, dalla [nostra guida Firefox](/install/firefox) o dalla [nostra guida Edge](/install/edge) — senza account.',
          'Apri Google Classroom ed entra in una qualsiasi classe.',
          'Nella scheda Compiti (o nel flusso), CQD rileva automaticamente gli allegati di ogni post.',
          'Premi Download All sul compito che ti serve.',
          'Il browser mette in coda e salva tutti i file rilevati con i nomi originali.',
          'Continua a lavorare mentre la coda si svuota; puoi annullare i singoli download in corso.'
        ]
      },
      {
        heading: 'Cosa succede sotto il cofano',
        paragraphs: [
          'CQD legge la struttura della pagina di Classroom per trovare le schede degli allegati e attiva lo stesso flusso di download del browser. I file viaggiano direttamente dai server di Google al tuo dispositivo: l\'estensione non carica mai i tuoi file da nessuna parte e non li instrada tramite server di terze parti.',
          'I file arrivano nella cartella Download con i nomi originali. Nessun formato proprietario e nessuna penalità se chiudi la scheda a metà download.'
        ]
      },
      {
        heading: 'Casi particolari da conoscere',
        bullets: [
          'Link e file: i link web non sono scaricabili; CQD punta agli allegati reali (PDF, esportazioni di Docs, immagini, video, fogli di calcolo).',
          'File grandi su Drive: possono mostrare l\'avviso "non è possibile analizzare il file alla ricerca di virus"; abbiamo una guida dedicata.',
          'Ricarica dopo l\'installazione: se i pulsanti non compaiono, ricarica la scheda di Classroom una volta.',
          'Lavori degli studenti: le versioni recenti scaricano anche gli allegati delle consegne dove l\'insegnante lo consente.'
        ],
        links: [
          { label: 'Risolvere l\'avviso virus di Drive', href: '/google-drive-cant-scan-virus-warning-download' },
          { label: 'Compatibile con Google Workspace for Education', href: '/google-workspace-school-accounts-support' }
        ]
      },
      {
        heading: 'A chi serve di più',
        paragraphs: [
          'Studenti che preparano pacchetti di studio offline prima delle verifiche, insegnanti che archiviano i materiali a fine corso e chiunque abbia una connessione lenta o a consumo e preferisca una sola passata invece di clic distribuiti per tutta la giornata.'
        ]
      }
    ],
    howto: {
      name: 'Come scaricare tutti gli allegati da Google Classroom',
      steps: [
        'Installa Classroom Quick Downloader dal Chrome Web Store, da Firefox Add-ons o da Edge Add-ons — senza account.',
        'Apri classroom.google.com ed entra nella classe con i file che ti servono.',
        'Apri la scheda Compiti; CQD rileva gli allegati di ogni post automaticamente.',
        'Premi Download All sul compito di cui ti servono gli allegati.',
        'Lascia che il browser salvi tutti i file in Download con i nomi originali.'
      ]
    },
    faqs: [
      {
        question: 'È consentito scaricare tutti gli allegati da Google Classroom?',
        answer:
          'Sì, per i tuoi materiali di corso. Scarichi file che l\'insegnante ha condiviso con te, dal tuo account, con il normale meccanismo di download del browser. CQD non aggira alcun permesso: se non puoi aprire un file manualmente, non verrà scaricato.'
      },
      {
        question: 'Devo creare un account?',
        answer:
          'Non c\'è nulla da registrare. Installa l\'estensione dallo store ufficiale del tuo browser, apri Classroom e i controlli di download compaiono. Non esiste alcun account, email o profilo CQD.'
      },
      {
        question: 'Il mio insegnante saprà che ho scaricato i file?',
        answer:
          'CQD usa gli stessi endpoint di un clic manuale, dal tuo account. Non pubblica, non commenta e non modifica nulla nella classe, e non esiste alcun feed di attività per gli insegnanti.'
      },
      {
        question: 'Dove finiscono i file scaricati?',
        answer:
          'Nella cartella Download standard del browser, con i nomi originali, pronti per essere organizzati in cartelle per materia. L\'estensione non comprime e non rinomina nulla.'
      },
      {
        question: 'Funziona sui Chromebook?',
        answer:
          'Sì, se il Chromebook esegue Chrome e consente l\'installazione di estensioni. I dispositivi gestiti dalla scuola possono richiedere l\'approvazione dell\'amministratore — consulta la nostra guida su Workspace for Education.'
      }
    ]
  }),

  compareOneClick: withDefaults({
    path: '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader',
    title: 'Classroom Quick Downloader vs One Click Downloader',
    description:
      'Classroom Quick Downloader vs Classroom One Click Downloader compared on download workflow, permissions, privacy, reliability, and browser support.',
    eyebrow: 'Comparison',
    h1: 'Classroom Quick Downloader vs Classroom One Click Downloader',
    intro:
      'This comparison page focuses on practical workflow differences so students can choose the right tool for their classes.',
    keywords: 'classroom quick downloader vs classroom one click downloader',
    sections: [
      {
        heading: 'Comparison at a glance',
        table: {
          caption: 'Classroom Quick Downloader vs Classroom One Click Downloader at a glance.',
          columns: ['Dimension', 'Classroom Quick Downloader', 'Classroom One Click Downloader'],
          rows: [
            ['Price', 'Free; no paid tier exists.', 'Check the store listing.'],
            ['Source code', 'Public on GitHub (PolyForm Noncommercial).', 'Not public — verify on the listing.'],
            ['Native browsers', 'Chrome, Firefox, Edge, plus Chromium derivatives.', 'Verify coverage on the store listing.'],
            ['Bulk workflow', 'Detect-first controls, one-click Download All, per-file cancel.', 'One-click downloads; verify queue handling on the listing.'],
            ['Data practices', 'No accounts; aggregate-only reliability metrics.', 'Read the privacy section of the listing.'],
            ['Maintenance', 'Public changelog for every release.', 'Check the listing update history.']
          ]
        }
      },
      {
        heading: 'How to compare these two extensions fairly',
        paragraphs: [
          'Both tools exist to solve the same problem: Classroom attachments should not require per-file clicking. Because their core promise overlaps this much, the decision lives in the details — transparency, maintenance rhythm, privacy posture, and how each behaves when a page gets big. This page gives you the evaluation axes; verify every claim against both store listings before installing either.'
        ]
      },
      {
        heading: 'Clicks and workflow',
        paragraphs: [
          'CQD\'s model is detection-first: attachment cards are identified as the page loads, download controls appear in place, and Download All queues everything through your browser\'s native manager. When comparing workflow, count two things on any candidate: how many clicks from opening a class to files landing in your Downloads folder, and whether you can cancel individual items mid-run when something goes wrong.'
        ]
      },
      {
        heading: 'Transparency and trust',
        paragraphs: [
          'CQD\'s code is public — the repository, issue tracker, and changelog are public, so any claim on this site can be checked against the code that ships. That matters more in education than most categories: school devices, student accounts, and institutional data raise the stakes of "trust me" extensions. Whatever tool you pick, prefer one where permissions are explained line-by-line rather than buried in a wall of text.'
        ]
      },
      {
        heading: 'Privacy posture',
        bullets: [
          'CQD reads no file contents and uploads nothing.',
          'Metrics are aggregate-only reliability counters — no personal profiles.',
          'No account system exists to breach or sell.'
        ],
        paragraphs: ['Compare each extension\'s stated data practices directly; vague privacy policies are themselves signal.']
      },
      {
        heading: 'Reliability under real coursework',
        paragraphs: [
          'Large classes are the stress test: dozens of posts, mixed file types, Drive-only heavyweight videos. CQD\'s changelog shows a sustained focus on exactly these failure modes — duplicate-button filtering, stuck-state recovery, scan throttling on busy pages. Check any competitor\'s update history for the same pattern; extensions abandoned after their launch week are common in this niche.'
        ]
      },
      {
        heading: 'Browser coverage',
        paragraphs: [
          'CQD ships natively for Chrome, Firefox, and Edge — plus Chromium derivatives like Brave, Opera, Vivaldi, and Arc. If you study across multiple browsers, native availability avoids the workarounds third-party stores require. Confirm equivalent coverage before committing your file-organizing habit to a single-browser tool.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Which extension is faster for bulk downloads?',
        answer:
          'Both ultimately use browser-native downloads, so raw transfer speed is identical — the difference is interaction overhead and queue handling. Try both on a real class with ten-plus attachments and compare clicks-to-complete yourself.'
      },
      {
        question: 'Is Classroom Quick Downloader open source?',
        answer:
          'CQD is source-available rather than open-source in the strict sense: the full code, issue tracker, and release notes are public on GitHub under the PolyForm Noncommercial license, so anyone can audit them, and the extension is free for personal and educational use.'
      },
      {
        question: 'Can I run both extensions at once?',
        answer:
          'Technically possible but not recommended: two extensions injecting similar controls into the same pages can duplicate buttons and confuse detection. Pick one, evaluate for a week, keep the winner.'
      },
      {
        question: 'What should decide it if both seem similar?',
        answer:
          'Maintenance cadence, permission clarity, and honest documentation. An actively maintained extension with public code will outlive a flashier launch — check both projects\' recent commit and release history.'
      },
      {
        question: 'Do both work with Google Workspace for Education?',
        answer:
          'Workspace compatibility depends mostly on school device policy rather than the extension. See our Workspace guide for what IT approval typically involves; then test whichever tool your school allows.'
      }
    ]
  }),

  compareClassmate: withDefaults({
    path: '/compare/classroom-quick-downloader-vs-classmate',
    title: 'Classroom Quick Downloader vs Classmate: Compared',
    description:
      'Classroom Quick Downloader vs Classmate: two free Classroom bulk downloaders, compared on store install, browser coverage, file handling, and updates.',
    eyebrow: 'Comparison',
    h1: 'Classroom Quick Downloader vs Classmate',
    intro:
      'Both tools bulk-download Google Classroom content for free. The honest differences are distribution (store install vs load-unpacked), browser coverage, and how files land on your device.',
    keywords: 'classroom quick downloader vs classmate, classmate classroom downloader, google classroom downloader comparison',
    sections: [
      {
        heading: 'Comparison at a glance',
        table: {
          caption: 'Facts checked against ClassMate\'s site and GitHub repository in December 2026.',
          columns: ['Dimension', 'Classroom Quick Downloader', 'ClassMate'],
          rows: [
            ['Category', 'Bulk downloader for Classroom attachments.', 'Bulk downloader for materials, assignments, announcements, and attachments.'],
            ['Install method', 'Official store listings — Chrome Web Store, Firefox Add-ons, Edge Add-ons.', 'Load-unpacked from a GitHub ZIP (Chrome Developer mode, "unverified app" warning).'],
            ['Native browsers', 'Chrome, Firefox, and Edge, plus Chromium derivatives.', 'Chrome only.'],
            ['Updates', 'Automatic through each browser\'s store.', 'Manual: re-download and re-load a new ZIP for every release.'],
            ['File handling', 'Original filenames and formats, straight to your Downloads folder.', 'Converts Docs to PDF, Sheets to Excel, Slides to PDF; sorts into course folders.'],
            ['Source code', 'Public on GitHub (PolyForm Noncommercial).', 'Public on GitHub.'],
            ['Price', 'Free, no tiers.', 'Free, no tiers.']
          ]
        }
      },
      {
        heading: 'Two downloaders, two distribution models',
        paragraphs: [
          'Older comparisons framed these tools as different categories, and that framing is now wrong: ClassMate is a bulk downloader for Classroom content — course materials, assignments, announcements, and their attachments — exactly the problem CQD solves. The real decision is the distribution model. CQD installs from official browser stores, so updates arrive automatically and every version passes store review. ClassMate ships as a GitHub ZIP you load through Chrome\'s Developer mode, which Chrome flags as an "unverified app" and which you update by re-downloading each release.'
        ]
      },
      {
        heading: 'Where CQD is the stronger fit',
        bullets: [
          'You need every attachment from a class on your device — offline packs, exam prep, term-end archiving.',
          'You want downloads queued natively with per-file cancellation.',
          'You care about edited/commented flags that surface what changed in Classroom posts.',
          'You need it to work identically across Chrome, Firefox, and Edge.'
        ],
        paragraphs: ['Both tools remove the clicking loop — weigh the differences below, not the category.']
      },
      {
        heading: 'Where ClassMate takes a different approach',
        paragraphs: [
          'ClassMate bundles two ideas CQD deliberately skips: format conversion and in-app organization. It converts Google Docs to PDF, Sheets to Excel, and Slides to PDF on the way down, then sorts files into folders by course and category with a search filter on top. If your goal is a tidy, pre-converted archive and you work exclusively in Chrome, that workflow can fit — at the cost of manual re-installs for every update.'
        ]
      },
      {
        heading: 'Evaluation checklist for either category',
        bullets: [
          'Permissions: minimal, explained, and scoped to what the tool claims to do.',
          'Data practices: explicit about what leaves the browser; aggregate-only beats profile-building.',
          'Maintenance: visible release history and a public changelog.',
          'Source availability: publicly auditable code, especially on school devices.',
          'Reviews with substance: store reviews that mention specific workflows beat star-count alone.'
        ]
      },
      {
        heading: 'Questions to ask before installing either',
        bullets: [
          'What exact problem did I hit this week that this tool solves?',
          'Does the permission list match the promise, feature by feature?',
          'Is there a public changelog, and when did it last update?',
          'What happens to my files if I uninstall — proprietary formats or plain folders?',
          'Who built it, and can I read what they wrote?'
        ],
        paragraphs: [
          'CQD\'s answers are deliberately boring: it solves one problem (attachment collection), asks for minimal permissions, publishes every change, stores nothing proprietary, and shows its work on GitHub. Hold any study-side tool to the same standard and the pair coexists cleanly.'
        ]
      },
      {
        heading: 'Do not run both at once',
        paragraphs: [
          'Two extensions injecting download controls into the same Classroom pages cause duplicate buttons and confused detection — a failure mode CQD specifically hardens against for single-tool use. Pick the one whose distribution and file model you prefer, uninstall the other, and evaluate for a week. Switching later costs nothing: neither tool locks files into a proprietary format.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is ClassMate the same kind of tool as Classroom Quick Downloader?',
        answer:
          'Yes — both are free bulk downloaders for Google Classroom content. They differ in distribution (store install with automatic updates vs load-unpacked from a GitHub ZIP), browser coverage (CQD adds native Firefox and Edge builds), and file handling (CQD preserves original names; ClassMate converts Docs to PDF and sorts into course folders).'
      },
      {
        question: 'Can I run CQD and ClassMate at the same time?',
        answer:
          'Not recommended. Two extensions injecting similar controls into the same Classroom pages cause duplicate buttons and detection conflicts. Choose one, evaluate it for a week on a real class, and uninstall the other.'
      },
      {
        question: 'Which one should a student install first?',
        answer:
          'Whichever matches your device mix and file workflow. On Chrome-only personal devices both work; if you also use Firefox or Edge, CQD\'s native builds are the simpler path. If you want Docs auto-converted to PDF before they land, ClassMate\'s conversion pipeline does that for you.'
      },
      {
        question: 'Do either of them see my grades or emails?',
        answer:
          'CQD does not: it reads Classroom page structure for attachment cards only and uploads nothing. For any other tool, read its stated permissions carefully before granting them.'
      }
    ]
  }),

  compareClassfetch: withDefaults({
    path: '/compare/classroom-quick-downloader-vs-classfetch',
    title: 'Classroom Quick Downloader vs Classfetch: Compared',
    description:
      'Classroom Quick Downloader vs Classfetch compared on download speed, reliability, requested permissions, and privacy-first design. Free, with public source code.',
    eyebrow: 'Comparison',
    h1: 'Classroom Quick Downloader vs Classfetch',
    intro: 'This page compares key workflow outcomes and practical differences between CQD and Classfetch.',
    keywords: 'classroom quick downloader vs classfetch',
    sections: [
      {
        heading: 'Comparison at a glance',
        table: {
          caption: 'CQD vs Classfetch: axes you can verify yourself.',
          columns: ['Dimension', 'Classroom Quick Downloader', 'Classfetch'],
          rows: [
            ['Transfer speed', 'Network-bound — identical for every extension.', 'Network-bound — identical for every extension.'],
            ['Starting a batch', 'One click: Download All on the post.', 'Verify the current flow on its listing.'],
            ['Queue handling', 'Browser-native queueing with per-item cancel.', 'Verify on its listing.'],
            ['Source code', 'Public repository on GitHub.', 'Public repository on GitHub.'],
            ['Browsers', 'Chrome, Firefox, and Edge natively.', 'Verify coverage in its repository.'],
            ['Switching cost', 'Original filenames; no lock-in.', 'Standard files; no lock-in.']
          ]
        }
      },
      {
        heading: 'The direct comparison students ask about',
        paragraphs: [
          'CQD and Classfetch-style tools both promise less friction around Classroom files, so this comparison sticks to axes you can verify yourself rather than marketing claims. The honest headline: if your need is bulk-downloading attachments with a transparent, auditable tool, CQD is built precisely for that; evaluate any alternative against the same checklist.'
        ]
      },
      {
        heading: 'Speed: what "fast" actually means here',
        paragraphs: [
          'Transfer speed is your network plus Google\'s servers — no extension changes physics. Where tools differ is interaction speed (clicks to start a batch) and queue management (what happens when thirty files are in flight). CQD\'s answer is one-click Download All feeding your browser\'s native manager, with cancellation per item. Time a candidate on a real ten-file post; seconds-to-first-file and total-clicks tell you everything.'
        ]
      },
      {
        heading: 'Reliability signals worth checking',
        bullets: [
          'Public changelog: CQD publishes release notes for every version; v1.5.x specifically targeted scan throughput and state-propagation lag on large pages.',
          'Failure recovery: what happens when one download sticks — does the rest of the batch continue?',
          'Detection accuracy: duplicate buttons and missed attachment cards are the classic failure modes in this category.',
          'Issue tracker activity: a live repository means bugs get fixed, not buried.'
        ]
      },
      {
        heading: 'Permissions and privacy',
        paragraphs: [
          'CQD requests only the access needed to detect attachments and trigger downloads on Classroom pages. It reads no file contents, uploads nothing, keeps no accounts, and reports only aggregate reliability counters. Whatever you compare against, put its permission list next to its promises — mismatches there are the clearest red flag in browser extensions.'
        ]
      },
      {
        heading: 'A five-minute decision framework',
        bullets: [
          'List your hard requirements: browsers you actually use, school device policies, offline archiving.',
          'Open both store listings and read the permission lists side by side.',
          'Check each project\'s last release date and changelog depth.',
          'Install your finalist and time it on a real ten-attachment post.',
          'Keep whichever one you forget is even installed — quiet reliability is the point.'
        ],
        paragraphs: [
          'Ten minutes of structured evaluation beats weeks of half-trusting a tool with your school account. Both projects should survive that scrutiny comfortably; if either does not, that is your answer.'
        ]
      },
      {
        heading: 'Ecosystem fit',
        paragraphs: [
          'CQD ships natively through the Chrome Web Store, Firefox Add-ons, and Edge Add-ons, works with Workspace for Education wherever installs are permitted, and stays free with no tiers. If Classfetch covers browsers or platforms CQD does not — or vice versa — that alone can decide it for your device mix.'
        ]
      }
    ],
    faqs: [
      {
        question: 'Is Classroom Quick Downloader faster than Classfetch?',
        answer:
          'Raw download speed is identical — both hand files to your browser to fetch from Google. CQD optimizes interaction speed: fewer clicks to start, native queueing, per-item cancellation. Benchmark both on a real assignment for the honest number.'
      },
      {
        question: 'Which one respects privacy more?',
        answer:
          'We are confident in CQD\'s posture because it is verifiable: publicly auditable code, no file-content access, aggregate-only metrics, no account system. Apply the same verification standard to any competitor\'s claims.'
      },
      {
        question: 'Does CQD have features Classfetch lacks?',
        answer:
          'Feature sets evolve monthly, so check current changelogs — but CQD\'s differentiators are stable: cross-browser native builds, edited/commented post flags, Student Work support, and public source code.'
      },
      {
        question: 'Can I switch between them without losing anything?',
        answer:
          'Yes. Neither tool locks your files into proprietary formats — everything lands in your normal Downloads folder under original names, so switching costs nothing but an install.'
      }
    ]
  })
} as const;

export type RelatedLink = {
  path: string;
  label: string;
  description: string;
};

// Topical clusters. Each keyword page links to the siblings a reader of that
// page would actually want next, so link equity stays inside the cluster
// instead of leaking straight out to the store listings.
const RELATED_PATHS: Record<string, string[]> = {
  '/download-all-attachments-google-classroom': [
    '/bulk-download-google-classroom-assignments',
    '/download-google-classroom-materials-fast',
    '/google-drive-cant-scan-virus-warning-download',
    '/google-classroom-download-as-zip',
    '/install/chrome'
  ],
  '/bulk-download-google-classroom-assignments': [
    '/download-all-attachments-google-classroom',
    '/download-google-classroom-materials-fast',
    '/google-classroom-download-as-zip',
    '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader'
  ],
  '/google-classroom-download-as-zip': [
    '/download-all-attachments-google-classroom',
    '/google-drive-cant-scan-virus-warning-download',
    '/bulk-download-google-classroom-assignments'
  ],
  '/descargar-adjuntos-google-classroom': [
    '/download-all-attachments-google-classroom',
    '/scaricare-allegati-google-classroom'
  ],
  '/scaricare-allegati-google-classroom': [
    '/download-all-attachments-google-classroom',
    '/descargar-adjuntos-google-classroom'
  ],
  '/google-drive-cant-scan-virus-warning-download': [
    '/download-all-attachments-google-classroom',
    '/support',
    '/security'
  ],
  '/google-workspace-school-accounts-support': [
    '/security',
    '/support',
    '/download-all-attachments-google-classroom'
  ],
  '/download-google-classroom-materials-fast': [
    '/download-all-attachments-google-classroom',
    '/bulk-download-google-classroom-assignments',
    '/install/chrome'
  ],
  '/install/chrome': [
    '/install/firefox',
    '/install/edge',
    '/download-all-attachments-google-classroom'
  ],
  '/install/firefox': [
    '/install/chrome',
    '/install/edge',
    '/download-all-attachments-google-classroom'
  ],
  '/install/edge': [
    '/install/chrome',
    '/install/firefox',
    '/download-all-attachments-google-classroom'
  ],
  '/security': [
    '/google-workspace-school-accounts-support',
    '/support'
  ],
  '/support': [
    '/google-drive-cant-scan-virus-warning-download',
    '/security',
    '/google-workspace-school-accounts-support'
  ],
  '/featured': [
    '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader',
    '/download-all-attachments-google-classroom'
  ],
  '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader': [
    '/compare/classroom-quick-downloader-vs-classmate',
    '/compare/classroom-quick-downloader-vs-classfetch',
    '/download-all-attachments-google-classroom'
  ],
  '/compare/classroom-quick-downloader-vs-classmate': [
    '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader',
    '/compare/classroom-quick-downloader-vs-classfetch',
    '/bulk-download-google-classroom-assignments'
  ],
  '/compare/classroom-quick-downloader-vs-classfetch': [
    '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader',
    '/compare/classroom-quick-downloader-vs-classmate',
    '/bulk-download-google-classroom-assignments'
  ]
};

const pagesByPath = new Map<string, SeoPageConfig>(
  Object.values(seoPages).map((page) => [page.path, page])
);

export function relatedPagesFor(path: string): RelatedLink[] {
  return (RELATED_PATHS[path] ?? [])
    .map((relatedPath) => pagesByPath.get(relatedPath))
    .filter((page): page is SeoPageConfig => Boolean(page))
    .map((page) => ({
      path: page.path,
      label: page.h1,
      description: page.description
    }));
}
