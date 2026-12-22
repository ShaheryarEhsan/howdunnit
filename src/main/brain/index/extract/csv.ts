import type { ExtractedChunk } from './limits';

const ROWS_PER_CHUNK = 40;

/** Parse a CSV or TSV line, honouring quotes. */
export function parseDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Split a CSV/TSV document into records, keeping newlines that sit inside quotes. */
export function parseDelimitedRecords(text: string, delimiter: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length > 0) {
    row.push(cur);
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

function rowText(headers: string[], cells: string[]): string {
  return headers.map((h, i) => `${h}: ${cells[i] ?? ''}`).join('; ');
}

/** Readable row-batched chunks. Locators are `sheet:<filename>:<first>-<last>` with 1-based data rows. */
export function extractCsv(text: string, filename: string, delimiter: string): ExtractedChunk[] {
  const records = parseDelimitedRecords(text, delimiter);
  if (records.length === 0) return [];
  const headers = (records[0] ?? []).map((h) => h.trim() || 'column');
  const rows = records.slice(1);
  if (rows.length === 0) {
    return [{ locator: `sheet:${filename}:0-0`, text: headers.join(', ') }];
  }
  const chunks: ExtractedChunk[] = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_CHUNK) {
    const slice = rows.slice(start, start + ROWS_PER_CHUNK);
    const first = start + 1;
    const last = start + slice.length;
    const body = [headers.join(', '), ...slice.map((cells, i) => `row ${first + i}: ${rowText(headers, cells)}`)].join(
      '\n',
    );
    chunks.push({ locator: `sheet:${filename}:${first}-${last}`, text: body });
  }
  return chunks;
}
