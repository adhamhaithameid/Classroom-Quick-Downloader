// filepath: extension/src/engines/known-files.ts
/**
 * KNOWN FILES: files of a post that are not on the page yet. A closed Classwork
 * row holds nothing until it is opened, so the class reader
 * (src/v2/render/page/class-reader.ts) reads the class in a hidden frame and
 * puts the files here. The engine adds them to the post, like the files of the
 * API: they count for "Download post", and get no button of their own.
 */
import { toDownloadUrlFrom } from '../core/acquire/download-url';
import { sanitizeFileName } from '../core/name/sanitize';
import { fileNameExtension } from '../core/name/verify';
import { validateDownloadUrl } from '../v2/decision/download-validator';
import { toCanonicalDriveId } from './canonical-id';
import type { FileNode } from './types';

export interface KnownFile {
  /** Drive file id. */
  id: string;
  url: string;
  name: string;
}

const byPost = new Map<string, KnownFile[]>();
const listeners = new Set<(postId: string) => void>();

export function setKnownFiles(postId: string, files: KnownFile[]): void {
  byPost.set(postId, files);
  if (files.length > 0) for (const tell of listeners) tell(postId);
}

/** The ids of the files of a post. Undefined: nobody read it yet. */
export const knownFileIds = (postId: string): string[] | undefined => byPost.get(postId)?.map(({ id }) => id);

export function onKnownFiles(listener: (postId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The known files of a post, in the shape of the engine. */
export function knownFileNodes(postId: string, element: HTMLElement): FileNode[] {
  return (byPost.get(postId) ?? []).flatMap((file): FileNode[] => {
    const downloadUrl = toDownloadUrlFrom(file.url, null);
    if (!validateDownloadUrl(downloadUrl).valid) return [];
    const name = sanitizeFileName(file.name) || 'Untitled';
    return [{ canonicalId: toCanonicalDriveId(file.id), name, ext: fileNameExtension(name) ?? '', downloadUrl, element, idSource: 'api-snapshot' }];
  });
}

export function clearKnownFiles(): void {
  byPost.clear();
}
