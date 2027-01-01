// filepath: extension/wxt.config.ts
import { readFileSync } from 'node:fs';
import { defineConfig } from 'wxt';
import { ARCHIVED_PAGE_SCRIPTS, shippedBuildFaults } from './tools/shipped-build-faults';

const LOCAL_DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:3001'];
const LOCAL_DEV_SOCKETS = ['ws://localhost:3000', 'ws://localhost:3001'];
const isDevelopment = process.env.NODE_ENV !== 'production';
const devConnectSources = isDevelopment
  ? ` ${LOCAL_DEV_ORIGINS.join(' ')} ${LOCAL_DEV_SOCKETS.join(' ')}`
  : '';
const devImageSources = isDevelopment
  ? ` ${LOCAL_DEV_ORIGINS.join(' ')}`
  : '';

const WITH_SOURCE_MAPS = process.env.CQD_SOURCE_MAPS === '1';

// the runner should be webExt
export default defineConfig({
  ...(WITH_SOURCE_MAPS && { outDirTemplate: 'maps-{{browser}}' }),
  webExt: {
    // Only configure custom browser if environment variable is set
    ...(process.env.VITE_DEV_BROWSER_PATH && {
      binaries: {
        chrome: process.env.VITE_DEV_BROWSER_PATH,
      },
    }),
    // Optional: Custom user data directory for dev profile
    ...(process.env.VITE_DEV_USER_DATA_DIR && {
      chromiumArgs: [`--user-data-dir=${process.env.VITE_DEV_USER_DATA_DIR}`],
    }),
    startUrls: ['https://classroom.google.com'],
  },
  modules: ['@wxt-dev/module-react'],
  hooks: {
    // The page scripts of the archived Legacy engine stay out of the shipped
    // build: each one is over 200 KB of code in every Classroom tab.
    'entrypoints:found': (wxt, infos) => {
      if (wxt.config.mode !== 'production') return;
      const kept = infos.filter(({ name }) => !ARCHIVED_PAGE_SCRIPTS.includes(name));
      infos.splice(0, infos.length, ...kept);
    },
    // A hidden page of our own packs the files of a class into one zip. Chromium
    // wants a permission for it and shows the user no warning. Firefox does not
    // know the permission: its background page does this work.
    // The texts of the popup ship without their keys, in the order of the English
    // ones: that is 400 KB less. src/ui/words.ts puts the keys back.
    'build:publicAssets': (_wxt, files) => {
      const keys = Object.keys(JSON.parse(readFileSync('src/ui/words-en.json', 'utf8')));
      files.forEach((file, at) => {
        if (!('absoluteSrc' in file) || !/^popup-words[\\/]/.test(file.relativeDest)) return;
        const words = JSON.parse(readFileSync(file.absoluteSrc, 'utf8'));
        files[at] = { relativeDest: file.relativeDest, contents: JSON.stringify(keys.map((key) => words[key] ?? null)) };
      });
    },
    'build:manifestGenerated': (wxt, manifest) => {
      if (wxt.config.browser !== 'firefox') manifest.permissions = [...(manifest.permissions ?? []), 'offscreen'];
    },
    'build:done': (wxt, output) => {
      if (wxt.config.mode !== 'production') return;
      const faults = shippedBuildFaults(wxt.config.outDir, [...output.steps.flatMap((step) => step.chunks), ...output.publicAssets].map((file) => file.fileName));
      if (faults.length) throw new Error(`This build must not ship:\n${faults.join('\n')}`);
    },
  },
  // Production builds write nothing to the console of the user. Rolldown treats
  // these calls as pure, so tree shaking removes them. Real problems go to
  // reportProblem() instead (docs/ERROR_REPORTS.md).
  vite: (env) => ({
    build: {
      // tools/problem-source.mjs turns a reported line back into a source line.
      sourcemap: WITH_SOURCE_MAPS && 'hidden',
      rolldownOptions: {
        treeshake: {
          manualPureFunctions:
            env.mode === 'production' ? ['console.log', 'console.info', 'console.debug', 'console.warn', 'console.error'] : [],
        },
      },
    },
  }),
  manifest: {
    name: "Classroom Quick Downloader",
    short_name: "Classroom Quick Downloader",
    homepage_url: "https://classroom-quick-downloader.adhamhaithameid.is-a.dev/",
    // CI's signed-Firefox QA leg overrides the version (unique per run) so
    // the QA companion add-on never hits an already-registered version.
    // Firefox version grammar: dot-separated parts, alphanumeric suffixes
    // only — "1.8.0qa12" is valid, hyphens are not.
    ...(process.env.FIREFOX_VERSION ? { version: process.env.FIREFOX_VERSION } : {}),
    // chrome.i18n: _locales is generated from the TRANSLATIONS monolith
    // (extension/tools/generate-locales.mjs) and copied into the bundle —
    // bead 770. The manifest must declare the default or Chrome rejects
    // the _locales directory.
    default_locale: "en",
    // The popup holds all settings. The browser opens the same page in a tab.
    options_ui: { page: 'popup.html#settings', open_in_tab: true },
    permissions: [
      'downloads',
      'storage',
      'alarms',
    ],
    // ON HOLD (2026-12-26): "Download all classroom" and the API option need the
    // `identity` permission and the oauth2 block. Without them both stay hidden.
    // To bring them back, see docs/engine/ARCHIVED_ENGINES.md. The lab build
    // (wxt.lab.config.ts) can add them for a test.
    // Optional, never required: a required permission would disable the
    // extension for existing users on update. Lets the download engine
    // read a tab's cookie store id (Firefox/Zen containers).
    optional_permissions: ['cookies'],
    host_permissions: [
      'https://drive.google.com/*',
      // Docs/Sheets/Slides exports: the engine's failure-page look is a
      // background fetch and needs CORS access to this host.
      'https://docs.google.com/*',
      'https://classroom.google.com/*',
      'https://drive.usercontent.google.com/*',
      'https://cqd-analytics.adhamhaithameid.workers.dev/*',
    ],
    content_security_policy: {
      extension_pages: `script-src 'self'; object-src 'none'; connect-src 'self' https://*.google.com https://*.googleapis.com https://*.googleusercontent.com https://cqd-analytics.adhamhaithameid.workers.dev${devConnectSources}; img-src 'self' https://*.google.com https://*.googleusercontent.com data:${devImageSources};`,
    },
    // 0h4d.1.9: keyboard shortcut — Alt+Shift+D triggers Download All on the
    // active Classroom page (user-remappable at chrome://extensions/shortcuts).
    commands: {
      'download-all-classroom': {
        suggested_key: { default: 'Alt+Shift+D', mac: 'Alt+Shift+D' },
        description: 'Download all attachments on the current Classroom page',
      },
    },
    icons: {
      "16": "icon/16.png",
      "32": "icon/32.png",
      "48": "icon/48.png",
      "96": "icon/96.png",
      "128": "icon/128.png"
    },
    browser_specific_settings: {
      gecko: {
        // CI's signed-Firefox QA leg overrides this with the QA companion
        // guid (AMO_ADDON_ID / docs/EXTENSION_TESTING_RUNBOOK.md): AMO
        // rejects uploads whose manifest id differs from the target add-on.
        id: process.env.FIREFOX_GECKO_ID ?? "classroom-quick-downloader@adhamhaitham.dev",
        // Usage stats are anonymous technical data. Firefox 140+ asks the
        // user at install (and in about:addons); the extension sends nothing
        // unless it is granted (src/privacy/usage-stats-consent.ts).
        data_collection_permissions: {
          required: ["none"],
          optional: ["technicalAndInteraction"],
        },
        strict_min_version: "109.0"
      },
      // Firefox for Android. 142 is the first version there that asks the user
      // about data collection, so an older one could not honour the answer.
      gecko_android: { strict_min_version: "142.0" },
    }
  },
  // Static assets (icons, generated _locales) live in public/. Do not point
  // publicDir at src/: WXT copies it verbatim, so every .ts source file ships.
  publicDir: 'public',
});
