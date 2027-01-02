// filepath: extension/tests/file-picker.test.ts
/** Choose files before "Download all": what is listed, what is ticked, and what is downloaded. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadPost } from '../src/v2/render/page/class-reader';
import * as run from '../src/v2/render/page/class-run';
import { chosenPosts, closePicker, holdToChoose, itemsOf, kindOfFile, withChevron } from '../src/v2/render/page/file-picker';
import { createDownloadButton, setDownloadButtonState } from '../src/ui/download-button/button';
import { PAGE_WORDS, pageWords, pickPageWords } from '../src/ui/page-words';
import { ENGLISH } from '../src/ui/words';

const file = (name: string, id = name): ReadPost['files'][number] => ({ id, name, url: `https://drive.google.com/file/d/${id}/view` });
const post = (id: string, topic: string | undefined, ...names: string[]): ReadPost => ({ id, title: `Post ${id}`, state: null, files: names.map((name) => file(name)), topic });
const POSTS = [post('1', 'Labs', 'a.pdf', 'b.jpg'), post('2', 'Labs', 'c.pdf', 'a.pdf'), post('3', undefined, 'notes')];
const target: run.Target = { where: { account: '/u/1', id: 'C' }, title: 'Biology' };

it('lists each file once, under its topic, with its kind', () => {
  expect(itemsOf(POSTS).map(({ file: { name }, group, kind }) => [name, group, kind])).toEqual([
    ['a.pdf', 'Labs', 'PDF'], ['b.jpg', 'Labs', 'Images'], ['c.pdf', 'Labs', 'PDF'], ['notes', 'Post 3', 'Other'],
  ]);
  const doc = (kind: string): string => kindOfFile({ id: 'x', name: 'Plan v1.2 final', url: `https://docs.google.com/${kind}/d/x/edit` });
  expect([doc('document'), doc('spreadsheets'), doc('presentation')]).toEqual(['Word', 'Excel', 'PowerPoint']);
});

it('keeps the posts of the chosen files, and nothing else', () => {
  expect(chosenPosts(POSTS, new Set(['c.pdf'])).map(({ id, files }) => [id, files.length])).toEqual([['2', 1]]);
});

describe('the panel', () => {
  const clicks = new WeakMap<Element, EventListener[]>();
  const box = (): HTMLElement | null => document.querySelector('.cqd-picker');
  const part = <T extends HTMLElement>(name: string): T[] => [...document.querySelectorAll<T>(`.cqd-picker-${name}`)];
  const text = (name: string): string[] => part(name).map((el) => el.textContent ?? '');
  /** jsdom can not make the click of a person. */
  const press = async (el: Element, type = 'click'): Promise<Record<string, ReturnType<typeof vi.fn>>> => {
    const event = { isTrusted: true, button: 0, stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn(), preventDefault: vi.fn() };
    for (const listener of (clicks.get(el) ?? []).filter((l) => (l as unknown as { type: string }).type === type)) listener(event as never);
    await vi.advanceTimersByTimeAsync(0);
    return event as never;
  };
  let button: HTMLButtonElement;
  let split: HTMLElement;
  let found: (posts: ReadPost[]) => void;
  let finish: (posts: ReadPost[], isWhole?: boolean) => void;
  let asked: run.Target;
  let fail: (error: Error) => void;
  let signal: AbortSignal;
  const more = (): Element => split.children[1]!;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    vi.mocked(chrome.storage.local.get).mockImplementation(((_k: unknown, done?: (v: object) => void) => {
      const stored = { copyrightReminderAcknowledged: true };
      done?.(stored);
      return Promise.resolve(stored);
    }) as never);
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((_m: unknown, done?: (v: unknown) => void) => done?.(undefined)) as never);
    vi.spyOn(run, 'readTarget').mockImplementation((t, s, onFound) => {
      asked = t;
      signal = s;
      found = onFound;
      return new Promise((resolve, reject) => ([finish, fail] = [(posts, isWhole = true) => resolve({ posts, isWhole }), reject]));
    });
    vi.spyOn(run, 'addRun').mockImplementation(() => undefined);
    const listen = EventTarget.prototype.addEventListener;
    vi.spyOn(HTMLButtonElement.prototype, 'addEventListener').mockImplementation(function (this: HTMLButtonElement, type: string, listener: EventListenerOrEventListenerObject) {
      const own = ((event: Event) => (listener as EventListener)(event)) as EventListener & { type: string };
      own.type = type;
      clicks.set(this, [...(clicks.get(this) ?? []), own]);
      listen.call(this, type, listener);
    });
    button = createDownloadButton('post', { covers: 'page' });
    holdToChoose(button, () => target);
    split = withChevron(button, () => target);
    document.body.append(split);
  });
  afterEach(() => {
    closePicker();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows the files while the class is read, and downloads when it is complete', async () => {
    await press(more());
    expect(box()!.getAttribute('aria-label')).toBe('Choose files');
    expect(more().getAttribute('aria-expanded')).toBe('true');
    found([POSTS[0]!]);
    expect(text('count')).toEqual(['Scanning… 2 files']);
    expect(part<HTMLButtonElement>('go')[0]!.disabled).toBe(true);
    finish(POSTS);
    await vi.advanceTimersByTimeAsync(0);
    expect(text('chip')).toEqual(['4 files', 'PDF 2', 'Images 1', 'Other 1']);
    expect(text('group')).toEqual(['Labs3 / 3', 'Post 31 / 1']);
    expect([text('count'), text('go')]).toEqual([['4 of 4 files'], ['Download 4']]);
    await press(part('go')[0]!);
    expect(box()).toBeNull();
    expect(vi.mocked(run.addRun).mock.calls[0]![0]).toMatchObject({ title: 'Biology', posts: [{ id: '1' }, { id: '2' }, { id: '3' }] });
  });

  it('downloads only what is ticked, of the kind that shows', async () => {
    await press(more());
    found(POSTS);
    const tick = (name: string, at: number, on: boolean): void => {
      const input = part(name)[at]!.querySelector('input')!;
      input.checked = on;
      input.dispatchEvent(new Event('change'));
    };
    tick('file', 0, false);
    // The user took it out while the class was read: it stays out.
    finish(POSTS);
    await vi.advanceTimersByTimeAsync(0);
    expect(part('group')[0]!.querySelector('input')!.indeterminate).toBe(true);
    await press(part('chip')[1]!);
    expect(text('file')).toEqual(['a.pdf', 'c.pdf']);
    expect(text('count')).toEqual(['1 of 2 files']);
    tick('group', 0, false);
    expect(part<HTMLButtonElement>('go')[0]!.disabled).toBe(true);
    tick('group', 0, true);
    await press(part('go')[0]!);
    expect(vi.mocked(run.addRun).mock.calls[0]![0].posts!.flatMap(({ files }) => files.map(({ name }) => name))).toEqual(['a.pdf', 'c.pdf', 'a.pdf']);
  });

  it('closes with Escape, with its cross, with a press beside it, and with the chevron, and stops the read', async () => {
    const ways: Array<() => unknown> = [
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => press(part('close')[0]!),
      () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
      () => press(more()),
    ];
    for (const way of ways) {
      await press(more());
      expect(box()).not.toBeNull();
      await way();
      expect(box()).toBeNull();
      expect(signal.aborted).toBe(true);
      expect(more().getAttribute('aria-expanded')).toBe('false');
    }
    found(POSTS);
    expect(box()).toBeNull();
  });

  it('opens when the button is held, and that press downloads nothing', async () => {
    await press(button, 'pointerdown');
    await vi.advanceTimersByTimeAsync(300);
    await press(button, 'pointerup');
    await vi.advanceTimersByTimeAsync(1000);
    expect(box()).toBeNull();
    expect((await press(button)).stopImmediatePropagation).not.toHaveBeenCalled();
    await press(button, 'pointerdown');
    await vi.advanceTimersByTimeAsync(500);
    expect(box()).not.toBeNull();
    expect((await press(button, 'contextmenu')).preventDefault).toHaveBeenCalled();
    expect((await press(button)).stopImmediatePropagation).toHaveBeenCalled();
    closePicker();
    setDownloadButtonState(button, 'loading');
    await press(button, 'pointerdown');
    await vi.advanceTimersByTimeAsync(500);
    expect(box()).toBeNull();
  });

  it('says that there is nothing when the class can not be read', async () => {
    await press(more());
    fail(new Error('Classwork did not load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(text('count')).toEqual(['0 of 0 files']);
    expect(part<HTMLButtonElement>('go')[0]!.disabled).toBe(true);
    // An error is never "complete".
    expect(text('why')).toEqual(['Some posts did not load.']);
  });

  it('shows a bar and grey rows while it reads, and tells a screen reader the start and the end', async () => {
    await press(more());
    expect([part('bars')[0]!.hidden, part('ghost').length, text('said'), part('note')[0]!.hidden]).toEqual([false, 3, ['Scanning…'], true]);
    expect(part('count')[0]!.getAttribute('role')).toBeNull();
    found([POSTS[0]!]);
    expect([part('ghost').length, text('said')]).toEqual([0, ['Scanning…']]);
    finish(POSTS);
    await vi.advanceTimersByTimeAsync(0);
    expect([part('bars')[0]!.hidden, text('said')]).toEqual([true, ['4 files']]);
  });

  it('says when the list is not complete, lets the found part go, and scans again', async () => {
    await press(more());
    finish(POSTS, false);
    await vi.advanceTimersByTimeAsync(0);
    expect([text('why'), text('again'), part<HTMLButtonElement>('go')[0]!.disabled]).toEqual([['Some posts did not load.'], ['Scan again'], false]);
    await press(part('again')[0]!);
    expect(asked.again).toBe(true);
    expect(part<HTMLButtonElement>('go')[0]!.disabled).toBe(true);
    finish(POSTS);
    await vi.advanceTimersByTimeAsync(0);
    expect([text('why'), part('note')[0]!.hidden]).toEqual([[''], false]);
  });

  it('a script on the page can not open it', async () => {
    (more() as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(box()).toBeNull();
  });
});

it('asks the background for the words once for each language, and has English without an answer', async () => {
  const ask = vi.mocked(chrome.runtime.sendMessage);
  ask.mockImplementation(((_m: unknown, done?: (v: unknown) => void) => done?.({ chooseFiles: 'Dateien auswählen' })) as never);
  ask.mockClear();
  expect(await pageWords('de')).toEqual({ ...pickPageWords(ENGLISH), chooseFiles: 'Dateien auswählen' });
  await pageWords('de');
  expect(ask.mock.calls.map(([message]) => message)).toEqual([{ type: PAGE_WORDS, language: 'de' }]);
  ask.mockImplementation((() => {
    throw new Error('the extension was updated');
  }) as never);
  expect(await pageWords('fr')).toEqual(pickPageWords(ENGLISH));
});
