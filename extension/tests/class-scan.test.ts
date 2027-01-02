/** One scan per class in the tab, the check against Classwork, and what the user is told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetClass, keepPosts, knownPosts } from '../src/v2/render/page/class-data';
import * as reader from '../src/v2/render/page/class-reader';
import { addRun, allRuns, cancelRun, readTarget, stopScans, type ClassRead, type Target } from '../src/v2/render/page/class-run';
import { installRunPanel, uninstallRunPanel } from '../src/v2/render/page/run-panel';

const file = (id: string): reader.ReadPost['files'][number] => ({ id, url: `https://drive.google.com/file/d/${id}/view`, name: `${id}.pdf` });
const post = (id: string, ...files: string[]): reader.ReadPost => ({ id, title: `Post ${id}`, state: null, files: files.map(file) });
const target: Target = { where: { account: '', id: 'A' }, title: 'Biology' };
const signal = (): AbortSignal => new AbortController().signal;
const nothing = (): void => undefined;

let work: ReturnType<typeof vi.fn<typeof reader.readClasswork>>;
let stream: ReturnType<typeof vi.fn<typeof reader.readStream>>;

const answerWork = (...posts: reader.ReadPost[]): void => {
  work.mockImplementation(async (_url, _signal, options) => {
    for (const { id } of posts) options?.seen?.add(id);
    const fresh = posts.filter(({ id }) => !options?.skip?.has(id));
    options?.onPosts?.(fresh);
    return { posts: fresh, unread: [], isWhole: true };
  });
};
const answerStream = (...posts: reader.ReadPost[]): void => {
  stream.mockImplementation(async () => ({ posts, isWhole: true }));
};

beforeEach(() => {
  vi.useFakeTimers();
  stopScans();
  sessionStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/c/A');
  work = vi.spyOn(reader, 'readClasswork') as never;
  stream = vi.spyOn(reader, 'readStream') as never;
  answerWork(post('1', 'a'));
  answerStream(post('1', 'a'), post('2', 'b'));
});
afterEach(async () => {
  for (const run of [...allRuns()]) cancelRun(run);
  uninstallRunPanel();
  await vi.advanceTimersByTimeAsync(10_000);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const files = (read: ClassRead): string[] => [...new Set(read.posts.flatMap((p) => p.files.map((f) => f.id)))];

describe('the check against Classwork', () => {
  it('is quiet when each row stands in the Stream', async () => {
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(true);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it('reads the Stream one more time when a row is not there, and takes what comes', async () => {
    answerWork(post('1', 'a'), post('9'));
    stream.mockResolvedValueOnce({ posts: [post('1', 'a')], isWhole: true }).mockResolvedValueOnce({ posts: [post('9', 'z')], isWhole: true });
    const read = await readTarget(target, signal(), nothing);
    expect([read.isWhole, files(read)]).toEqual([true, ['a', 'z']]);
  });

  // A teacher can hide Classwork from the Stream: "Classwork on the stream: Hide notifications".
  it('two whole reads of the Stream that agree are complete, and the list is kept', async () => {
    answerWork(post('1', 'a'), post('9'));
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(true);
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(true);
    expect([work.mock.calls.length, stream.mock.calls.length]).toEqual([1, 2]);
  });

  it('one more try, and then not complete when it brings more and is still short, or is not whole', async () => {
    answerWork(post('9'));
    stream.mockResolvedValueOnce({ posts: [post('1', 'a')], isWhole: true }).mockResolvedValueOnce({ posts: [post('1', 'a'), post('2', 'b')], isWhole: true });
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(false);
    expect(stream).toHaveBeenCalledTimes(2);
    stopScans();
    stream.mockResolvedValueOnce({ posts: [post('1', 'a')], isWhole: true }).mockResolvedValueOnce({ posts: [post('1', 'a')], isWhole: false });
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(false);
  });

  it('keeps the part that was read when the other one fails', async () => {
    stream.mockRejectedValue(new Error('the Stream did not load'));
    const read = await readTarget(target, signal(), nothing);
    expect([read.isWhole, files(read)]).toEqual([false, ['a']]);
    stopScans();
    forgetClass(target.where);
    work.mockRejectedValue(new Error('Classwork did not load'));
    answerStream(post('2', 'b'));
    const other = await readTarget(target, signal(), nothing);
    expect([other.isWhole, files(other)]).toEqual([false, ['b']]);
    stopScans();
    stream.mockRejectedValue(new Error('the Stream did not load'));
    await expect(readTarget(target, signal(), nothing)).rejects.toThrow('did not load');
  });
});

describe('one scan per class', () => {
  it('a second ask reads nothing, for 30 minutes', async () => {
    await readTarget(target, signal(), nothing);
    const again = await readTarget(target, signal(), nothing);
    expect(files(again)).toEqual(['a', 'b']);
    expect([work.mock.calls.length, stream.mock.calls.length]).toEqual([1, 1]);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    await readTarget(target, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it('close does not stop it, and the next ask joins it with what was found', async () => {
    let end: (read: reader.StreamRead) => void = nothing;
    let stopped: AbortSignal | undefined;
    stream.mockImplementation((_url, s, onPosts) => {
      stopped = s;
      onPosts!([post('2', 'b')]);
      return new Promise((resolve) => (end = resolve));
    });
    const closed = new AbortController();
    const first = readTarget(target, closed.signal, nothing);
    closed.abort();
    await expect(first).rejects.toThrow('cancelled');
    expect(stopped!.aborted).toBe(false);
    const found: number[] = [];
    const second = readTarget(target, signal(), (posts) => found.push(posts.length));
    expect(found).toHaveLength(1);
    end({ posts: [post('1', 'a'), post('2', 'b')], isWhole: true });
    expect(files(await second)).toEqual(['a', 'b']);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it('stops on a class change, unless a download waits for it', async () => {
    const signals: AbortSignal[] = [];
    stream.mockImplementation((_url, s) => {
      signals.push(s);
      return new Promise(nothing);
    });
    void readTarget(target, signal(), nothing).catch(nothing);
    void readTarget({ ...target, where: { account: '', id: 'B' } }, signal(), nothing, true).catch(nothing);
    stopScans('C');
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    stopScans();
    expect(signals[1]!.aborted).toBe(true);
  });

  it('reads again: after a part, on "Scan again", and when the page shows a post or file that is new', async () => {
    stream.mockResolvedValueOnce({ posts: [post('1', 'a')], isWhole: false });
    expect((await readTarget(target, signal(), nothing)).isWhole).toBe(false);
    await readTarget(target, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(2);

    await readTarget({ ...target, again: true }, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(3);
    expect([...work.mock.calls.at(-1)![2]!.skip!]).toEqual([]);

    const shown = (id: string, ...names: string[]): string => `<div data-stream-item-id="${id}">${names.map((n) => `<a href="https://drive.google.com/file/d/${n}/view"><div>${n}</div></a>`).join('')}</div>`;
    document.body.innerHTML = shown('1', 'a') + shown('2', 'b');
    await readTarget(target, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(3);
    document.body.innerHTML = shown('3');
    await readTarget(target, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(4);
    // A file that was added to a post: its row is read again.
    answerStream(post('1', 'a', 'new'), post('2', 'b'), post('3'));
    document.body.innerHTML = shown('1', 'a', 'new');
    await readTarget(target, signal(), nothing);
    expect(stream).toHaveBeenCalledTimes(5);
    expect([...work.mock.calls.at(-1)![2]!.skip!]).toEqual([]);
  });

  it('a topic is read again when its part of the page shows a new post', async () => {
    const shown = (id: string, name: string): string => `<div data-stream-item-id="${id}"><a href="https://drive.google.com/file/d/${name}/view"><div>${name}</div></a></div>`;
    const topic: Target = { ...target, topic: { id: 't1', name: 'Labs' } };
    history.replaceState(null, '', '/w/A/t/all');
    document.body.innerHTML = `<div role="region" data-topic-id="t1">${shown('1', 'a')}</div><div role="region" data-topic-id="t2">${shown('7', 'x')}</div>`;
    await readTarget(topic, signal(), nothing);
    await readTarget(topic, signal(), nothing);
    expect(work).toHaveBeenCalledTimes(1);
    document.querySelector('[data-topic-id="t1"]')!.insertAdjacentHTML('beforeend', shown('2', 'b'));
    answerWork(post('1', 'a'), post('2', 'b'));
    expect(files(await readTarget(topic, signal(), nothing))).toEqual(['a', 'b']);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('scans of closed lists do not pile up: one goes on', async () => {
    const signals: AbortSignal[] = [];
    work.mockImplementation((_url, s) => (signals.push(s), new Promise(nothing)));
    stream.mockImplementation(() => new Promise(nothing));
    for (const id of [undefined, 't1', 't2', 't3', 't4']) {
      const closed = new AbortController();
      void readTarget(id ? { ...target, topic: { id, name: id } } : target, closed.signal, nothing).catch(nothing);
      closed.abort();
    }
    expect(signals.map((s) => s.aborted)).toEqual([true, true, true, true, false]);
  });

  it('saves the rows of a large class at most every 2 s', () => {
    const save = vi.spyOn(Storage.prototype, 'setItem');
    const where = { account: '', id: 'big' };
    for (let i = 0; i < 6000; i += 20) keepPosts(where, Array.from({ length: 20 }, (_, k) => post(`${i + k}`, `x${i + k}`)));
    expect(knownPosts(where)).toHaveLength(6000);
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(knownPosts(where)).toHaveLength(6000);
  });
});

describe('the panel', () => {
  const panel = (): HTMLElement | null => document.querySelector('.cqd-run-panel');
  const part = (name: string): HTMLElement => panel()!.querySelector(`.cqd-run-panel-${name}`)!;
  beforeEach(() => {
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((_m: unknown, done?: (v: unknown) => void) => done?.(true)) as never);
    installRunPanel();
    document.body.innerHTML = '<aside><div id="cqd-page-download-box" style="max-width: 196px"></div></aside>';
  });
  const start = async (wanted: Target = target): Promise<void> => {
    addRun(wanted);
    await vi.advanceTimersByTimeAsync(10);
  };

  it('takes the place of "Download all", closed, and gives it back', async () => {
    await start();
    const box = document.getElementById('cqd-page-download-box')!;
    expect(panel()!.nextElementSibling).toBe(box);
    expect([panel()!.dataset.place, panel()!.dataset.open, panel()!.style.maxWidth, box.hasAttribute('data-cqd-replaced')]).toEqual(['column', 'false', '196px', true]);
    part('close').click();
    expect(panel()).toBeNull();
    expect(box.hasAttribute('data-cqd-replaced')).toBe(false);
  });

  it('stands in the corner on a page without the column, and for another class', async () => {
    history.replaceState(null, '', '/c/B');
    await start();
    expect([panel()!.dataset.place, panel()!.parentElement]).toEqual(['corner', document.body]);
    expect(document.querySelector('[data-cqd-replaced]')).toBeNull();
  });

  it('has a cross on each job that waits', async () => {
    work.mockImplementation(() => new Promise(nothing));
    await start();
    await start({ ...target, topic: { id: 't1', name: 'Labs' } });
    await start({ ...target, topic: { id: 't2', name: 'Lectures' } });
    expect(part('fold').hidden).toBe(false);
    const jobs = (): string[] => [...panel()!.querySelectorAll('.cqd-run-panel-job')].map((el) => el.textContent!);
    expect(jobs()).toEqual(['Waiting… Labs', 'Waiting… Lectures']);
    panel()!.querySelector<HTMLButtonElement>('.cqd-run-panel-drop-job')!.click();
    expect(jobs()).toEqual(['Waiting… Lectures']);
    expect(allRuns().find((run) => run.topic?.id === 't1')!.step).toBe('cancelled');
  });

  const partial = (): void => {
    stream.mockResolvedValue({ posts: [post('1', 'a')], isWhole: false });
  };

  it('does not hide "Download all" with the job of another class', async () => {
    partial();
    // The background does not take the first class: it ends with its panel there.
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((m: { title?: string }, done?: (v: unknown) => void) => done?.(m.title !== 'Biology')) as never);
    await start();
    await start({ where: { account: '', id: 'B' }, title: 'Chemistry' });
    expect(part('title').textContent).toBe('Chemistry');
    expect([panel()!.dataset.place, document.querySelector('[data-cqd-replaced]')]).toEqual(['corner', null]);
  });

  it('says that a scan waits while the tab is behind', async () => {
    work.mockImplementation(() => new Promise(nothing));
    await start();
    expect(part('step').textContent).toBe('Scanning…');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(part('step').textContent).toBe('Waiting…');
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(part('step').textContent).toBe('Scanning…');
  });

  it('says during the download that the class was not read in full', async () => {
    partial();
    await start();
    expect([allRuns()[0]!.step, part('why').textContent, part('again').hidden]).toEqual(['downloading', 'Some posts did not load.', true]);
  });

  it('a class that was not read in full stays until it is closed, and offers a new read', async () => {
    partial();
    // The background does not take the job: the run ends here.
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((_m: unknown, done?: (v: unknown) => void) => done?.(false)) as never);
    await start();
    const { id } = allRuns()[0]!;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([part('why').textContent, part('again').textContent, part('note').hidden]).toEqual(['Some posts did not load.', 'Scan again', false]);
    answerStream(post('1', 'a'));
    part('again').click();
    await vi.advanceTimersByTimeAsync(10);
    expect(allRuns()).toHaveLength(1);
    expect(allRuns()[0]!.id).not.toBe(id);
    expect(part('note').hidden).toBe(true);
  });
});
