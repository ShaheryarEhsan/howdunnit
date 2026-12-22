import { Buffer } from 'node:buffer';
import type { Readable } from 'node:stream';
import yauzl from 'yauzl';
import {
  MAX_ARCHIVE_INFLATED_BYTES,
  MAX_COMPRESSION_RATIO,
  MAX_XML_ENTRY_BYTES,
  MAX_ZIP_ENTRIES,
  RATIO_AFTER_BYTES,
  type ExtractSkip,
} from './result';

export interface OpenedArchive {
  files?: Map<string, string>;
  skip?: ExtractSkip;
}

const ALLOWED = [
  /^ppt\/slides\/slide\d+\.xml$/i,
  /^ppt\/notesSlides\/notesSlide\d+\.xml$/i,
  /^word\/document\.xml$/i,
  /^word\/footnotes\.xml$/i,
  /^xl\/workbook\.xml$/i,
  /^xl\/sharedStrings\.xml$/i,
  /^xl\/worksheets\/sheet\d+\.xml$/i,
  /^xl\/_rels\/workbook\.xml\.rels$/i,
  /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/i,
];

/** True when a ZIP entry name could escape the archive or name a device. */
export function isUnsafeZipName(name: string): boolean {
  if (name.includes('\0')) return true;
  if (name.startsWith('/') || name.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(name)) return true;
  return name
    .replaceAll('\\', '/')
    .split('/')
    .some((part) => part === '..');
}

const allowedPart = (name: string): boolean => ALLOWED.some((re) => re.test(name.replaceAll('\\', '/')));

function zipSkip(err: unknown): ExtractSkip {
  const message = err instanceof Error ? err.message.toLowerCase() : '';
  if (
    message.includes('invalid relative path') ||
    message.includes('absolute path') ||
    message.includes('invalid characters in filename')
  )
    return 'unsafe-archive';
  return 'corrupt';
}

function openZip(buf: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true, decodeStrings: true, validateEntrySizes: false }, (err, zip) => {
      if (err || !zip) reject(err ?? new Error('zip'));
      else resolve(zip);
    });
  });
}

function readStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) reject(err ?? new Error('stream'));
      else resolve(stream);
    });
  });
}

/** Inflate one entry while counting actual bytes. Header uncompressedSize is never trusted. */
async function inflateEntry(
  zip: yauzl.ZipFile,
  entry: yauzl.Entry,
  totals: { inflated: number },
): Promise<Buffer | ExtractSkip> {
  const stream = await readStream(zip, entry);
  const chunks: Buffer[] = [];
  let entryInflated = 0;
  for await (const piece of stream) {
    const buf = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
    entryInflated += buf.length;
    totals.inflated += buf.length;
    if (entryInflated > MAX_XML_ENTRY_BYTES || totals.inflated > MAX_ARCHIVE_INFLATED_BYTES) {
      stream.destroy();
      return 'unsafe-archive';
    }
    if (entryInflated >= RATIO_AFTER_BYTES) {
      const compressed = Math.max(1, entry.compressedSize);
      if (entryInflated / compressed > MAX_COMPRESSION_RATIO) {
        stream.destroy();
        return 'unsafe-archive';
      }
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Open an OOXML archive, reject zip-slip names, and inflate only the XML parts the extractors need.
 * Media, macros, OLE objects and unused parts are ignored.
 */
export async function openOoxml(buf: Buffer): Promise<OpenedArchive> {
  let zip: yauzl.ZipFile;
  try {
    zip = await openZip(buf);
  } catch (err) {
    return { skip: zipSkip(err) };
  }
  const files = new Map<string, string>();
  const totals = { inflated: 0 };
  let scanned = 0;
  let skip: ExtractSkip | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', (err) => {
        skip = zipSkip(err);
        resolve();
      });
      zip.on('end', resolve);
      zip.on('entry', (entry) => {
        void (async () => {
          try {
            if (skip) return;
            scanned++;
            if (scanned > MAX_ZIP_ENTRIES || isUnsafeZipName(entry.fileName)) {
              skip = 'unsafe-archive';
              zip.close();
              resolve();
              return;
            }
            if (allowedPart(entry.fileName)) {
              const inflated = await inflateEntry(zip, entry, totals);
              if (typeof inflated === 'string') {
                skip = inflated;
                zip.close();
                resolve();
                return;
              }
              files.set(entry.fileName.replaceAll('\\', '/'), inflated.toString('utf8'));
            }
            zip.readEntry();
          } catch (err) {
            reject(err);
          }
        })();
      });
      zip.readEntry();
    });
  } catch {
    try {
      zip.close();
    } catch {
      // The archive is already unusable.
    }
    return { skip: skip ?? zipSkip(undefined) };
  }
  if (skip) return { skip };
  return { files };
}
