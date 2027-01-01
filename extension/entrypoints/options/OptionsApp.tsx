// filepath: extension/entrypoints/options/OptionsApp.tsx
/**
 * The options page (bead 0h4d.1.8): settings leave the popup. All toggles
 * go through the shared settings store (src/ui/settings/store.ts) — the
 * same flat keys, the same live-apply contract the popup has; the two
 * surfaces stay in sync via watchSettings.
 */
import { useEffect, useState } from 'react';
// Stillwater foundation (tokens, reset, focus, motion collapse) — the same
// sheet the popup imports; this page's surface rules live in options.css.
import '../../src/ui/stillwater.css';
import './options.css';
import { profileOf } from '../../src/engines/engine-profile';
import type { EngineMode } from '../../src/engines/types';
import { readMode } from '../../src/v2/orchestrator/mode-controller';
import { isApiConfigured } from '../../src/engines/v3/api/config';
import { loadCachedEntitlementState, createChromeLocalStoragePort } from '../../src/entitlement/cache';
import { cleanFolder, DEFAULT_NAMING_TEMPLATE, renderNamingTemplate } from '../../src/core/name/template';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSetting,
  watchSettings,
  type Settings,
  type BooleanSettingsKey,
  type ClassroomTheme,
  type SettingsKey,
} from '../../src/ui/settings/store';
import {
  isFirefoxBuild,
  readFirefoxConsent,
  setFirefoxConsent,
  type FirefoxConsentState,
} from '../../src/privacy/usage-stats-consent';
import { ContainerAccountsRow } from './ContainerAccountsRow';

interface Row {
  key: BooleanSettingsKey;
  label: string;
  description: string;
  primary?: boolean;
}

const ROWS: Row[] = [
  {
    key: 'extensionEnabled',
    label: 'Enable Extension',
    description: 'Turn the extension on or off globally.',
    primary: true,
  },
  {
    key: 'downloadAllEnabled',
    label: 'Download All button',
    description: 'Show the button on each post, and the one under Upcoming for the whole page.',
  },
  {
    key: 'commentsFlagEnabled',
    label: 'Comment flags',
    description: 'Highlight posts that have student comments.',
  },
  {
    key: 'editedFlagEnabled',
    label: 'Edited flags',
    description: 'Highlight posts that were edited after publishing.',
  },
  {
    key: 'combinedFlagEnabled',
    label: 'Combined flags',
    description: 'Merge comment and edited markers into one flag.',
  },
  {
    key: 'reducedMotionPreferred',
    label: 'Reduce motion',
    description: 'Minimize animations across the extension.',
  },
  {
    key: 'usageStatsEnabled',
    label: 'Share anonymous usage stats',
    description: 'Send anonymous download counts and error reports. This helps us find and fix bugs.',
  },
];

/** What the extension adds to the Classroom page itself. */
const PAGE_ROWS: Row[] = [
  {
    key: 'dueDatesEnabled',
    label: 'Due date highlights',
    description: 'Show how soon work is due, such as Tomorrow or Next week, with a countdown for the last two days.',
  },
  {
    key: 'statusTagsEnabled',
    label: 'Status tags',
    description: 'Show Turned in, Missing or Graded beside the title, after you open the post once.',
  },
  {
    key: 'photoZoomEnabled',
    label: 'Large photos',
    description: 'Rest the mouse on a profile photo, or hold your finger on it, to see it large.',
  },
];

const THEMES: { value: ClassroomTheme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Same as device' },
];

const FIREFOX_TOO_OLD = 'Needs Firefox 140 or newer. Usage stats stay off.';

export function OptionsApp() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void loadSettings().then((s) => {
      if (alive) {
        setSettings(s);
        setLoading(false);
      }
    });
    const unwatch = watchSettings((changed) => {
      if (alive) setSettings((prev) => ({ ...prev, ...changed }));
    });
    return () => {
      alive = false;
      unwatch();
    };
  }, []);

  // Firefox: the browser's own data-collection consent also gates usage
  // stats, so the switch shows both. Older Firefox cannot consent: off.
  const firefox = isFirefoxBuild();
  const [ffConsent, setFfConsent] = useState<FirefoxConsentState>('denied');
  useEffect(() => {
    if (!firefox) return;
    let alive = true;
    void readFirefoxConsent().then((state) => {
      if (alive) setFfConsent(state);
    });
    return () => {
      alive = false;
    };
  }, [firefox]);

  const isOn = (key: BooleanSettingsKey): boolean =>
    key === 'usageStatsEnabled' && firefox
      ? settings.usageStatsEnabled && ffConsent === 'granted'
      : settings[key];

  const toggleUsageStatsOnFirefox = async (): Promise<void> => {
    const next = !isOn('usageStatsEnabled');
    // Called from the click: Firefox needs the user gesture to ask.
    const state = await setFirefoxConsent(next);
    setFfConsent(state);
    const saved = next && state === 'granted';
    setSettings((prev) => ({ ...prev, usageStatsEnabled: saved }));
    void saveSetting('usageStatsEnabled', saved);
  };

  const toggle = (key: SettingsKey): void => {
    if (loading) return;
    if (key === 'usageStatsEnabled' && firefox) {
      void toggleUsageStatsOnFirefox();
      return;
    }
    setSettings((prev) => ({ ...prev, [key]: !prev[key] })); // optimistic
    void saveSetting(key, !settings[key]);
  };

  const switchRow = (row: Row) => (
    <div key={row.key} className="cqd-options-row">
      <div className="cqd-options-row-text">
        <span className={`cqd-options-label ${row.primary ? 'cqd-options-label-primary' : ''}`}>
          {row.label}
        </span>
        <span className="cqd-options-description">
          {row.key === 'usageStatsEnabled' && firefox && ffConsent === 'unsupported'
            ? FIREFOX_TOO_OLD
            : row.description}
        </span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isOn(row.key)}
        aria-label={row.label}
        disabled={
          loading ||
          (row.key === 'usageStatsEnabled' && firefox && ffConsent === 'unsupported')
        }
        className={`cqd-options-toggle ${isOn(row.key) ? 'on' : 'off'}`}
        onClick={() => toggle(row.key)}
      >
        <span className="cqd-options-knob" />
      </button>
    </div>
  );

  return (
    <main className={`cqd-options ${settings.reducedMotionPreferred ? 'cqd-reduce-motion' : ''}`}>
      <header className="cqd-options-header">
        <h1>Classroom Quick Downloader</h1>
        <p className="cqd-options-sub">Settings apply immediately — no save button needed.</p>
      </header>
      <section className="cqd-options-card" aria-label="Settings">
        {ROWS.map(switchRow)}
      </section>
      <section className="cqd-options-card" aria-label="Classroom page">
        <div className="cqd-options-row cqd-options-row-stack">
          <div className="cqd-options-row-text">
            <span id="cqd-theme-label" className="cqd-options-label">Classroom theme</span>
            <span className="cqd-options-description">Change the colors of the Classroom page.</span>
          </div>
          <div className="cqd-segments" role="radiogroup" aria-labelledby="cqd-theme-label">
            {THEMES.map(({ value, label }) => (
              <label key={value} className="cqd-segment">
                <input
                  type="radio"
                  name="cqd-classroom-theme"
                  value={value}
                  checked={settings.classroomTheme === value}
                  disabled={loading}
                  onChange={() => {
                    setSettings((prev) => ({ ...prev, classroomTheme: value }));
                    void saveSetting('classroomTheme', value);
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
        {PAGE_ROWS.map(switchRow)}
      </section>
      <DownloadEngineCard loading={loading} settings={settings} onChange={setSettings} />
      <DownloadFolderCard loading={loading} saved={settings.downloadFolder} />
      <NamingTemplateCard loading={loading} settings={settings} />
      {/* Legal round 2, surface 02 Treatment 2 (legal-round2.html): the
          standing Permissions reference — every permission the manifest asks
          for, each row expanding on tap to the plain-language reason plus the
          exact mechanism name in faint type. No first-run interruption. */}
      <PermissionsExplainer />
      {/* Legal round 2, surface 05 Treatment 1 (legal-round2.html): the
          Limited Use two-line block — the plain-language line first, the
          exact Chrome Web Store sentence second, smaller and dimmer, fixed
          order, never merged into one paragraph. Hardcoded English matches
          this page's convention; the i18n sweep bead will adopt it. */}
      <section className="cqd-options-lu" aria-label="API beta data use">
        <h4>API (beta) — data use</h4>
        <p>The beta only lists and downloads files from classrooms you are enrolled in.</p>
        <p className="cqd-options-lu-line">
          The use of information received from Google APIs will adhere to the
          Chrome Web Store User Data Policy, including the Limited Use
          requirements.
        </p>
      </section>
      <p className="cqd-options-note">
        Your settings stay on this device. Quick controls live in the toolbar popup.
      </p>
      <button
        type="button"
        className="cqd-options-diag-link"
        onClick={() => {
          const browserApi = (globalThis as { chrome?: { tabs?: { create?: Function } } }).chrome;
          browserApi?.tabs?.create?.({ url: 'diagnostics.html' });
        }}
      >
        Diagnostics report
      </button>
      {/* The approved affiliation notice, verbatim from the popup footer
          (legal.html surface 03). Same copy, same 10px legal step via the
          .cqd-options-affil rule that lives with the other options styles in
          the page's own options.css. Hardcoded English matches this page's
          convention. */}
      <footer className="cqd-options-affil">
        <strong>Not affiliated with Google.</strong> Downloads belong to their
        owners — follow your school's policies.
      </footer>
    </main>
  );
}

/** Small decorative icons for the three permission rows (legal-round2.html
 *  stage 02 T2 .acc-ic). Purely decorative — the names carry the meaning. */
function PermIcon({ kind }: { kind: 'downloads' | 'storage' | 'identity' }) {
  if (kind === 'downloads') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2v8m0 0 3-3m-3 3L5 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M2.5 12.5h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'storage') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
        <path d="M5.5 6.5h5M5.5 9.5h3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="5.5" r="2.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M3 13.5c.7-2.4 2.7-3.5 5-3.5s4.3 1.1 5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

interface PermRowSpec {
  kind: 'downloads' | 'storage' | 'identity';
  name: string;
  /** The exact mechanism, in faint type under the name (prototype .acc-name small). */
  mechanism: string;
  reason: string;
  note: string;
  /** The identity row appears only for users who see the beta. */
  betaOnly?: boolean;
}

const PERM_ROWS: PermRowSpec[] = [
  {
    kind: 'downloads',
    name: 'Downloads',
    mechanism: 'chrome.downloads',
    reason: 'Saves the attachments you choose into your Downloads folder, and shows progress as they arrive.',
    note: 'Core feature — nothing downloads without this.',
  },
  {
    kind: 'storage',
    name: 'Storage',
    mechanism: 'chrome.storage.local',
    reason: 'Remembers your settings on this device. It never stores your files.',
    note: 'Settings only — engine choice, highlights, flags.',
  },
  {
    kind: 'identity',
    name: 'Your Google account',
    mechanism: 'chrome.identity · beta only',
    reason:
      "Used only when you start the API beta. It lists your own Classroom files through Google's official API. The sign-in token stays in your browser and never reaches the developer.",
    note: 'This row appears only for users who see the beta.',
    betaOnly: true,
  },
];

/**
 * The Permissions explainer (legal round 2, surface 02 Treatment 2,
 * owner-approved): a standing reference in Options — each row expands on tap
 * to the plain-language reason plus the mechanism name. Chrome's own prompt
 * is coarse; these rows close the gap on demand, with zero first-run
 * interruptions anywhere else. Keyboard: each head is a real button with
 * aria-expanded/aria-controls; the collapsed body is visibility:hidden so it
 * leaves the tab order. The collapse animation rides the shared Stillwater
 * token; the global reduce-motion collapse flattens it.
 */
export function PermissionsExplainer() {
  // S13: the identity row renders only when the install can actually run the
  // beta (identity permission + oauth2 client_id) — the same single gate the
  // popup's API segment reads. The manifest does not change while open.
  const [apiConfigured] = useState(isApiConfigured);
  // Downloads starts expanded — the prototype's initial state (acc-1 open).
  const [openKinds, setOpenKinds] = useState<Set<string>>(() => new Set(['downloads']));

  const toggle = (kind: string): void => {
    setOpenKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  return (
    <section className="cqd-options-perms" aria-label="Permissions">
      <h2 className="cqd-options-perms-title">Permissions</h2>
      {PERM_ROWS.filter((row) => !row.betaOnly || apiConfigured).map((row) => {
        const open = openKinds.has(row.kind);
        const bodyId = `cqd-perm-body-${row.kind}`;
        return (
          <div key={row.kind} className={`cqd-perm-row ${open ? 'open' : ''}`}>
            <button
              type="button"
              className="cqd-perm-head"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => toggle(row.kind)}
            >
              <span className="cqd-perm-ic" aria-hidden="true">
                <PermIcon kind={row.kind} />
              </span>
              <span className="cqd-perm-name">
                <b>{row.name}</b>
                <small>{row.mechanism}</small>
              </span>
              <span className="cqd-perm-chevron" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
            <div id={bodyId} className={`cqd-collapse ${open ? 'open' : ''}`}>
              <div className="cqd-perm-body">
                <p>
                  {row.reason}
                  <em>{row.note}</em>
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/**
 * The naming-template picker (0h4d.3.1, Pro-gated). Free users see a quiet
 * locked row (the store stays byte-identical — '' means off, files keep
 * today's flat names); Pro users pick from presets or write their own, with
 * a live preview over sample parts. Saves are optimistic like every other
 * control here; the write lands on blur / preset tap, not per keystroke.
 */
/**
 * The switch between the classic download handler and the new download
 * engine (entrypoints/background/download-engine). Off = classic, which
 * stays the default until the new engine has shipped a release as a preview.
 */
function DownloadEngineCard({
  loading,
  settings,
  onChange,
}: {
  loading: boolean;
  settings: Settings;
  onChange: (update: (prev: Settings) => Settings) => void;
}) {
  // V4 always saves with the new engine, so the switch is only for V2 and
  // Legacy. Until the mode is read, show nothing rather than a wrong control.
  const [mode, setMode] = useState<EngineMode | null>(null);
  useEffect(() => {
    void readMode().then(setMode);
  }, []);
  const on = settings.downloadEngine === 'new';
  const label = 'New download engine (preview)';
  const flip = (): void => {
    if (loading) return;
    const next = on ? 'classic' : 'new';
    onChange((prev) => ({ ...prev, downloadEngine: next }));
    void saveSetting('downloadEngine', next);
  };
  if (mode === null) return null;
  if (profileOf(mode).save === 'new') {
    // Firefox for Android has no containers.
    return isFirefoxBuild() && !navigator.userAgent.includes('Android') ? (
      <section className="cqd-options-card" aria-label="Download engine">
        <ContainerAccountsRow />
      </section>
    ) : null;
  }
  return (
    <section className="cqd-options-card" aria-label="Download engine">
      <div className="cqd-options-row">
        <div className="cqd-options-row-text">
          <span className="cqd-options-label">{label}</span>
          <span className="cqd-options-description">
            Saves files with clearer reasons when Drive refuses one, names exported Docs
            with the right extension, and keeps downloads going if the browser pauses the
            extension. Turn it off to go back to the classic engine.
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={label}
          disabled={loading}
          className={`cqd-options-toggle ${on ? 'on' : 'off'}`}
          onClick={flip}
        >
          <span className="cqd-options-knob" />
        </button>
      </div>
      {/* Gecko only: Chromium downloads cannot take a container. */}
      {on && isFirefoxBuild() && <ContainerAccountsRow />}
    </section>
  );
}

/** #865: every file goes into this folder inside Downloads. A browser allows no other place. */
function DownloadFolderCard({ loading, saved }: { loading: boolean; saved: string }) {
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const folder = cleanFolder(draft);
  return (
    <section className="cqd-options-card" aria-label="Download folder">
      <div className="cqd-options-folder-head">
        <div className="cqd-options-row-text">
          <span className="cqd-options-label-primary cqd-options-label">Download folder</span>
          <span className="cqd-options-description">
            Save every file in one folder inside your Downloads folder. Leave it empty to use Downloads.
          </span>
        </div>
      </div>
      <div className="cqd-options-row">
        <input
          type="text"
          value={draft}
          aria-label="Download folder name"
          maxLength={80}
          spellCheck={false}
          disabled={loading}
          className="cqd-options-template-input"
          placeholder="Classroom"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setDraft(folder);
            if (folder !== saved) void saveSetting('downloadFolder', folder);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="cqd-options-template-preview" aria-live="polite">
          Downloads/{folder ? `${folder}/` : ''}worksheet.pdf
        </span>
      </div>
    </section>
  );
}

function NamingTemplateCard({ loading, settings }: { loading: boolean; settings: Settings }) {
  const [isPro, setIsPro] = useState(false);
  const [draft, setDraft] = useState(settings.namingTemplate);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadCachedEntitlementState(createChromeLocalStoragePort())
      .then((state) => {
        if (!alive) return;
        setIsPro(state?.state === 'licensed' || state?.state === 'grace');
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Follow external changes (another surface, migration) while not editing.
  useEffect(() => {
    setDraft((current) => (current === settings.namingTemplate ? current : settings.namingTemplate));
  }, [settings.namingTemplate]);

  const save = (value: string): void => {
    setDraft(value);
    if (loading) return;
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
    void saveSetting('namingTemplate', value);
  };

  const preview = renderNamingTemplate(draft || DEFAULT_NAMING_TEMPLATE, {
    course: 'Biology',
    type: '',
    filename: 'worksheet.pdf',
    now: new Date(2026, 0, 24),
    index: 2,
  });

  return (
    <section className="cqd-options-card" aria-label="Download folders">
      <div className="cqd-options-folder-head">
        <div className="cqd-options-row-text">
          <span className="cqd-options-label-primary cqd-options-label">Download folders (Pro)</span>
          <span className="cqd-options-description">
            Sort downloads into per-course folders with a naming template.
          </span>
        </div>
        {!isPro && <span className="cqd-options-pro-lock">Pro</span>}
      </div>
      {isPro && (
        <>
          <div className="cqd-options-row">
            <input
              type="text"
              value={draft}
              aria-label="Naming template"
              spellCheck={false}
              disabled={loading}
              className="cqd-options-template-input"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => save(draft.trim())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              placeholder={DEFAULT_NAMING_TEMPLATE}
            />
            <span className="cqd-options-template-preview" aria-live="polite">
              {preview || 'worksheet.pdf'}
            </span>
          </div>
          <div className="cqd-options-row">
            <div className="cqd-options-row-text">
              <span className="cqd-options-description">
                Tokens: {'{course}'} {'{filename}'} {'{date}'} {'{index}'} {'{type}'}. Unknown tokens
                disappear; folders stay two levels deep.
              </span>
            </div>
          </div>
          <div className="cqd-options-template-presets">
            {[
              { label: 'Course folders', value: DEFAULT_NAMING_TEMPLATE },
              { label: 'Date folders', value: '{date}/{filename}' },
              { label: 'No folders', value: '' },
            ].map((preset) => (
              <button
                key={preset.value || 'flat'}
                type="button"
                className="cqd-options-template-preset"
                disabled={loading}
                onClick={() => save(preset.value)}
              >
                {preset.label}
              </button>
            ))}
            {saved && <span className="cqd-options-template-saved">Saved</span>}
          </div>
        </>
      )}
    </section>
  );
}
