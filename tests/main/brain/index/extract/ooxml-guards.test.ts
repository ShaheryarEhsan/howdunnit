import { describe, expect, it } from 'vitest';
import { extractDocx } from '../../../../../src/main/brain/index/extract/docx';
import { isUnsafeZipName, openOoxml } from '../../../../../src/main/brain/index/extract/ooxml-zip';
import { parseXml } from '../../../../../src/main/brain/index/extract/xml-stream';
import { ooxmlWithDoctype } from '../../../../helpers/ooxml-fixture';
import { zipBuffer } from '../../../../helpers/zip-fixture';
import {
  MAX_ARCHIVE_INFLATED_BYTES,
  MAX_XML_DEPTH,
  MAX_XML_ENTRY_BYTES,
  MAX_ZIP_ENTRIES,
} from '../../../../../src/main/brain/index/extract/result';

const documentXml = (body: string): string =>
  `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;

describe('T39 guards in isolation', () => {
  it('rejects one XML entry that inflates past 5 MiB', async () => {
    const opened = await openOoxml(
      zipBuffer([{ name: 'word/document.xml', data: Buffer.alloc(MAX_XML_ENTRY_BYTES + 1, 0x61), deflate: false }]),
    );
    expect(opened.skip).toBe('unsafe-archive');
  });

  it('rejects an archive whose inflated XML parts together exceed 20 MiB', async () => {
    const piece = Math.floor(MAX_ARCHIVE_INFLATED_BYTES / 5) + 1;
    expect(piece).toBeLessThan(MAX_XML_ENTRY_BYTES);
    const opened = await openOoxml(
      zipBuffer(
        [1, 2, 3, 4, 5].map((n) => ({
          name: `xl/worksheets/sheet${n}.xml`,
          data: Buffer.alloc(piece, 0x62),
          deflate: false,
        })),
      ),
    );
    expect(opened.skip).toBe('unsafe-archive');
  });

  it('rejects a small zip bomb whose compression ratio exceeds 100:1', async () => {
    const inflated = 200 * 1024;
    expect(inflated).toBeLessThan(MAX_XML_ENTRY_BYTES);
    const opened = await openOoxml(zipBuffer([{ name: 'word/document.xml', data: Buffer.alloc(inflated, 0x61) }]));
    expect(opened.skip).toBe('unsafe-archive');
  });

  it('rejects an archive with more than 500 entries', async () => {
    const entries = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => ({
      name: `pad/${i}.txt`,
      data: 'x',
    }));
    const opened = await openOoxml(zipBuffer(entries));
    expect(opened.skip).toBe('unsafe-archive');
  });

  it('rejects XML nested deeper than 64 elements', () => {
    const xml = `${'<a>'.repeat(MAX_XML_DEPTH + 1)}x${'</a>'.repeat(MAX_XML_DEPTH + 1)}`;
    expect(parseXml(xml, {}).skip).toBe('unsafe-archive');
  });

  it('halts XML parsing on a DOCTYPE instead of continuing through later tags', () => {
    const seen: string[] = [];
    const result = parseXml(`<!DOCTYPE foo [<!ENTITY x "y">]><root><child/></root>`, {
      open(name) {
        seen.push(name);
      },
    });
    expect(result.skip).toBe('unsafe-archive');
    expect(seen).toEqual([]);
  });
});

describe('isUnsafeZipName', () => {
  it('rejects parent-directory segments, absolute paths, drive letters and NUL', () => {
    expect(isUnsafeZipName('../evil.xml')).toBe(true);
    expect(isUnsafeZipName('foo/../../evil.xml')).toBe(true);
    expect(isUnsafeZipName('/abs.xml')).toBe(true);
    expect(isUnsafeZipName('\\abs.xml')).toBe(true);
    expect(isUnsafeZipName('C:/windows.xml')).toBe(true);
    expect(isUnsafeZipName('foo/\0bar.xml')).toBe(true);
  });

  it('rejects an archive whose entry name yauzl accepts and isUnsafeZipName rejects', async () => {
    const opened = await openOoxml(
      zipBuffer([
        { name: 'word/doc\0.xml', data: '<x/>' },
        { name: 'word/document.xml', data: documentXml('<w:p><w:r><w:t>Safe</w:t></w:r></w:p>') },
      ]),
    );
    expect(opened.skip).toBe('unsafe-archive');
  });

  it('allows a file name that merely contains two dots', () => {
    expect(isUnsafeZipName('foo/..bar.xml')).toBe(false);
    expect(isUnsafeZipName('word/document.xml')).toBe(false);
  });
});

describe('doctype abort still marks the document unsafe', () => {
  it('does not extract text from a document that carries a DOCTYPE', async () => {
    const result = await extractDocx(ooxmlWithDoctype());
    expect(result.skip).toBe('unsafe-archive');
    expect(result.chunks).toBeUndefined();
  });
});
