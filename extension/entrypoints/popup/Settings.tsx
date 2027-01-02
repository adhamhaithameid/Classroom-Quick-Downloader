// filepath: extension/entrypoints/popup/Settings.tsx
/** SETTINGS: every setting of the extension, in tabs. There is no other settings page. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CLASS_TEMPLATE, cleanFolder, DAY_TEMPLATE } from '../../src/core/name/template';
import { isFirefoxBuild, readFirefoxConsent, setFirefoxConsent, type FirefoxConsentState } from '../../src/privacy/usage-stats-consent';
import { LANGUAGES, languageName } from '../../src/ui/languages';
import { defaultSettings, settingsAsText, settingsFromText } from '../../src/ui/settings/settings-file';
import { DEFAULT_SETTINGS, FILES_AT_ONCE, saveSettings, type BooleanSettingsKey, type ClassroomTheme, type Settings, type StringSettingsKey } from '../../src/ui/settings/store';
import { useContainerAccounts } from './container-accounts';
import { Icon } from './icons';
import { useAccess } from './use-access';
import { supportReport } from './support-report';
import { isRtl, say, type Word } from './words';

const THEMES: ReadonlyArray<[ClassroomTheme, Word]> = [['light', 'light'], ['dark', 'dark'], ['auto', 'device']];
const FILE_NAME = 'cqd-settings.json';
const NEWS_MS = 2200;

interface FieldProps {
  label: string;
  description?: string;
  isDisabled?: boolean;
}

const Label = ({ id, label, description }: FieldProps & { id: string }) => <span>{label}{description && <small id={id}>{description}</small>}</span>;

function SwitchField({ isOn, onToggle, ...field }: FieldProps & { isOn: boolean; onToggle: () => void }) {
  const id = useId();
  return (
    <label className="cqd-setting">
      <Label id={id} {...field} />
      <input type="checkbox" role="switch" aria-label={field.label} aria-describedby={field.description && id} checked={isOn} disabled={field.isDisabled} onChange={onToggle} />
    </label>
  );
}

function SelectField({ value, options, onPick, className, ...field }: FieldProps & { value: string; options: ReadonlyArray<readonly [value: string, name: string]>; onPick: (value: string) => void; className?: string }) {
  const id = useId();
  return (
    <label className={className ? `cqd-setting ${className}` : 'cqd-setting'}>
      <Label id={id} {...field} />
      {/* The browser's own chevron does not move: this one is ours. */}
      <span className="cqd-select">
        <select aria-label={field.label} aria-describedby={field.description && id} value={value} disabled={field.isDisabled} onChange={(event) => onPick(event.target.value)}>
          {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <Icon name="down" />
      </span>
    </label>
  );
}

/** Saves when the user leaves the field, or presses Enter. */
function TextField({ value, hint, clean, onSave, ...field }: FieldProps & { value: string; hint: string; clean: (text: string) => string; onSave: (text: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = (): void => {
    const text = clean(draft);
    setDraft(text);
    if (text !== value) onSave(text);
  };
  return (
    <label className="cqd-setting cqd-setting-text">
      <Label id={id} {...field} />
      <input type="text" dir="auto" maxLength={120} spellCheck={false} aria-label={field.label} aria-describedby={id} value={draft} placeholder={hint} disabled={field.isDisabled} onChange={(event) => setDraft(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === 'Enter' && save()} />
    </label>
  );
}

/** A button. What it did stands in place of the description for a moment. */
function ActionField({ button, onAct, isSwap, ...field }: FieldProps & { button: string; onAct: () => Promise<string>; isSwap?: boolean }) {
  const [news, setNews] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const act = async (): Promise<void> => {
    setNews(await onAct().catch(() => ''));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNews(''), NEWS_MS);
  };
  return (
    <div className="cqd-setting">
      <span>{field.label}<small role="status">{news || field.description}</small></span>
      <button type="button" className={isSwap ? 'cqd-button cqd-swap' : 'cqd-button'} data-done={isSwap ? news !== '' : undefined} aria-label={`${button}: ${field.label}`} disabled={field.isDisabled} onClick={() => void act()}>
        {/* The word goes up, and a check mark comes from below. The word keeps the width. */}
        {isSwap ? <><span>{button}</span><Icon name="check" /></> : button}
      </button>
    </div>
  );
}

const LinkField = ({ label, onOpen }: { label: string; onOpen: () => void }) => <button type="button" className="cqd-setting" onClick={onOpen}><span>{label}</span><Icon name="next" /></button>;

function saveFile(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: FILE_NAME });
  link.click();
  // The browser still reads it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const pickFile = (): Promise<File | undefined> =>
  new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
    input.onchange = () => resolve(input.files?.[0]);
    input.oncancel = () => resolve(undefined);
    input.click();
  });

/** Firefox closes its popup when a file window opens. In a tab the page stays. */
async function movedToTab(): Promise<boolean> {
  if (!isFirefoxBuild() || (await chrome.tabs.getCurrent())) return false;
  await chrome.tabs.create({ url: chrome.runtime.getURL('/popup.html#settings') });
  window.close();
  return true;
}

async function loadFile(): Promise<string> {
  if (await movedToTab()) return '';
  const file = await pickFile();
  if (!file) return '';
  const values = file.size < 50_000 ? settingsFromText(await file.text()) : null;
  if (!values) return say('importFailed');
  await saveSettings(values);
  return say('imported');
}

/** In Firefox the browser has its own answer to this question, and both must be yes. */
function StatsField({ settings, onChange }: { settings: Settings; onChange: (isOn: boolean) => void }) {
  const isFirefox = isFirefoxBuild();
  const [consent, setConsent] = useState<FirefoxConsentState>('denied');
  useEffect(() => {
    if (isFirefox) void readFirefoxConsent().then(setConsent);
  }, [isFirefox]);
  const isOn = settings.usageStatsEnabled && (isFirefox ? consent === 'granted' : settings.usageStatsAnswered);
  const toggle = (): void => {
    if (!isFirefox) {
      onChange(!isOn);
      return;
    }
    // Firefox asks only inside the click: no wait before this line.
    void setFirefoxConsent(!isOn).then((now) => {
      setConsent(now);
      onChange(!isOn && now === 'granted');
    });
  };
  const isOld = isFirefox && consent === 'unsupported';
  return <SwitchField label={say('stats')} description={say(isOld ? 'statsOld' : 'statsText')} isOn={isOn} isDisabled={isOld} onToggle={toggle} />;
}

function ContainersField() {
  const [isOn, toggle] = useContainerAccounts();
  return <SwitchField label={say('containers')} description={say('containersText')} isOn={isOn} onToggle={toggle} />;
}

/** Only what is not allowed, with one button that asks for it. */
function PermissionsCard() {
  const [missing, allow] = useAccess();
  return (
    <div className="cqd-card cqd-permissions">
      <div className="cqd-setting"><span>{say('permissions')}{missing.length === 0 && <small>{say('permissionsAll')}</small>}</span></div>
      {missing.map((origin) => (
        <div key={origin} className="cqd-setting"><span><bdi>{origin.replace(/^[^/]*\/\/|\/.*$/g, '')}</bdi><small>{say('notAllowed')}</small></span></div>
      ))}
      {missing.length > 0 && <div className="cqd-setting"><button type="button" className="cqd-button" onClick={allow}>{say('allowAccess')}</button></div>}
    </div>
  );
}

export interface SettingsPageProps {
  settings: Settings | null;
  onToggle: (key: BooleanSettingsKey) => void;
  onChange: (key: StringSettingsKey | BooleanSettingsKey, value: string | boolean) => void;
  onChangelog: () => void;
  onPrivacy: () => void;
  onClearHistory: () => void;
}

export function SettingsPage({ settings: loaded, onToggle, onChange, onChangelog, onPrivacy, onClearHistory }: SettingsPageProps) {
  const settings = loaded ?? DEFAULT_SETTINGS;
  const isDisabled = !loaded;
  const toggle = (key: BooleanSettingsKey, label: Word, description?: Word): ReactNode => (
    <SwitchField label={say(label)} description={description && say(description)} isOn={!!loaded?.[key]} isDisabled={isDisabled} onToggle={() => onToggle(key)} />
  );
  const pick = (key: StringSettingsKey, label: Word, options: ReadonlyArray<readonly [string, string]>, description?: Word): ReactNode => (
    <SelectField label={say(label)} description={description && say(description)} value={settings[key]} options={options} isDisabled={isDisabled} onPick={(value) => onChange(key, value)} />
  );
  const { namingTemplate } = settings;
  const isOwnPattern = !['', CLASS_TEMPLATE, DAY_TEMPLATE].includes(namingTemplate);

  const tabs: ReadonlyArray<readonly [name: string, content: ReactNode]> = [
    [say('tabGeneral'), <>
      <div className="cqd-card">
        {toggle('extensionEnabled', 'enable', 'enableText')}
        <div className="cqd-setting" role="radiogroup" aria-label={say('theme')}>
          <span>{say('theme')}</span>
          <div className="cqd-segments">
            {THEMES.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="cqd-theme" value={value} checked={loaded?.classroomTheme === value} disabled={isDisabled} onChange={() => onChange('classroomTheme', value)} />
                <span>{say(label)}</span>
              </label>
            ))}
          </div>
        </div>
        <SelectField className="cqd-nested" label={say('popupTheme')} value={settings.popupTheme} options={[['same', say('languageAuto')], ...THEMES.map(([value, label]) => [value, say(label)] as const)]} isDisabled={isDisabled} onPick={(value) => onChange('popupTheme', value)} />
        {pick('language', 'language', [['', say('languageAuto')], ...LANGUAGES.map((tag) => [tag, languageName(tag)] as const)], 'languageText')}
      </div>
      <div className="cqd-card">
        {toggle('celebrationsEnabled', 'celebrations', 'celebrationsText')}
        {toggle('liveIconEnabled', 'liveIcon', 'liveIconText')}
        {toggle('reducedMotionPreferred', 'reduceMotion', 'reduceMotionText')}
      </div>
      <div className="cqd-card"><LinkField label={say('changelog')} onOpen={onChangelog} /></div>
    </>],
    [say('tabDownloads'), <>
      <div className="cqd-card">
        <TextField label={say('folder')} description={say('folderText')} hint={say('folderHint')} value={settings.downloadFolder} clean={cleanFolder} isDisabled={isDisabled} onSave={(text) => onChange('downloadFolder', text)} />
        {pick('namingTemplate', 'singleFiles', [['', say('noFolder')], [CLASS_TEMPLATE, say('classFolder')], [DAY_TEMPLATE, say('dayFolder')], ...(isOwnPattern ? [[namingTemplate, say('pattern')] as const] : [])])}
        {pick('zipFolders', 'zipFolders', [['topic', say('zipTopic')], ['post', say('post')], ['none', say('zipNone')]])}
      </div>
      <div className="cqd-card">
        {pick('googleFileFormat', 'googleFiles', [['office', 'Word, Excel, PowerPoint'], ['pdf', 'PDF']], 'googleFilesText')}
        {toggle('gradesFileEnabled', 'gradesFile', 'gradesFileText')}
        {toggle('copyrightReminderEachTime', 'copyright', 'copyrightText')}
      </div>
    </>],
    ['Classroom', <>
      <div className="cqd-card">
        {toggle('fileButtonsEnabled', 'fileButtons')}
        {toggle('downloadAllEnabled', 'downloadAll', 'downloadAllText')}
        {toggle('topicButtonsEnabled', 'topicButtons', 'topicButtonsText')}
      </div>
      <div className="cqd-card">
        {toggle('statusTagsEnabled', 'statusTags', 'statusTagsText')}
        {toggle('dueDatesEnabled', 'dueDates', 'dueDatesText')}
        {toggle('commentsFlagEnabled', 'commentFlags', 'commentFlagsText')}
        {toggle('editedFlagEnabled', 'editedFlags', 'editedFlagsText')}
        {toggle('combinedFlagEnabled', 'combinedFlags', 'combinedFlagsText')}
      </div>
      <div className="cqd-card">{toggle('photoZoomEnabled', 'photos', 'photosText')}</div>
    </>],
    [say('tabPrivacy'), <>
      <div className="cqd-card">
        <ActionField label={say('clearHistory')} description={say('clearHistoryText')} button={say('clear')} onAct={async () => (onClearHistory(), say('cleared'))} />
      </div>
      <div className="cqd-card">
        <StatsField settings={settings} onChange={(isOn) => onChange('usageStatsEnabled', isOn)} />
        <LinkField label={say('privacyTitle')} onOpen={onPrivacy} />
      </div>
      <PermissionsCard />
    </>],
    [say('tabAdvanced'), <>
      <div className="cqd-card">
        {pick('filesAtOnce', 'atOnce', FILES_AT_ONCE.map((value) => [value, value === 'auto' ? say('automatic') : value]), 'atOnceText')}
        <TextField label={say('pattern')} description={say('patternText')} hint={CLASS_TEMPLATE} value={namingTemplate} clean={(text) => text.trim()} isDisabled={isDisabled} onSave={(text) => onChange('namingTemplate', text)} />
      </div>
      <div className="cqd-card">
        {/* Firefox for Android has no containers. */}
        {isFirefoxBuild() && !navigator.userAgent.includes('Android') && <ContainersField />}
        <ActionField isSwap label={say('supportReport')} description={say('supportReportText')} button={say('copy')} onAct={async () => (await navigator.clipboard.writeText(JSON.stringify(await supportReport(), null, 2)), say('copied'))} />
      </div>
      <div className="cqd-card">
        <ActionField label={say('saveSettings')} description={say('saveSettingsText')} button={say('export')} isDisabled={isDisabled} onAct={async () => (saveFile(settingsAsText(settings)), say('exported', { name: FILE_NAME }))} />
        <ActionField label={say('loadSettings')} description={say('loadSettingsText')} button={say('import')} isDisabled={isDisabled} onAct={loadFile} />
        <ActionField label={say('resetSettings')} description={say('resetSettingsText')} button={say('reset')} isDisabled={isDisabled} onAct={async () => (await saveSettings(defaultSettings()), say('resetDone'))} />
      </div>
    </>],
  ];
  return <Tabs label={say('settings')} tabs={tabs} />;
}

function Tabs({ label, tabs }: { label: string; tabs: ReadonlyArray<readonly [name: string, content: ReactNode]> }) {
  const id = useId();
  const [open, setOpen] = useState(0);
  /** The side that the tab comes from. None when the settings open. */
  const [from, setFrom] = useState<'start' | 'end'>();
  const bar = useRef<HTMLDivElement>(null);
  /** Which edges of the row hide more tabs. A scroll position is negative from right to left. */
  const markEdges = (): void => {
    const row = bar.current;
    if (!row) return;
    const at = Math.abs(row.scrollLeft);
    row.toggleAttribute('data-more-start', at > 1);
    row.toggleAttribute('data-more-end', at < row.scrollWidth - row.clientWidth - 1);
  };
  useEffect(markEdges);
  const show = (next: number): void => {
    if (next !== open) setFrom(next > open ? 'end' : 'start');
    setOpen(next);
    const row = bar.current;
    if (!row) return;
    // Only the row of tabs: scrollIntoView moves the whole popup too.
    const middle = (el: Element): number => el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
    row.scrollLeft += middle(row.children[next]!) - middle(row);
    row.parentElement!.parentElement!.scrollTop = 0;
  };
  const onKey = (event: KeyboardEvent): void => {
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    const next = { [forward]: (open + 1) % tabs.length, [back]: (open + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    show(next);
    (bar.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <>
      <div className="cqd-tabbar">
        <div className="cqd-tabs" role="tablist" aria-label={label} ref={bar} onKeyDown={onKey} onScroll={markEdges}>
          {tabs.map(([name], at) => (
            <button key={name} type="button" role="tab" id={`${id}-${at}`} aria-controls={`${id}-panel`} aria-selected={at === open} tabIndex={at === open ? 0 : -1} onClick={() => show(at)}>{name}</button>
          ))}
        </div>
      </div>
      <div key={open} data-from={from} className="cqd-tab-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${open}`}>{tabs[open]![1]}</div>
    </>
  );
}
