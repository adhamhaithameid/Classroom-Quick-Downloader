// filepath: extension/src/core/zip/zip.ts
/**
 * ZIP: the byte layout of a zip file whose entries are stored, not compressed.
 * Class files are PDF, Office, image and video files: they are compressed
 * already. Classic zip only, so one archive stays under 4 GB (the caller
 * starts a new one before that). Pure: bytes in, bytes out.
 */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/** Feed one more piece of a file. Start with 0. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let c = ~previous;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

export interface ZipEntry {
  path: string;
  crc: number;
  size: number;
  at: Date;
  /** Bytes in the archive before this entry. */
  offset: number;
}

/** Names are UTF-8: Arabic, Chinese and every other script stay readable. */
const UTF8_NAMES = 0x0800;
const VERSION = 20;

function dosTime(at: Date): { time: number; date: number } {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((Math.max(at.getFullYear(), 1980) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

/** Each field is [size in bytes, value], little endian. */
function record(fields: Array<[2 | 4, number]>, tail: Uint8Array = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const length = fields.reduce((sum, [size]) => sum + size, 0);
  const bytes = new Uint8Array(length + tail.length);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  bytes.set(tail, length);
  return bytes;
}

/** Stands before the bytes of a file. */
export function localHeader(entry: Omit<ZipEntry, 'offset'>): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(entry.path);
  const { time, date } = dosTime(entry.at);
  return record(
    [[4, 0x04034b50], [2, VERSION], [2, UTF8_NAMES], [2, 0], [2, time], [2, date], [4, entry.crc], [4, entry.size], [4, entry.size], [2, name.length], [2, 0]],
    name,
  );
}

/** The list of files at the end of the archive. */
export function directory(entries: readonly ZipEntry[], offset: number): Uint8Array<ArrayBuffer>[] {
  const records = entries.map((entry) => {
    const name = new TextEncoder().encode(entry.path);
    const { time, date } = dosTime(entry.at);
    return record(
      [[4, 0x02014b50], [2, VERSION], [2, VERSION], [2, UTF8_NAMES], [2, 0], [2, time], [2, date], [4, entry.crc], [4, entry.size], [4, entry.size], [2, name.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, entry.offset]],
      name,
    );
  });
  const size = records.reduce((sum, bytes) => sum + bytes.length, 0);
  return [...records, record([[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, offset], [2, 0]])];
}

/** "a/b.pdf", then "a/b (2).pdf": two files never get one path. */
export function uniquePath(path: string, used: Set<string>): string {
  const dot = path.lastIndexOf('.');
  const cut = dot > path.lastIndexOf('/') + 1 ? dot : path.length;
  let candidate = path;
  // Windows and macOS see "A.pdf" and "a.pdf" as one file.
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${path.slice(0, cut)} (${n})${path.slice(cut)}`;
  used.add(candidate.toLowerCase());
  return candidate;
}
