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

  it('pairs xlsx sheet names through workbook relationships, not sheet file order', async () => {
    const { xlsxReorderedSheets } = await import('../../../../helpers/ooxml-fixture');
    const result = await extractXlsx(xlsxReorderedSheets());
    expect(result.skip).toBeUndefined();
    const revenue = result.chunks?.find((c) => c.locator.startsWith('sheet:Revenue:'));
    const costs = result.chunks?.find((c) => c.locator.startsWith('sheet:Costs:'));
    expect(revenue?.text).toContain('income');
    expect(costs?.text).toContain('rent');
    expect(revenue?.text).not.toContain('rent');
    expect(costs?.text).not.toContain('income');
  });

  it('does not attach another slide’s notes when a slide rels part has no notesSlide', async () => {
    const { pptxRelsWithoutNotes } = await import('../../../../helpers/ooxml-fixture');
    const result = await extractPptx(pptxRelsWithoutNotes());
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.some((c) => c.locator === 'slide:1:notes')).toBe(false);
    expect(result.chunks?.some((c) => c.locator === 'slide:2:notes' && c.text.includes('notes for slide two'))).toBe(
      true,
    );
  });

  it('pairs pptx speaker notes through each slide relationship, not notes numbering', async () => {
    const { pptxMismatchedNotes } = await import('../../../../helpers/ooxml-fixture');
    const result = await extractPptx(pptxMismatchedNotes());
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.some((c) => c.locator === 'slide:1:notes' && c.text.includes('notes for slide one'))).toBe(
      true,
    );
    expect(result.chunks?.some((c) => c.locator === 'slide:2:notes' && c.text.includes('notes for slide two'))).toBe(
      true,
    );
  });

  it('keeps a tab and a line break between neighbouring docx words', async () => {
    const { docxWithTabAndBreak } = await import('../../../../helpers/ooxml-fixture');
    const result = await extractDocx(docxWithTabAndBreak());
    const text = result.chunks?.map((c) => c.text).join('\n') ?? '';
    expect(text).toMatch(/left[\t ]right/);
    expect(text).toMatch(/above\nbelow/);
    expect(text).not.toContain('leftright');
    expect(text).not.toContain('abovebelow');
  });

  it('keeps a tab and a line break once inside a docx table cell', async () => {
    const { docxWithTabAndBreakInCell } = await import('../../../../helpers/ooxml-fixture');
    const result = await extractDocx(docxWithTabAndBreakInCell());
    const text = result.chunks?.map((c) => c.text).join('\n') ?? '';
    expect(text).toMatch(/left\tright/);
    expect(text).toMatch(/above/);
    expect(text).toMatch(/below/);
    expect(text.split('left\tright').length - 1).toBe(1);
    expect(text).not.toMatch(/left\t\tright/);
    expect(text).not.toContain('leftright');
    expect(text).not.toContain('abovebelow');
  });
});
