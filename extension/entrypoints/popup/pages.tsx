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

type SwitchRow = [key: BooleanSettingsKey, label: string, description: string];

const PAGE_SWITCHES: readonly SwitchRow[] = [
  ['downloadAllEnabled', 'Download All button', 'Show the button on each post, and the one under Upcoming for the whole page.'],
  ['commentsFlagEnabled', 'Comment flags', 'Highlight posts that have student comments.'],
  ['editedFlagEnabled', 'Edited flags', 'Highlight posts that were edited after publishing.'],
  ['combinedFlagEnabled', 'Combined flags', 'Merge comment and edited markers into one flag.'],
];
const MARK_SWITCHES: readonly SwitchRow[] = [
  ['dueDatesEnabled', 'Due date highlights', 'Show how soon work is due, such as Tomorrow or Next week, with a countdown for the last two days.'],
  ['statusTagsEnabled', 'Status tags', 'Show Turned in, Missing or Graded beside the title.'],
  ['photoZoomEnabled', 'Large photos', 'Rest the mouse on a profile photo to see it large.'],
];
const THEMES: ReadonlyArray<[ClassroomTheme, string]> = [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Device']];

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
    <SwitchField key={key} label={label} description={description} isOn={settings?.[key] ?? false} isDisabled={!settings} onToggle={() => onToggle(key)} />
  );
  return (
    <>
      <div className="cqd-card">
        {row(['extensionEnabled', 'Enable Extension', 'Turn the extension on or off globally.'])}
        <div className="cqd-setting" role="radiogroup" aria-label="Theme">
          <span>Theme</span>
          <div className="cqd-segments">
            {THEMES.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="cqd-theme" value={value} checked={settings?.classroomTheme === value} disabled={!settings} onChange={() => onTheme(value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
        {row(['reducedMotionPreferred', 'Reduce motion', 'Minimize animations across the extension.'])}
      </div>
      <div className="cqd-card">
        <button type="button" className="cqd-setting" onClick={onChangelog}><span>Changelog</span><Icon name="next" /></button>
      </div>
      <div className="cqd-card">{PAGE_SWITCHES.map(row)}</div>
      <div className="cqd-card">{MARK_SWITCHES.map(row)}</div>
    </>
  );
}

const PARTS = [['Added', 'added'], ['Changed', 'changed'], ['Fixed', 'fixed']] as const;

export function ChangelogPage({ data, version }: { data: ChangelogData | null; version: string }) {
  if (!data?.entries.length) return <p className="cqd-none">No changelog entries found.</p>;
  return data.entries.map((entry) => (
    <article key={entry.id} className="cqd-card cqd-version">
      <h3>
        v{entry.version}
        {entry.version === version && <em>Current</em>}
        <time dateTime={entry.date}>{entry.date.slice(0, 10)}</time>
      </h3>
      {entry.summary && <p>{entry.summary}</p>}
      {PARTS.map(([title, key]) => !!entry[key]?.length && (
        <div key={key}>
          <h4>{title}</h4>
          <ul>{entry[key].map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      ))}
    </article>
  ));
}

export function PrivacyPage() {
  return (
    <>
      <div className="cqd-card cqd-privacy">
        <b>Reads</b>
        <p>The Classroom pages you open, to find posts and attachments.</p>
        <b>Keeps on this device</b>
        <p>Your settings and your download history. They stay on this device.</p>
        <b>Sends</b>
        <p>Anonymous usage stats: outcomes, file types, browser, system, app version, language, timing, and errors. Never file names or file contents. Files travel from Google to you, directly.</p>
      </div>
      <a className="cqd-button" href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">Full privacy policy</a>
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
        <button key={name} type="button" className="cqd-setting" aria-label={`Copy ${name} extension link`} onClick={() => void copy(name, url)}>
          <img src={icon} alt="" width="24" height="24" />
          <span>{name}</span>
          {copied === name ? <span className="cqd-copied" role="status">Copied! <Icon name="check" /></span> : <Icon name="copy" />}
        </button>
      ))}
    </div>
  );
}
