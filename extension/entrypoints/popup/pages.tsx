// filepath: extension/entrypoints/popup/pages.tsx
/** What the sheets hold: the settings, the changelog, the privacy summary and the store links. */
import { useId, useState } from 'react';
import chromeIcon from '../../assets/Chrome.svg';
import edgeIcon from '../../assets/Edge.svg';
import firefoxIcon from '../../assets/Firefox.svg';
import type { BooleanSettingsKey, ClassroomTheme, Settings } from '../../src/ui/settings/store';
import type { ChangelogData } from '../utils/changelog';
import { Icon } from './icons';
import { PRIVACY_POLICY_URL } from './links';
import { say, sayOf, type Word } from './words';

type SwitchRow = [key: BooleanSettingsKey, label: Word, description: Word];

const PAGE_SWITCHES: readonly SwitchRow[] = [
  ['downloadAllEnabled', 'downloadAll', 'downloadAllText'],
  ['commentsFlagEnabled', 'commentFlags', 'commentFlagsText'],
  ['editedFlagEnabled', 'editedFlags', 'editedFlagsText'],
  ['combinedFlagEnabled', 'combinedFlags', 'combinedFlagsText'],
];
const MARK_SWITCHES: readonly SwitchRow[] = [
  ['dueDatesEnabled', 'dueDates', 'dueDatesText'],
  ['statusTagsEnabled', 'statusTags', 'statusTagsText'],
  ['photoZoomEnabled', 'photos', 'photosText'],
];
const THEMES: ReadonlyArray<[ClassroomTheme, Word]> = [['light', 'light'], ['dark', 'dark'], ['auto', 'device']];

export function SwitchField({ label, description, isOn, isDisabled = false, onToggle }: { label: string; description: string; isOn: boolean; isDisabled?: boolean; onToggle: () => void }) {
  const id = useId();
  return (
    <label className="cqd-setting">
      <span>{label}<small id={id}>{description}</small></span>
      <input type="checkbox" role="switch" aria-label={label} aria-describedby={id} checked={isOn} disabled={isDisabled} onChange={onToggle} />
    </label>
  );
}

interface SettingsPageProps {
  settings: Settings | null;
  onToggle: (key: BooleanSettingsKey) => void;
  onTheme: (theme: ClassroomTheme) => void;
  onChangelog: () => void;
}

export function SettingsPage({ settings, onToggle, onTheme, onChangelog }: SettingsPageProps) {
  const row = ([key, label, description]: SwitchRow) => (
    <SwitchField key={key} label={say(label)} description={say(description)} isOn={settings?.[key] ?? false} isDisabled={!settings} onToggle={() => onToggle(key)} />
  );
  return (
    <>
      <div className="cqd-card">
        {row(['extensionEnabled', 'enable', 'enableText'])}
        <div className="cqd-setting" role="radiogroup" aria-label={say('theme')}>
          <span>{say('theme')}</span>
          <div className="cqd-segments">
            {THEMES.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="cqd-theme" value={value} checked={settings?.classroomTheme === value} disabled={!settings} onChange={() => onTheme(value)} />
                <span>{say(label)}</span>
              </label>
            ))}
          </div>
        </div>
        {row(['reducedMotionPreferred', 'reduceMotion', 'reduceMotionText'])}
      </div>
      <div className="cqd-card">
        <button type="button" className="cqd-setting" onClick={onChangelog}><span>{say('changelog')}</span><Icon name="next" /></button>
        <button type="button" className="cqd-setting" onClick={() => void chrome.runtime.openOptionsPage()}><span>{say('allSettings')}</span><Icon name="outside" /></button>
      </div>
      <div className="cqd-card">{PAGE_SWITCHES.map(row)}</div>
      <div className="cqd-card">{MARK_SWITCHES.map(row)}</div>
    </>
  );
}

const PARTS = ['added', 'changed', 'fixed'] as const;

export function ChangelogPage({ data, version }: { data: ChangelogData | null; version: string }) {
  if (!data?.entries.length) return <p className="cqd-none">{say('noChangelog')}</p>;
  return data.entries.map((entry) => (
    <article key={entry.id} className="cqd-card cqd-version">
      <h3>
        v{entry.version}
        {entry.version === version && <em>{say('current')}</em>}
        <time dateTime={entry.date}>{entry.date.slice(0, 10)}</time>
      </h3>
      {/* The notes are in English. */}
      {entry.summary && <p lang="en" dir="ltr">{entry.summary}</p>}
      {PARTS.map((key) => !!entry[key]?.length && (
        <div key={key}>
          <h4>{say(key)}</h4>
          <ul lang="en" dir="ltr">{entry[key].map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      ))}
    </article>
  ));
}

export function PrivacyPage() {
  return (
    <>
      <div className="cqd-card cqd-privacy">
        <b>{say('reads')}</b>
        <p>{say('readsText')}</p>
        <b>{say('keeps')}</b>
        <p>{say('keepsText')}</p>
        <b>{say('sends')}</b>
        <p>{say('sendsText')}</p>
      </div>
      <a className="cqd-button" href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">{say('fullPolicy')}</a>
    </>
  );
}

const STORES = [
  { name: 'Chrome', icon: chromeIcon, url: 'https://chromewebstore.google.com/detail/classroom-quick-downloade/oemoongiefmpmomjikcjmkkkhffcbdid' },
  { name: 'Edge', icon: edgeIcon, url: 'https://microsoftedge.microsoft.com/addons/detail/classroom-quick-downloade/ecojbijjkcjdolpeoiemnccgmaeomcmn' },
  { name: 'Firefox', icon: firefoxIcon, url: 'https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/' },
];

export function SharePage() {
  const [copied, setCopied] = useState('');
  const copy = async (name: string, url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      return;
    }
    setCopied(name);
    setTimeout(() => setCopied(''), 2000);
  };
  return (
    <div className="cqd-card">
      {STORES.map(({ name, icon, url }) => (
        <button key={name} type="button" className="cqd-setting" aria-label={sayOf('copyLink', name)} onClick={() => void copy(name, url)}>
          <img src={icon} alt="" width="24" height="24" />
          <span>{name}</span>
          {copied === name ? <span className="cqd-copied" role="status">{say('copied')} <Icon name="check" /></span> : <Icon name="copy" />}
        </button>
      ))}
    </div>
  );
}
