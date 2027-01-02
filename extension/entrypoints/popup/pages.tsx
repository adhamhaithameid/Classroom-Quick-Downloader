// filepath: extension/entrypoints/popup/pages.tsx
/** What the other sheets hold: the changelog, the privacy summary and the store links. */
import { useState } from 'react';
import chromeIcon from '../../assets/Chrome.svg';
import edgeIcon from '../../assets/Edge.svg';
import firefoxIcon from '../../assets/Firefox.svg';
import type { ChangelogData } from '../utils/changelog';
import { Icon } from './icons';
import { PRIVACY_POLICY_URL } from './links';
import { say, sayOf } from './words';
import { isFirefoxBuild } from '../../src/privacy/usage-stats-consent';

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
        <p>{say(isFirefoxBuild() ? 'askStatsTextFirefox' : 'askStatsText')}</p>
      </div>
      <a className="cqd-button" href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">{say('fullPolicy')}</a>
      <div className="cqd-legal">
        <p>{say('notAffiliated')}</p>
        <p>{say('owners')}</p>
      </div>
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
