// filepath: entrypoints/classroom_theme.content.ts
/**
 * Applies the theme that the user chose for Classroom. It runs before Google
 * draws the page, so a dark page does not flash white first.
 */
import { applyClassroomTheme } from '../src/v2/render/page/classroom-theme';
import { loadSettings, watchSettings } from '../src/ui/settings/store';

export default defineContentScript({
  matches: ['https://classroom.google.com/*'],
  runAt: 'document_start',
  async main() {
    let settings = await loadSettings();
    const apply = (): void => applyClassroomTheme(settings.extensionEnabled ? settings.classroomTheme as 'light' | 'dark' | 'auto' : 'light');
    apply();
    watchSettings((changed) => {
      settings = { ...settings, ...changed };
      apply();
    });
  },
});
