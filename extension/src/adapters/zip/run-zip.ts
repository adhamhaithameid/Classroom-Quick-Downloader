// filepath: extension/src/adapters/zip/run-zip.ts
/**
 * RUN ZIP: one zip job from the first file to the saved archive. Chromium runs
 * it in the hidden page entrypoints/zip, because a service worker can not make
 * a blob address. Firefox runs it in its background page.
 */
import type { ZipJob, ZipProgress } from '../../contracts/zip';
import { packFiles } from './pack-files';

export interface ZipHost {
  extForMime(mime: string | undefined): string | undefined;
  report(job: ZipJob, progress: ZipProgress): void;
  /** Save this blob address as a file. Resolves when the browser has it. */
  save(job: ZipJob, url: string, filename: string): Promise<boolean>;
}

const running = new Map<string, AbortController>();

export const isZipRunning = (): boolean => running.size > 0;

export function stopZip(id: string): void {
  running.get(id)?.abort();
}

export async function runZip(job: ZipJob, host: ZipHost): Promise<void> {
  const controller = new AbortController();
  running.set(job.id, controller);
  const total = job.files.length;
  host.report(job, { state: 'running', done: 0, failed: 0, total });
  let end: ZipProgress = { state: 'failed' };
  try {
    const { done, failed } = await packFiles(job, {
      fetch: (input, init) => fetch(input, init),
      extForMime: host.extForMime,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => new Date(),
      onProgress: (d, f) => host.report(job, { state: 'running', done: d, failed: f, total }),
      onPart: async (blob, part, last) => {
        const url = URL.createObjectURL(blob);
        const name = part === 1 && last ? job.title : `${job.title} (${part})`;
        try {
          if (!(await host.save(job, url, `${name}.zip`))) throw new Error('the browser did not save the zip');
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      signal: controller.signal,
    });
    end = done > 0 ? { state: 'saved', done, failed, total } : { state: 'failed' };
  } catch {
    if (controller.signal.aborted) end = { state: 'cancelled' };
  } finally {
    running.delete(job.id);
    host.report(job, end);
  }
}
