// filepath: extension/src/v2/render/page/index.ts
/**
 * PAGE FEATURES: what the extension adds to the Classroom page besides download
 * buttons and flags. One place reads the settings, watches the page and calls
 * each feature, so all of them follow the switches at once, in every tab.
 */
import { getPageDomPort } from '../../../adapters/dom/mutation-observer-dom-port';
import { loadSettings, watchSettings, type Settings } from '../../../ui/settings/store';
import { HIDE_FILE_BUTTONS, HIDE_POST_BUTTONS } from '../../../ui/download-button/button';
import { classOf, stopClassData, syncClassData } from './class-data';
import { stopScans } from './class-run';
import { closePicker } from './file-picker';
import { syncPageButton } from './page-download';
import { setPhotoZoom } from './photo-zoom';
import { clearMarks, markPosts } from './post-marks';
import { installRunPanel, render as showPanel, uninstallRunPanel } from './run-panel';
import { clearTodo, syncTodo } from './todo';
import { syncTopicButtons } from './topic-download';
import { syncWorkButton } from './work-download';

/** Google changes the page in bursts: wait for the end of one. */
const QUIET_MS = 80;
/** The clock on a due date shows minutes. */
const CLOCK_MS = 30_000;

export async function installPageFeatures(): Promise<() => void> {
  let settings: Settings = await loadSettings();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let clock: ReturnType<typeof setInterval> | null = null;
  /** The last class that the tab showed. */
  let classId = classOf(location.pathname)?.id;

  const refresh = (): void => {
    timer = null;
    const on = settings.extensionEnabled;
    const here = classOf(location.pathname)?.id;
    // Another class: its file list and its reads are not for this one.
    if (!on || (here && classId && here !== classId)) {
      closePicker();
      // A download that waits for its read goes on, as before.
      stopScans(on ? here! : '');
    }
    classId = here ?? classId;
    const root = document.documentElement;
    root.toggleAttribute(HIDE_FILE_BUTTONS, on && !settings.fileButtonsEnabled);
    root.toggleAttribute(HIDE_POST_BUTTONS, on && !settings.downloadAllEnabled);
    setPhotoZoom(on && settings.photoZoomEnabled);
    syncPageButton(on && settings.downloadAllEnabled);
    syncTopicButtons(on && settings.topicButtonsEnabled);
    syncWorkButton(on && settings.downloadAllEnabled);
    showPanel();
    syncClassData(on && (settings.statusTagsEnabled || settings.downloadAllEnabled), soon);
    // Before the tags of the class pages: their clock also counts these.
    syncTodo({ due: on && settings.dueDatesEnabled, buttons: on && settings.downloadAllEnabled });
    const ticking = markPosts({ due: on && settings.dueDatesEnabled, states: on && settings.statusTagsEnabled });
    if (ticking) clock ??= setInterval(() => !document.hidden && refresh(), CLOCK_MS);
    else if (clock) {
      clearInterval(clock);
      clock = null;
    }
  };
  const soon = (): void => {
    timer ??= setTimeout(refresh, QUIET_MS);
  };

  const stopSettings = watchSettings((changed) => {
    settings = { ...settings, ...changed };
    soon();
  });
  const stopPage = getPageDomPort().observe(
    { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-hidden', 'data-cqd-file-id'] },
    soon,
  );
  // The date moves under the title on a narrow page.
  window.addEventListener('resize', soon);
  installRunPanel();
  refresh();

  return () => {
    window.removeEventListener('resize', soon);
    stopSettings();
    stopPage();
    if (timer) clearTimeout(timer);
    if (clock) clearInterval(clock);
    document.documentElement.removeAttribute(HIDE_FILE_BUTTONS);
    document.documentElement.removeAttribute(HIDE_POST_BUTTONS);
    setPhotoZoom(false);
    syncPageButton(false);
    syncTopicButtons(false);
    syncWorkButton(false);
    closePicker();
    uninstallRunPanel();
    stopScans();
    stopClassData();
    clearTodo();
    clearMarks();
  };
}
