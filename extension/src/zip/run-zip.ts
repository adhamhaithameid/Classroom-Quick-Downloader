// filepath: extension/src/zip/run-zip.ts
/**
 * RUN ZIP: one zip job from the first file to the saved archive. Chromium runs
 * it in the hidden page entrypoints/zip, because a service worker can not make
 * a blob address. Firefox runs it in its background page.
 */
import type { FileMark, ZipJob, ZipProgress } from '../contracts/zip';
import { toPortableFileName } from '../core/name/sanitize';
import { packFiles } from './pack-files';

export interface ZipHost {
  report(job: ZipJob, progress: ZipProgress): void;
  /** Save this address as a file in the download folder. True when it is there. */
  save(url: string, path: string): Promise<boolean>;
  /**
   * Firefox for Android: takes the zip itself, and saves nothing beside it.
   * Our security policy does not let us read a blob address again.
   */
  saveZip?(zip: Blob, path: string): Promise<boolean>;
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
  const report = (step: 'download' | 'zip', files: string): void => {
    const count = (mark: FileMark): number => files.split(mark).length - 1;
    host.report(job, { state: 'running', step, done: count('+'), failed: count('!') + count('L'), total, files });
  };
  report('download', '.'.repeat(total));
  let end: ZipProgress = { state: 'failed' };
  try {
    const { done, failed } = await packFiles(job, {
      fetch: (input, init) => fetch(input, init),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => new Date(),
      onProgress: report,
      onPart: async (blob, part, last) => {
        const name = `${part === 1 && last ? title : `${title} (${part})`}.zip`;
        const refused = new Error('the browser did not save the zip');
        if (host.saveZip) {
          if (!(await host.saveZip(blob, name))) throw refused;
          return;
        }
        const url = URL.createObjectURL(blob);
        try {
          if (!(await host.save(url, name))) throw refused;
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      saveBeside: host.saveZip ? null : (url, path) => host.save(url, `${title}/${path}`),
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
