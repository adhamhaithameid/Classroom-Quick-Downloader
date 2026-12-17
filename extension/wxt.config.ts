// filepath: extension/wxt.config.ts
import { defineConfig } from 'wxt';

const LOCAL_DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:3001'];
const LOCAL_DEV_SOCKETS = ['ws://localhost:3000', 'ws://localhost:3001'];
const isDevelopment = process.env.NODE_ENV !== 'production';
const devConnectSources = isDevelopment
  ? ` ${LOCAL_DEV_ORIGINS.join(' ')} ${LOCAL_DEV_SOCKETS.join(' ')}`
  : '';
const devImageSources = isDevelopment
  ? ` ${LOCAL_DEV_ORIGINS.join(' ')}`
  : '';

// the runner should be webExt
export default defineConfig({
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
  // Production builds drop console.log/info/debug from the bundles. Rolldown
  // treats these calls as pure, so tree shaking removes them. console.warn and
  // console.error stay, because they report real problems.
  vite: (env) => ({
    build: {
      rolldownOptions: {
        treeshake: {
          manualPureFunctions:
            env.mode === 'production' ? ['console.log', 'console.info', 'console.debug'] : [],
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
    permissions: [
      'downloads',
      'storage',
      'alarms',
      // S13 API assist (docs/engine/api-assist-setup.md): exposes
      // chrome.identity. Together with the oauth2 block below this
      // activates the v3 ApiDetector engine (isApiConfigured() requires
      // both).
      'identity'
    ],
    oauth2: {
      client_id: "1002516920728-9lsgcjbbk2rvheeibaktfoigm0t02goi.apps.googleusercontent.com",
      // csaa.7: fine-grained least-privilege scopes. Exactly the three the v3
      // API client needs (classroom-api-client.ts): courseWork.list,
      // courseWorkMaterials.list, and studentSubmissions.list. A scope change
      // triggers a Chrome consent re-prompt on update.
      scopes: [
        "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
        "https://www.googleapis.com/auth/classroom.coursework.students.readonly",
        "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
      ],
    },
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
      }
    }
  },
  // Static assets (icons, generated _locales) live in public/. Do not point
  // publicDir at src/: WXT copies it verbatim, so every .ts source file ships.
  publicDir: 'public',
});
