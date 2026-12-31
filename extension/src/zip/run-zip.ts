// filepath: extension/src/zip/run-zip.ts
/**
 * RUN ZIP: one zip job from the first file to the saved archive. Chromium runs
 * it in the hidden page entrypoints/zip, because a service worker can not make
 * a blob address. Firefox runs it in its background page.
 */
import type { ZipJob, ZipProgress } from '../contracts/zip';
import { toPortableFileName } from '../core/name/sanitize';
import { packFiles } from './pack-files';

export interface ZipHost {
  report(job: ZipJob, progress: ZipProgress): void;
  /** Save this address as a file in the download folder. True when it is there. */
  save(url: string, path: string): Promise<boolean>;
}

const running = new Map<string, AbortController>();

export const isZipRunning = (): boolean => running.size > 0;

export function stopZip(id: string): void {
  running.get(id)?.abort();
}

export async function runZip(job: ZipJob, host: ZipHost): Promise<void> {
  const controller = new AbortController();
  running.set(job.id, controller);
  const title = toPortableFileName(job.title.replace(/[/\\:]/g, ' '));
  const total = job.files.length;
  host.report(job, { state: 'running', done: 0, failed: 0, total });
  let end: ZipProgress = { state: 'failed' };
  try {
    const { done, failed } = await packFiles(job, {
      fetch: (input, init) => fetch(input, init),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => new Date(),
      onProgress: (d, f) => host.report(job, { state: 'running', done: d, failed: f, total }),
      onPart: async (blob, part, last) => {
        const url = URL.createObjectURL(blob);
        const name = part === 1 && last ? title : `${title} (${part})`;
        try {
          if (!(await host.save(url, `${name}.zip`))) throw new Error('the browser did not save the zip');
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      saveBeside: (url, path) => host.save(url, `${title}/${path}`),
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
