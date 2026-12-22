import { describe, expect, it } from 'vitest';
import { extractCsv } from '../../../../../src/main/brain/index/extract/csv';

describe('csv extractor', () => {
  it('parses headers and rows into sheet locators', () => {
    const chunks = extractCsv('name,qty\napple,2\npear,3\n', 'stock.csv', ',');
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0]?.locator).toMatch(/^sheet:stock\.csv:\d+-\d+$/);
    expect(chunks[0]?.text).toContain('name');
    expect(chunks[0]?.text).toContain('apple');
  });

  it('parses tsv the same way', () => {
    const chunks = extractCsv('name\tqty\napple\t2\n', 'stock.tsv', '\t');
    expect(chunks[0]?.locator).toMatch(/^sheet:stock\.tsv:/);
    expect(chunks[0]?.text).toContain('apple');
  });

  it('keeps a quoted field that contains a newline in one row', () => {
    const chunks = extractCsv('name,note\n"apple","line one\nline two"\npear,ok\n', 'stock.csv', ',');
    const text = chunks.map((c) => c.text).join('\n');
    expect(text).toContain('line one');
    expect(text).toContain('line two');
    expect(text).toMatch(/row 1:.*apple/);
    expect(text).toMatch(/row 2:.*pear/);
  });

  it('is deterministic', () => {
    const text = 'a,b\n1,2\n3,4\n';
    expect(extractCsv(text, 'n.csv', ',')).toEqual(extractCsv(text, 'n.csv', ','));
  });

  it('does not let a blank line shift later row locators', () => {
    const chunks = extractCsv('name,n\napple,1\n\npear,2\n', 'stock.csv', ',');
    expect(chunks[0]?.locator).toBe('sheet:stock.csv:1-2');
    expect(chunks[0]?.text).toMatch(/row 1:.*apple/);
    expect(chunks[0]?.text).toMatch(/row 2:.*pear/);
    expect(chunks[0]?.text).not.toMatch(/row 3:/);
  });
});
