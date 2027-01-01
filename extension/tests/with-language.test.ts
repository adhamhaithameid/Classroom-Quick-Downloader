// filepath: extension/tests/with-language.test.ts
import { beforeEach, expect, it, vi } from 'vitest';
import { installInLanguage } from '../src/v2/render/page/with-language';
import { installPageFeatures } from '../src/v2/render/page/index';
import { reportProblem } from '../src/problems/report-problem';

const store = vi.hoisted(() => ({ isOn: true, tell: (_changed: object): void => undefined }));
vi.mock('../src/v2/render/page/index', () => ({ installPageFeatures: vi.fn() }));
vi.mock('../src/problems/report-problem', () => ({ reportProblem: vi.fn() }));
vi.mock('../src/ui/settings/store', () => ({
  loadSettings: async () => ({ extensionEnabled: store.isOn }),
  watchSettings: (tell: typeof store.tell) => void (store.tell = tell),
}));

const log: string[] = [];
const engine = { start: () => void log.push('start'), stop: () => void log.push('stop') };
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
beforeEach(() => {
  vi.useRealTimers();
  log.length = 0;
  store.isOn = true;
  vi.mocked(installPageFeatures).mockImplementation(async () => (log.push('install'), () => void log.push('remove')));
});

it('makes the buttons again with the new words, one change after the other', async () => {
  await installInLanguage(engine, async () => void log.push('words'));
  store.tell({ classroomTheme: 'dark' });
  await settle();
  expect(log).toEqual(['install']);
  store.tell({ language: 'de' });
  store.tell({ language: '' });
  await settle();
  const once = ['words', 'remove', 'stop', 'start', 'install'];
  expect(log).toEqual(['install', ...once, ...once]);
});

it('does not start an extension that is off, and survives a fault', async () => {
  store.isOn = false;
  const refresh = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('no words'));
  await installInLanguage(engine, refresh);
  store.tell({ language: 'de' });
  store.tell({ language: 'ar' });
  await settle();
  expect(reportProblem).toHaveBeenCalledOnce();
  expect(log).toEqual(['install', 'remove', 'stop', 'install']);
});
