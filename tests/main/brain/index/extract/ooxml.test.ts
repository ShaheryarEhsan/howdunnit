import { describe, expect, it } from 'vitest';
import { extractDocx } from '../../../../../src/main/brain/index/extract/docx';
import { extractPptx } from '../../../../../src/main/brain/index/extract/pptx';
import { extractXlsx } from '../../../../../src/main/brain/index/extract/xlsx';
import { docxBuffer, pptxBuffer, xlsxBuffer } from '../../../../helpers/ooxml-fixture';

describe('OOXML extractors', () => {
  it('reads pptx slides and speaker notes with slide locators', async () => {
    const result = await extractPptx(pptxBuffer({ slides: ['Opening claim'], notes: ['Say the sample size'] }));
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.some((c) => c.locator === 'slide:1' && c.text.includes('Opening claim'))).toBe(true);
    expect(result.chunks?.some((c) => c.locator === 'slide:1:notes' && c.text.includes('sample size'))).toBe(true);
  });

  it('reads docx headings, paragraphs, tables and footnotes with sec locators', async () => {
    const result = await extractDocx(
      docxBuffer({
        heading: 'Methods',
        paragraphs: ['We counted the rows.'],
        table: [
          ['name', 'n'],
          ['alpha', '2'],
        ],
        footnote: 'Counted twice.',
      }),
    );
    expect(result.skip).toBeUndefined();
    const text = result.chunks?.map((c) => c.text).join('\n') ?? '';
    expect(result.chunks?.some((c) => c.locator === 'sec:Methods')).toBe(true);
    expect(text).toContain('We counted the rows.');
    expect(text).toContain('alpha');
    expect(text).toContain('Counted twice.');
  });

  it('reads xlsx sheet names, shared strings and rows with sheet locators', async () => {
    const result = await extractXlsx(
      xlsxBuffer({
        sheetName: 'Counts',
        rows: [
          ['item', 'n'],
          ['pear', '4'],
        ],
      }),
    );
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.[0]?.locator).toMatch(/^sheet:Counts:\d+-\d+$/);
    expect(result.chunks?.[0]?.text).toContain('pear');
  });
});
