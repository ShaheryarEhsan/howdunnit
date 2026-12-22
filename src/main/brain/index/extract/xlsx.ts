import { capExtracted, type ExtractedChunk } from './limits';
import { openOoxml } from './ooxml-zip';
import type { ExtractResult } from './result';
import { localName, parseXml } from './xml-stream';
import { parseRelationships, resolveTarget } from './ooxml-rels';

const ROWS_PER_CHUNK = 40;

function sheetNames(xml: string): { sheets: Array<{ name: string; rid: string }>; skip?: ExtractResult['skip'] } {
  const sheets: Array<{ name: string; rid: string }> = [];
  const parsed = parseXml(xml, {
    open(name, attrs) {
      if (localName(name) === 'sheet')
        sheets.push({
          name: attrs.name ?? `Sheet${sheets.length + 1}`,
          rid: attrs['r:id'] ?? attrs.id ?? '',
        });
    },
  });
  return { sheets, skip: parsed.skip };
}

function sharedStrings(xml: string): { strings: string[]; skip?: ExtractResult['skip'] } {
  const strings: string[] = [];
  let current = '';
  let inT = false;
  const parsed = parseXml(xml, {
    open(name) {
      if (localName(name) === 'si') current = '';
      if (localName(name) === 't') inT = true;
    },
    close(name) {
      if (localName(name) === 't') inT = false;
      if (localName(name) === 'si') strings.push(current);
    },
    text(text) {
      if (inT) current += text;
    },
  });
  return { strings, skip: parsed.skip };
}

function sheetRows(xml: string, strings: string[]): { rows: string[][]; skip?: ExtractResult['skip'] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let cellType = '';
  let inV = false;
  let inT = false;
  const parsed = parseXml(xml, {
    open(name, attrs) {
      const local = localName(name);
      if (local === 'row') row = [];
      if (local === 'c') {
        cell = '';
        cellType = attrs.t ?? '';
      }
      if (local === 'v') inV = true;
      if (local === 't') inT = true;
    },
    close(name) {
      const local = localName(name);
      if (local === 'v') inV = false;
      if (local === 't') inT = false;
      if (local === 'c') {
        const value = cellType === 's' ? (strings[Number(cell)] ?? cell) : cell;
        row.push(value);
      }
      if (local === 'row') rows.push(row);
    },
    text(text) {
      if (inV || inT) cell += text;
    },
  });
  return { rows, skip: parsed.skip };
}

function batch(name: string, rows: string[][]): ExtractedChunk[] {
  if (rows.length === 0) return [];
  const header = rows[0] ?? [];
  const data = rows.slice(1);
  if (data.length === 0) return [{ locator: `sheet:${name}:0-0`, text: header.join(', ') }];
  const chunks: ExtractedChunk[] = [];
  for (let start = 0; start < data.length; start += ROWS_PER_CHUNK) {
    const slice = data.slice(start, start + ROWS_PER_CHUNK);
    const first = start + 1;
    const last = start + slice.length;
    const body = [
      header.join(', '),
      ...slice.map((r, i) => `row ${first + i}: ${header.map((h, c) => `${h}: ${r[c] ?? ''}`).join('; ')}`),
    ].join('\n');
    chunks.push({ locator: `sheet:${name}:${first}-${last}`, text: body });
  }
  return chunks;
}

/** Read workbook sheets, shared strings and rows. Locators are `sheet:<name>:<r0>-<r1>`. */
export async function extractXlsx(buf: Buffer): Promise<ExtractResult> {
  try {
    const opened = await openOoxml(buf);
    if (opened.skip) return { skip: opened.skip };
    const files = opened.files ?? new Map();
    const workbook = files.get('xl/workbook.xml');
    if (!workbook) return { skip: 'corrupt' };
    const names = sheetNames(workbook);
    if (names.skip) return { skip: names.skip };
    const shared = files.get('xl/sharedStrings.xml');
    const strings = shared ? sharedStrings(shared) : { strings: [] as string[] };
    if (strings.skip) return { skip: strings.skip };
    const chunks: ExtractedChunk[] = [];
    const relsXml = files.get('xl/_rels/workbook.xml.rels');
    const rels = relsXml ? parseRelationships(relsXml) : { rels: [] };
    if (rels.skip) return { skip: rels.skip };
    const byId = new Map(rels.rels.filter((r) => !r.external).map((r) => [r.id, r.target]));
    const ordered = [...files.keys()]
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    names.sheets.forEach((sheet, i) => {
      const target = sheet.rid ? byId.get(sheet.rid) : undefined;
      const path = target ? resolveTarget('xl', target) : ordered[i];
      if (!path) return;
      const parsed = sheetRows(files.get(path) ?? '', strings.strings);
      if (parsed.skip) throw Object.assign(new Error('skip'), { skip: parsed.skip });
      chunks.push(...batch(sheet.name, parsed.rows));
    });
    return { chunks: capExtracted(chunks) };
  } catch (err) {
    const skip = (err as { skip?: ExtractResult['skip'] }).skip;
    return { skip: skip ?? 'corrupt' };
  }
}
