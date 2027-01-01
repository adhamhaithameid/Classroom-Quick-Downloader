// filepath: extension/src/ui/file-types.ts
/** The kinds of files, for the history and for choosing files: one name and one color for each. */
export interface FileKind {
  name: string;
  /** Up to four letters, for the small tile. */
  short: string;
  /** White text on it is 4.5:1 or more. */
  color: string;
}

const PDF: FileKind = { name: 'PDF', short: 'PDF', color: '#c0392b' };
const SLIDES: FileKind = { name: 'PowerPoint', short: 'PPT', color: '#b8500a' };
const TEXT: FileKind = { name: 'Word', short: 'DOC', color: '#2563b8' };
const SHEET: FileKind = { name: 'Excel', short: 'XLS', color: '#1f7a3a' };
/** Its name is a word, so the page translates it. */
export const IMAGES: FileKind = { name: 'Images', short: 'IMG', color: '#7c3aed' };
const KINDS: Readonly<Record<string, FileKind>> = {
  ...Object.fromEntries(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'svg', 'bmp'].map((ext) => [ext, IMAGES])),
  pdf: PDF, ppt: SLIDES, pptx: SLIDES, doc: TEXT, docx: TEXT, xls: SHEET, xlsx: SHEET };
/** For every other type, in the order they come. */
const MORE_COLORS = ['#4b56c9', '#0e7490', '#a21caf', '#92600a'];
export const OTHER: FileKind = { name: 'Other', short: 'FILE', color: '#5f6872' };

export function kindOf(extension: string | undefined): FileKind {
  const ext = (extension ?? '').toLowerCase().replace(/^\./, '');
  if (!/^[a-z0-9]{1,8}$/.test(ext) || ext === 'unknown') return OTHER;
  return KINDS[ext] ?? { ...OTHER, name: ext.toUpperCase(), short: ext.slice(0, 4).toUpperCase() };
}

export interface Share extends FileKind {
  count: number;
}

/** The ring shows this many kinds, and the rest as "Other". */
const SHOWN = 4;

/**
 * The parts of the ring. They add up to `total`, the number that the level uses:
 * the types are counted since a later version, so older files are "Other".
 */
export function sharesOf(byType: Readonly<Record<string, number>>, total: number): Share[] {
  const counts = new Map<string, Share>();
  for (const [type, count] of Object.entries(byType)) {
    if (!(count > 0)) continue;
    const kind = kindOf(type);
    counts.set(kind.name, { ...kind, count: (counts.get(kind.name)?.count ?? 0) + count });
  }
  const sorted = [...counts.values()].filter(({ name }) => name !== OTHER.name).sort((a, b) => b.count - a.count);
  let extra = 0;
  const shown = sorted.slice(0, SHOWN).map((share) => (share.color === OTHER.color ? { ...share, color: MORE_COLORS[extra++]! } : share));
  const rest = total - shown.reduce((sum, { count }) => sum + count, 0);
  return rest > 0 ? [...shown, { ...OTHER, count: rest }] : shown;
}
