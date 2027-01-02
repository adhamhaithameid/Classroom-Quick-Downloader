// filepath: extension/src/v2/render/page/due-date.ts
/**
 * DUE DATE: reads the date that Classroom prints on a post, and says how far
 * away it is, in the language of the page.
 *
 * It holds no list of words. The browser writes each of the next days in the
 * page's language ("Dec 24", "24 déc.", "12月24日"), and we look for that text.
 * So one rule serves every language.
 *
 * Only a day that is still to come counts. "Posted" and "Edited" dates are in
 * the past, so they never match. Google adds the year when it is not this one.
 */

const DAYS_AHEAD = 60;
const DAY = 86_400_000;

export interface Due {
  /** Calendar days from today: 0 is today. */
  days: number;
  /** The exact moment, when Classroom prints a time. */
  at: Date | null;
}

/** How soon: the color of the mark. */
export type Urgency = 'today' | 'soon' | 'week' | 'later';

const DIGITS = /\p{Nd}/gu;
/** Any script's digits as 0-9, one kind of space, lower case. */
const plain = (text: string): string =>
  text
    .replace(DIGITS, (d) => {
      const code = d.codePointAt(0)!;
      let zero = code;
      while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
      return String(code < 0x80 ? d : code - zero);
    })
    .replace(/[\s\u200e\u200f\u061c]+/g, ' ')
    .trim()
    .toLowerCase();

const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date: Date, days: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

function language(lang: string): string {
  try {
    return Intl.getCanonicalLocales(lang)[0] ?? 'en';
  } catch {
    return 'en';
  }
}

interface DayNames {
  day: Date;
  /** "Dec 24", "December 24". */
  names: string[];
  /** "today", "tomorrow", or nothing. */
  word: string;
}

let cache: { key: string; days: DayNames[] } | null = null;

/** How the page's language writes each of the next days. */
function daysAhead(now: Date, lang: string): DayNames[] {
  const today = startOfDay(now);
  const key = `${lang}|${today.getTime()}`;
  if (cache?.key === key) return cache.days;
  const formats = (['short', 'long'] as const).map((month) => new Intl.DateTimeFormat(lang, { month, day: 'numeric' }));
  const relative = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const days = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => {
    const day = addDays(today, i);
    const names = formats.map((format) => plain(format.format(day)));
    return { day, names: [...new Set(names)], word: i < 2 ? plain(relative.format(i, 'day')) : '' };
  });
  cache = { key, days };
  return days;
}

/** `name` stands alone in `text`: "Dec 2" is not in "Dec 24", nor "2月1日" in "12月1日". */
function holds(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const clash = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && /\d/.test(a) && /\d/.test(b);
    const letter = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && /[a-z\u00e0-\u024f]/.test(a) && /[a-z\u00e0-\u024f]/.test(b);
    const [before, after] = [text[at - 1], text[at + name.length]];
    const [first, last] = [name[0], name[name.length - 1]];
    if (!clash(before, first) && !clash(last, after) && !letter(before, first) && !letter(last, after)) return true;
  }
  return false;
}

interface Formats {
  weekday: Intl.DateTimeFormat;
  /** The words for "AM" and "PM". */
  marks: [string, string];
  /** The first day of the week: 0 is Sunday. */
  weekStart: number;
}
const formats = new Map<string, Formats>();

/** What the language needs for a time and a weekday, made once: a list has many rows. */
function formatsOf(lang: string): Formats {
  const known = formats.get(lang);
  if (known) return known;
  const hour = new Intl.DateTimeFormat(lang, { hour: 'numeric', hour12: true });
  const mark = (h: number): string =>
    plain(hour.formatToParts(new Date(2026, 0, 1, h)).find((part) => part.type === 'dayPeriod')?.value ?? '');
  // Google's week starts on Sunday in English. Firefox does not know the day: Sunday there.
  type Week = { firstDay: number };
  const locale = new Intl.Locale(lang) as Intl.Locale & { weekInfo?: Week; getWeekInfo?: () => Week };
  const made: Formats = {
    weekday: new Intl.DateTimeFormat(lang, { weekday: 'long' }),
    marks: [mark(3), mark(15)],
    weekStart: ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7,
  };
  formats.set(lang, made);
  return made;
}

/** The time in the text, as minutes of the day. Null: no time there. */
function timeIn(text: string, lang: string): number | null {
  const match = /(?<!\d)(\d{1,2})[:.](\d{2})(?!\d)/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const [am, pm] = formatsOf(lang).marks;
  const has = (words: string[]): boolean => words.some((word) => word !== '' && text.includes(word));
  if (hour <= 12 && has([pm, 'pm', 'p.m.'])) hour = (hour % 12) + 12;
  else if (hour <= 12 && has([am, 'am', 'a.m.'])) hour %= 12;
  return hour * 60 + minute;
}

/** The day that is still to come in a text like "Due Dec 24, 11:59 PM". */
export function readDue(raw: string, now: Date, pageLang: string): Due | null {
  if (raw.length > 80) return null;
  const lang = language(pageLang);
  const text = plain(raw);
  // A teacher's post that is not out yet. Its date is not a deadline.
  if (/\b(scheduled|draft)\b/.test(text)) return null;
  const year = /(?<!\d)(20\d{2})(?!\d)/.exec(text)?.[1];
  // Without a year it is this year: "Due Jan 5", seen in December, is long ago.
  const isYear = (day: Date): boolean => String(day.getFullYear()) === (year ?? String(now.getFullYear()));
  const found = daysAhead(now, lang).find(
    ({ day, names, word }) => (word !== '' && holds(text, word)) || (isYear(day) && names.some((name) => holds(text, name))),
  );
  if (!found) return null;
  const days = Math.round((startOfDay(found.day).getTime() - startOfDay(now).getTime()) / DAY);
  const minutes = timeIn(text, lang);
  if (minutes === null) return { days, at: null };
  const at = new Date(found.day.getFullYear(), found.day.getMonth(), found.day.getDate(), 0, minutes);
  return at.getTime() > now.getTime() ? { days, at } : null;
}

/**
 * The To-do page writes a day of this week as "Sunday, 11:59 PM", with no date.
 * `seenAt` is when the page showed these words first: they name a day of that
 * week, also when the page stays open into the next one. A moment that passed
 * gives nothing.
 */
export function readWeekday(raw: string, now: Date, pageLang: string, seenAt: Date = now): Due | null {
  if (raw.length > 80) return null;
  const lang = language(pageLang);
  const text = plain(raw);
  const { weekday, weekStart } = formatsOf(lang);
  const first = addDays(startOfDay(seenAt), -((seenAt.getDay() - weekStart + 7) % 7));
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(first, i);
    const name = plain(weekday.format(day));
    if (!holds(text, name)) continue;
    // The name can hold the letter that says "PM" in this language.
    const rest = text.replace(name, ' ');
    const minutes = timeIn(rest, lang);
    // A number besides the time is a date, and `readDue` reads dates.
    if (minutes === null || /\d/.test(rest.replace(/\d{1,2}[:.]\d{2}/, ''))) return null;
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
    const days = Math.round((day.getTime() - startOfDay(now).getTime()) / DAY);
    return at.getTime() > now.getTime() ? { days, at } : null;
  }
  return null;
}

export function urgencyOf({ days }: Due): Urgency {
  if (days === 0) return 'today';
  if (days <= 2) return 'soon';
  return days <= 7 ? 'week' : 'later';
}

const capital = (text: string, lang: string): string => text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);

/** "Today", "Tomorrow", "In 3 days", "Next week", in the page's language. */
export function dayWords({ days }: Due, pageLang: string): string {
  const lang = language(pageLang);
  const relative = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const words = days < 7 ? relative.format(days, 'day') : relative.format(Math.floor(days / 7), 'week');
  return capital(words, lang);
}

/** The time that is left, "1d 19h" or "14h 20m". Empty when it is over two days, or unknown. */
export function timeLeft({ at }: Due, now: Date, pageLang: string): string {
  const minutes = at ? Math.ceil((at.getTime() - now.getTime()) / 60_000) : 0;
  if (minutes <= 0 || minutes > 48 * 60) return '';
  const lang = language(pageLang);
  const parts = [[Math.floor(minutes / 1440), 'day'], [Math.floor(minutes / 60) % 24, 'hour'], [minutes % 60, 'minute']] as const;
  return parts
    .filter(([value]) => value > 0)
    .slice(0, 2)
    .map(([value, unit]) => new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'narrow' }).format(value))
    .join(' ');
}
