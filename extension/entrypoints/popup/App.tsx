// filepath: extension/entrypoints/popup/App.tsx
/**
 * POPUP: the level on a chalkboard, the history, and the bar at the bottom. The
 * owner approved this design as a prototype on 2026-12-31.
 */
import { useEffect, useReducer, useRef, useState } from 'react';
import '../../src/ui/stillwater.css';
import './App.css';
import coffeeLogo from '../../assets/bmc-logo.svg';
import { deriveExtensionStatus, popupCoreReducer, POPUP_CORE_INITIAL } from '../../src/ui/popup/view-state';
import { loadSettings, saveSetting, saveSettings, watchSettings, type BooleanSettingsKey, type SettingsKey } from '../../src/ui/settings/store';
import { isFirefoxBuild } from '../../src/privacy/usage-stats-consent';
import { History } from './History';
import { ask, useChangelog, useHistory, useQueue, useTotals } from './hooks';
import { GitHubIcon, Icon } from './icons';
import { LevelBoard } from './LevelBoard';
import { AUTHOR_URL, CLASSROOM_URL, COFFEE_URL, REPORT_URL, REPOSITORY_URL, WEBSITE_URL } from './links';
import { ChangelogPage, PrivacyPage, SharePage } from './pages';
import { QueueCard } from './QueueCard';
import { SettingsPage } from './Settings';
import { Sheet } from './Sheet';
import { useAccess } from './use-access';
import { loadWords, popupLanguage, say } from './words';
import { bump, tellSaidNo } from '../../src/privacy/daily-bump';

type Page = 'settings' | 'changelog' | 'privacy' | 'share';

const isClassroom = (url: string | undefined): boolean => {
  try {
    return new URL(url ?? '').hostname === 'classroom.google.com';
  } catch {
    return false;
  }
};

/** The flags change at once on the page that the user looks at. */
function tellPage(flag: string, enabled: boolean): void {
  chrome.tabs?.query?.({ active: true, currentWindow: true }, ([tab]) => {
    if (tab?.id !== undefined) chrome.tabs.sendMessage(tab.id, { type: 'cqd-flag-toggle', flag, enabled }, () => void chrome.runtime.lastError);
  });
}

function useDeviceIsDark(): boolean {
  const query = '(prefers-color-scheme: dark)';
  const [isDark, setDark] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    const change = (): void => setDark(media.matches);
    media?.addEventListener?.('change', change);
    return () => media?.removeEventListener?.('change', change);
  }, []);
  return isDark;
}

export default function App() {
  const [{ settings, isClassroomTab }, dispatch] = useReducer(popupCoreReducer, POPUP_CORE_INITIAL);
  const [version] = useState(() => chrome.runtime?.getManifest?.()?.version ?? '');
  /** The pages on top of each other. The last one shows. */
  const [pages, setPages] = useState<Page[]>(() => (location.hash === '#settings' ? ['settings'] : []));
  const [language, setLanguage] = useState(popupLanguage);
  const [query, setQuery] = useState('');
  const [rows, clearHistory] = useHistory(query);
  const { total, shares } = useTotals();
  const queue = useQueue();
  const { data: changelog, newClasses, markSeen } = useChangelog(version);
  const isDeviceDark = useDeviceIsDark();
  const [missing, allow] = useAccess();
  const isBlocked = missing.some((origin) => origin.split('/')[2] === 'classroom.google.com');
  /** The page that was open while access was off has no buttons until a reload. */
  const [wasBlocked, setWasBlocked] = useState(false);
  if (isBlocked && !wasBlocked) setWasBlocked(true);

  // The browser hides the address of a tab while access is off: ask again after.
  useEffect(() => {
    chrome.tabs?.query?.({ active: true, currentWindow: true }, (tabs) => {
      void chrome.runtime.lastError;
      dispatch({ type: 'tab-detected', isClassroomTab: isClassroom(tabs?.[0]?.url) });
    });
  }, [isBlocked]);

  useEffect(() => bump('used.popup'), []);

  useEffect(() => {
    void loadSettings().then((loaded) => dispatch({ type: 'settings-loaded', settings: loaded }));
    return watchSettings((changed) => dispatch({ type: 'settings-synced', settings: changed }));
  }, []);

  // The words of another language come from a file. Then the popup shows them at once.
  const picked = settings?.language;
  const shown = useRef(picked);
  useEffect(() => {
    const isNew = shown.current !== undefined && shown.current !== picked;
    shown.current = picked;
    if (isNew) void loadWords().then(() => setLanguage(popupLanguage()));
  }, [picked]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || pages.length === 0) return;
      // Escape would close the whole popup.
      event.preventDefault();
      setPages(pages.slice(0, -1));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pages]);

  /** A button that goes away takes the focus with it: give it to the page. */
  const main = useRef<HTMLElement>(null);
  const keepFocus = (): void => main.current?.focus({ preventScroll: true });

  /** The first answer about the stats. The background keeps nothing to send before a yes. */
  const answerStats = (isYes: boolean): void => {
    if (!settings) return;
    const answer = { usageStatsEnabled: isYes, usageStatsAnswered: true };
    keepFocus();
    dispatch({ type: 'settings-patched', settings: { ...settings, ...answer } });
    void saveSettings(answer).then(() => (isYes ? undefined : tellSaidNo()));
  };

  const change = (key: SettingsKey, value: boolean | string): void => {
    if (!settings) return;
    if (key === 'usageStatsEnabled' && !settings.usageStatsAnswered) return answerStats(value === true);
    dispatch({ type: 'settings-patched', settings: { ...settings, [key]: value } });
    const saved = saveSetting(key, value);
    if (key === 'usageStatsEnabled' && value === false) void saved.then(tellSaidNo);
    if (key.endsWith('FlagEnabled')) tellPage(key, value === true);
  };
  const toggle = (key: BooleanSettingsKey): void => change(key, !settings?.[key]);
  const open = (page: Page): void => {
    if (page === 'changelog') markSeen();
    setPages((now) => (now.at(-1) === page ? now.slice(0, -1) : page !== 'settings' && now.includes('settings') ? [...now, page] : [page]));
  };
  const close = (): void => setPages((now) => now.slice(0, -1));
  const sheet = (id: Page) => ({ id: `cqd-${id}`, isOpen: pages.at(-1) === id, onClose: close });

  const status = deriveExtensionStatus({ settingsLoaded: !!settings, isClassroomTab, isEnabled: settings?.extensionEnabled ?? true });
  const isOff = settings?.extensionEnabled === false;
  const themeKey = settings && settings.popupTheme !== 'same' ? 'popupTheme' : 'classroomTheme';
  const isDark = settings?.[themeKey] === 'dark' || (settings?.[themeKey] === 'auto' && isDeviceDark);
  const isAsking = !!settings && !isFirefoxBuild() && settings.usageStatsEnabled && !settings.usageStatsAnswered;
  const isCalm = settings?.reducedMotionPreferred ?? false;
  const classes = ['cqd-app', isDark && 'cqd-dark', isOff && 'cqd-off', isCalm && 'cqd-reduce-motion'].filter(Boolean).join(' ');

  // The name is a link, at the place that the language gives it.
  const [beforeName, afterName] = say('builtBy').split('{name}');

  return (
    <div className={classes}>
      <header className="cqd-header">
        <a className="cqd-logo" href={WEBSITE_URL} target="_blank" rel="noreferrer" aria-label={say('openWebsite')}>
          <img src={status === 'off-site' || isOff || isBlocked ? '/icon/96-gray.png' : '/icon/96.png'} alt="" />
        </a>
        <div className="cqd-brand">
          <h1>Classroom Quick Downloader</h1>
          <p>
            <i className="cqd-dot" data-on={status === 'enabled'} />
            <button type="button" className={`cqd-brand-version ${newClasses}`} aria-label={say('viewChangelog', { version })} onClick={() => open('changelog')}>v{version}</button>
            {isOff ? ` · ${say('off')}` : status === 'off-site' && !isBlocked && ` · ${say('notOnClassroom')}`}
          </p>
        </div>
        <button type="button" className="cqd-round" aria-label={say('darkTheme')} aria-pressed={isDark} disabled={!settings} onClick={() => change(themeKey, isDark ? 'light' : 'dark')}>
          <span className="cqd-coin"><Icon name="sun" /><Icon name="moon" /></span>
        </button>
        <button type="button" className="cqd-round" aria-label={say('settings')} aria-expanded={pages.includes('settings')} aria-controls="cqd-settings" onClick={() => open('settings')}>
          <Icon name="settings" />
        </button>
      </header>

      <div className="cqd-body" inert={pages.length > 0}>
        <main ref={main} tabIndex={-1}>
          {missing.length > 0 && (
            <div className="cqd-card cqd-notice cqd-access" role="alert">
              <p><b>{say(isBlocked ? 'accessTitle' : 'accessPartTitle')}</b> {say(isBlocked ? 'accessText' : 'accessPartText')}</p>
              <button type="button" onClick={() => void allow().then((left) => left.length === 0 && keepFocus())}>{say('allowAccess')}</button>
            </div>
          )}
          {wasBlocked && !isBlocked && isClassroomTab && (
            <div className="cqd-card cqd-notice">
              <p>{say('reloadText')}</p>
              <button
                type="button"
                onClick={() => {
                  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => tab?.id !== undefined && void chrome.tabs.reload(tab.id));
                  setWasBlocked(false);
                  keepFocus();
                }}
              >
                {say('reload')}
              </button>
            </div>
          )}
          <LevelBoard key={language} isCalm={isCalm} celebrates={settings?.celebrationsEnabled ?? true} />
          {isAsking && (
            <div className="cqd-card cqd-notice cqd-ask">
              <p><b>{say('askStats')}</b> {say('askStatsText')}</p>
              <div>
                <button type="button" onClick={() => answerStats(true)}>{say('askStatsYes')}</button>
                <button type="button" onClick={() => answerStats(false)}>{say('askStatsNo')}</button>
              </div>
            </div>
          )}
          {isOff ? (
            <div className="cqd-card cqd-notice">
              <p><b>{say('offTitle')}</b> {say('offText')}</p>
              <button type="button" onClick={() => toggle('extensionEnabled')}>{say('turnOn')}</button>
            </div>
          ) : status === 'off-site' && !isBlocked && (
            <div className="cqd-card cqd-notice">
              <p><b>{say('useTitle')}</b> {say('useText')}</p>
              <a className="cqd-open-classroom" href={CLASSROOM_URL} target="_blank" rel="noreferrer" aria-label={say('openClassroom')}>{say('open')}</a>
            </div>
          )}
          <QueueCard queue={queue} />
          <History total={total} shares={shares} rows={rows} query={query} onQuery={(text) => { bump('used.history'); setQuery(text); }} onClear={clearHistory} onDownload={(id) => { bump('used.history'); ask({ type: 'CQD_HISTORY_REDOWNLOAD', id }); }} />
        </main>
        <footer>
          <nav>
            <a className="cqd-button" href={REPOSITORY_URL} target="_blank" rel="noreferrer"><GitHubIcon />GitHub</a>
            <a className="cqd-button cqd-coffee" href={COFFEE_URL} target="_blank" rel="noreferrer" aria-label={say('coffee')}><img src={coffeeLogo} alt="" /></a>
            <button type="button" className="cqd-button" onClick={() => open('share')}><Icon name="share" />{say('share')}</button>
            <a className="cqd-button" href={REPORT_URL} target="_blank" rel="noreferrer">{say('report')}</a>
            <button type="button" className="cqd-button" onClick={() => open('privacy')}>{say('privacy')}</button>
          </nav>
          <p>{beforeName}<a href={AUTHOR_URL} target="_blank" rel="noreferrer">Adham Haitham</a>{afterName}</p>
        </footer>
      </div>

      <Sheet {...sheet('settings')} from="side" title={say('settings')} note={`v${version}`}>
        <SettingsPage settings={settings} onToggle={toggle} onChange={change} onChangelog={() => open('changelog')} onPrivacy={() => open('privacy')} onClearHistory={clearHistory} />
      </Sheet>
      <Sheet {...sheet('changelog')} from="side" title={say('changelog')}><ChangelogPage data={changelog} version={version} /></Sheet>
      <Sheet {...sheet('privacy')} from="below" title={say('privacyTitle')}><PrivacyPage /></Sheet>
      <Sheet {...sheet('share')} from="below" title={say('shareTitle')}><SharePage /></Sheet>
    </div>
  );
}
