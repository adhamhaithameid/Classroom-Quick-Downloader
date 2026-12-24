/** What a download button tells the user, by eye and by screen reader. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setButtonStateV2 } from '../src/v2/render/button-state';
import { setUiTranslator } from '../src/v2/render/ui-text';
import { handleSingleDownloadClickV2, wireDownloadPath } from '../src/v2/render/download-controller';
import { createEventBus } from '../src/bus/event-bus';
import type { PageTopicMap } from '../src/contracts/topics';

const REASON = 'Your Google accounts do not have access to this file. Open it in Drive and request access.';

function makeButton(): HTMLButtonElement {
  document.body.innerHTML =
    '<button class="cqd-download-btn" data-cqd-name="essay.pdf"><span class="cqd-label"></span><span class="cqd-error-detail"></span></button>';
  return document.querySelector('button')!;
}
const label = (b: Element) => b.querySelector<HTMLElement>('.cqd-label')!;

afterEach(() => setUiTranslator(null));

describe('download button feedback', () => {
  it('shows the reason of a failure once, not as the label too', () => {
    const button = makeButton();
    setButtonStateV2(button, 'error', { message: REASON });
    expect(label(button).textContent).toBe('Error');
    expect(button.querySelector('.cqd-error-detail')?.textContent).toBe(REASON);
  });

  it('has an accessible name that follows the state', () => {
    const button = makeButton();
    setButtonStateV2(button, 'loading');
    expect(button.getAttribute('aria-label')).toBe('Downloading… essay.pdf');
    setButtonStateV2(button, 'error', { message: REASON });
    expect(button.getAttribute('aria-label')).toBe(`Error essay.pdf ${REASON}`);
    setButtonStateV2(button, 'idle');
    expect(button.getAttribute('aria-label')).toBe('Download essay.pdf');
  });

  it('offers Cancel in the language of the page', () => {
    setUiTranslator((key) => (key === 'cancel' ? 'Abbrechen' : key));
    const button = makeButton();
    setButtonStateV2(button, 'loading');
    expect(label(button).dataset.cqdCancel).toBe('Abbrechen');
  });
});

describe('a failed download', () => {
  const requests: string[] = [];
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;
  let off: () => void;
  beforeEach(() => {
    requests.length = 0;
    bus = createEventBus<PageTopicMap>();
    off = wireDownloadPath(bus, { sendMessage: vi.fn() });
    bus.subscribe('download:requested', ({ requestId }) => void requests.push(requestId));
  });
  afterEach(() => off());

  const click = (button: HTMLButtonElement) =>
    handleSingleDownloadClickV2(button, 'drive-1', 'https://drive.google.com/x', 'essay.pdf', 'pdf');
  const fail = (requestId: string) =>
    bus.publish('download:settled', { requestId, outcome: { status: 'failed', detail: REASON } });

  it('keeps its reason on screen for ten seconds', () => {
    const button = makeButton();
    fail(click(button)!);
    vi.advanceTimersByTime(9_000);
    expect(button.classList.contains('cqd-error')).toBe(true);
    vi.advanceTimersByTime(1_500);
    expect(button.classList.contains('cqd-idle')).toBe(true);
  });

  it('starts again on the next click, and the old reset does not stop it', () => {
    const button = makeButton();
    fail(click(button)!);
    expect(click(button)).not.toBeNull();
    expect(requests).toHaveLength(2);
    vi.advanceTimersByTime(12_000);
    expect(button.classList.contains('cqd-loading')).toBe(true);
  });
});
