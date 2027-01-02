// filepath: extension/src/v2/render/page/with-language.ts
/** Another language in the settings: every button on the page is made again with its words. */
import { reportProblem } from '../../../problems/report-problem';
import { loadSettings, watchSettings } from '../../../ui/settings/store';
import { forgetPageWords } from '../../../ui/page-words';
import { installPageFeatures } from './index';

export interface Engine {
  start(): void;
  stop(): void;
}

export async function installInLanguage(engine: Engine, refreshLanguage: () => Promise<void>): Promise<void> {
  let uninstall = await installPageFeatures();
  const makeAgain = async (): Promise<void> => {
    await refreshLanguage();
    forgetPageWords();
    uninstall();
    engine.stop();
    if ((await loadSettings()).extensionEnabled) engine.start();
    uninstall = await installPageFeatures();
  };
  // One after the other: two fast changes must not install everything twice.
  let work = Promise.resolve();
  watchSettings((changed) => {
    if (changed.language !== undefined) work = work.then(makeAgain).catch((error: unknown) => reportProblem('page.language', error));
  });
}
