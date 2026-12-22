import { describe, expect, it } from 'vitest';
import { extractCorpusFile } from '../../../../../src/main/brain/index/extract';
import { extractCsv } from '../../../../../src/main/brain/index/extract/csv';

describe('CSV locators across platforms and line endings', () => {
  it('uses the file basename for a POSIX relative path', () => {
    const chunks = extractCorpusFile('tables/table.csv', 'name,n\nrow,1\n');
    expect(chunks[0]?.locator.startsWith('sheet:table.csv:')).toBe(true);
  });

  it('uses the file basename for a Windows-style relative path', () => {
    const chunks = extractCorpusFile('tables\\table.csv', 'name,n\nrow,1\n');
    expect(chunks[0]?.locator.startsWith('sheet:table.csv:')).toBe(true);
    expect(chunks[0]?.locator.includes('\\')).toBe(false);
  });

  it('parses CRLF line endings into the same rows as LF', () => {
    const lf = extractCsv('name,n\nrow,1\npear,2\n', 'table.csv', ',');
    const crlf = extractCsv('name,n\r\nrow,1\r\npear,2\r\n', 'table.csv', ',');
    expect(crlf).toEqual(lf);
    expect(crlf[0]?.locator.startsWith('sheet:table.csv:')).toBe(true);
    expect(crlf[0]?.text).toContain('pear');
  });
});
