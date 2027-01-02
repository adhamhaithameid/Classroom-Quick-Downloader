// filepath: extension/tests/page-features.test.ts
/** The parts of src/v2/render/page that need no layout. The rest: tests/e2e/page-features.spec.ts. */
import { describe, expect, it } from 'vitest';
import { dayWords, readDue, timeLeft, urgencyOf } from '../src/v2/render/page/due-date';
import { darkTwin, isTextOnPicture } from '../src/v2/render/page/dark-colors';
import { largePhoto } from '../src/v2/render/page/photo-zoom';
import { toneOf } from '../src/v2/render/page/post-marks';

const NOW = new Date(2026, 10, 20, 10, 0); // Friday, Nov 20 2026, 10:00

describe('readDue', () => {
  it.each([
    ['Due Nov 20, 11:59 PM', 0, [23, 59]],
    ['Due Today, 11:59 PM', 0, [23, 59]],
    ['Due Tomorrow, 8:00 AM', 1, [8, 0]],
    ['Due Nov 24', 4, null],
    ['Due December 1, 12:30 PM', 11, [12, 30]],
    ['Due Jan 5, 2027', 46, null],
  ])('reads "%s"', (text, days, time) => {
    const due = readDue(text, NOW, 'en');
    expect(due?.days).toBe(days);
    expect(due?.at ? [due.at.getHours(), due.at.getMinutes()] : null).toEqual(time);
  });

  it.each([
    'Posted Oct 24', 'Edited Nov 2', 'Posted 9:15 AM', 'No due date', 'Due Nov 19', 'Due Nov 20, 9:00 AM',
    'Posted Jan 5', 'Due Nov 24, 2025', 'Scheduled for Nov 24', 'Draft', '',
  ])('finds no deadline in "%s"', (text) => {
    expect(readDue(text, NOW, 'en')).toBeNull();
  });

  it('does not read a longer number as a shorter one', () => {
    expect(readDue('Due Dec 14', NOW, 'en')?.days).toBe(24);
    expect(readDue('期限: 12月1日', NOW, 'ja')?.days).toBe(11);
  });

  it.each([
    ['ar', 'تاريخ التسليم: ٢٤ نوفمبر'], ['ar', 'تاريخ التسليم: 24 نوفمبر'], ['fr', 'À rendre le 24 nov.'], ['de', 'Fällig am 24. Nov.'],
    ['es', 'Fecha de entrega: 24 nov'], ['ja', '期限: 11月24日'], ['ru', 'Срок сдачи: 24 нояб.'], ['ko', '기한: 11월 24일'], ['zh-CN', '截止日期：11月24日'],
  ])('reads a date in %s', (lang, text) => {
    expect(readDue(text, NOW, lang)?.days).toBe(4);
  });

  it('knows "tomorrow" on the last day of the year', () => {
    const lastDay = new Date(2026, 11, 31, 10, 0);
    expect(readDue('Due Tomorrow, 11:59 PM', lastDay, 'en')?.days).toBe(1);
    expect(readDue('Due Jan 2, 2027', lastDay, 'en')?.days).toBe(2);
    // Google leaves out the year only when it is this one: last January.
    expect(readDue('Due Jan 2', lastDay, 'en')).toBeNull();
  });

  it('says it in words, with a clock for two days', () => {
    const words = (text: string): string => dayWords(readDue(text, NOW, 'en')!, 'en');
    expect(['Due Today, 11 PM', 'Due Nov 21', 'Due Nov 23', 'Due Nov 28', 'Due Dec 5'].map(words)).toEqual(['Today', 'Tomorrow', 'In 3 days', 'Next week', 'In 2 weeks']);
    expect(timeLeft(readDue('Due Tomorrow, 11:30 AM', NOW, 'en')!, NOW, 'en')).toBe('1d 1h');
    expect(timeLeft(readDue('Due Today, 11:59 PM', NOW, 'en')!, NOW, 'en')).toBe('13h 59m');
    expect(timeLeft(readDue('Due Nov 20, 10:05 AM', NOW, 'en')!, NOW, 'en')).toBe('5m');
    expect(timeLeft(readDue('Due Nov 28, 11:30 AM', NOW, 'en')!, NOW, 'en')).toBe('');
    expect(dayWords(readDue('À rendre demain', NOW, 'fr')!, 'fr')).toBe('Demain');
  });

  it('gives each distance its color', () => {
    expect([0, 1, 2, 3, 7, 8].map((days) => urgencyOf({ days, at: null }))).toEqual(['today', 'soon', 'soon', 'week', 'week', 'later']);
  });
});

describe('darkTwin', () => {
  it('turns grays, and keeps their transparency', () => {
    expect(darkTwin('rgb(255, 255, 255)', 'surface')).toBe('#1e1f20');
    expect(darkTwin('rgba(0, 0, 0, 0.87)', 'text')).toBe('rgba(227,227,227,0.87)');
    expect(darkTwin('rgb(218, 220, 224)', 'line')).toBe('#444746');
  });
  it('turns the blue of links, and leaves a strong colored surface alone', () => {
    expect(darkTwin('rgb(26, 115, 232)', 'text')).toBe('#a8c7fa');
    expect(darkTwin('rgb(17, 87, 206)', 'surface')).toBeNull();
    expect(darkTwin('rgb(251, 188, 4)', 'surface')).toBeNull();
  });
  it('gives a pastel a dark tint of the same hue, and its letter a light color', () => {
    const lum = (color: string): number => (color.match(/\d+/g) ?? []).map((v) => Number(v) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const ratio = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    // The 7 class colors of Classroom (circle, letter) and the Gemini cards. A variable holds hex.
    const classes: Array<[string, string]> = [
      ['rgb(231, 242, 255)', 'rgb(17, 87, 206)'], ['rgb(208, 228, 255)', 'rgb(4, 64, 159)'], ['rgb(255, 220, 195)', 'rgb(154, 70, 0)'],
      ['rgb(190, 239, 187)', 'rgb(0, 108, 53)'], ['rgb(172, 237, 255)', 'rgb(0, 103, 123)'], ['rgb(255, 216, 239)', 'rgb(151, 0, 107)'],
      ['rgb(238, 220, 254)', 'rgb(104, 42, 165)'],
    ];
    const seen = new Set<string>();
    for (const [circle, letter] of classes) {
      const [box, ink] = [darkTwin(circle, 'surface')!, darkTwin(letter, 'text')!];
      expect(ratio(ink, box), `${circle} ${box} ${ink}`).toBeGreaterThanOrEqual(4.5);
      seen.add(box);
    }
    expect(seen.size).toBe(classes.length);
    for (const card of ['#e7f2ff', '#f7ecfe', '#ddf8d8', '#ffecee', '#d8f6ff', '#fff2b4', '#ffede1']) {
      const box = darkTwin(card, 'surface')!;
      for (const ink of ['rgb(227, 227, 227)', 'rgb(196, 199, 197)', 'rgb(168, 199, 250)']) expect(ratio(ink, box), `${card} ${box}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(darkTwin('#fff', 'surface')).toBe('#1e1f20');
  });
  it('leaves white text and see-through colors alone', () => {
    expect(darkTwin('rgb(255, 255, 255)', 'text')).toBeNull();
    expect(darkTwin('rgba(0, 0, 0, 0)', 'surface')).toBeNull();
    expect(darkTwin('var(--x)', 'text')).toBeNull();
  });
});

describe('isTextOnPicture', () => {
  it('knows the white text on a class picture, and not the text of a button', () => {
    expect(isTextOnPicture('var(--gm3-sys-color-surface,#fff)')).toBe(true);
    expect(isTextOnPicture('var(--gm3-sys-color-on-primary, white)')).toBe(true);
    expect(isTextOnPicture('var(--gm3-button-filled-label-text-color,var(--gm3-sys-color-on-primary,#fff))')).toBe(false);
    expect(isTextOnPicture('var(--gm3-sys-color-on-surface,#1f1f1f)')).toBe(false);
  });
});

describe('largePhoto', () => {
  it('leaves the letter of a person without a photo small', () => {
    expect(largePhoto('https://lh3.googleusercontent.com/a/ACg8ocKn=s32-c-mo')).toBeNull();
    expect(largePhoto('https://lh3.googleusercontent.com/a-/ALV-UjUo=s32-c')).toContain('=s512-c');
  });

  it.each([
    ['//lh3.googleusercontent.com/a/ACg8oc_x-Y=s75-c-fbw=1', 'https://lh3.googleusercontent.com/a/ACg8oc_x-Y=s512-c'],
    ['https://lh3.googleusercontent.com/ogw/AF2b=s32-c-mo', 'https://lh3.googleusercontent.com/ogw/AF2b=s512-c'],
    ['https://lh3.googleusercontent.com/a-/AOh14/s40-c/photo.jpg', 'https://lh3.googleusercontent.com/a-/AOh14/s512-c/photo.jpg'],
    ['https://lh3.googleusercontent.com/a/default-user', 'https://lh3.googleusercontent.com/a/default-user=s512-c'],
  ])('%s', (small, large) => expect(largePhoto(small)).toBe(large));

  it('ignores file previews and other sites', () => {
    expect(largePhoto('https://lh3.googleusercontent.com/drive-storage/abc=s200')).toBeNull();
    expect(largePhoto('https://evil.example/a/x=s32')).toBeNull();
  });
});

it('reads the state from Google\'s own color', () => {
  expect(toneOf('Turned in', 'rgb(20, 108, 46)')).toBe('good');
  expect(toneOf('تم التسليم', 'rgb(109, 213, 140)')).toBe('good');
  expect(toneOf('Missing', 'rgb(179, 38, 30)')).toBe('bad');
  expect(toneOf('Missing', 'rgb(242, 184, 181)')).toBe('bad');
  expect(toneOf('Turned in late', 'rgb(68, 71, 70)')).toBe('late');
  expect(toneOf('Graded', 'rgb(31, 31, 31)')).toBe('plain');
});
