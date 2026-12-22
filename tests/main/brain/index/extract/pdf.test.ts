import { describe, expect, it } from 'vitest';
import { extractPdf } from '../../../../../src/main/brain/index/extract/pdf';
import { pdfEncrypted, pdfImageOnly, pdfWithText } from '../../../../helpers/pdf-fixture';

describe('PDF extractor', () => {
  it('emits one chunk per page with page locators', async () => {
    const result = await extractPdf(pdfWithText(['First page claim', 'Second page claim']));
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.some((c) => c.locator === 'page:1' && c.text.includes('First page claim'))).toBe(true);
    expect(result.chunks?.some((c) => c.locator === 'page:2' && c.text.includes('Second page claim'))).toBe(true);
  });

  it('counts a page with no text layer', async () => {
    const result = await extractPdf(pdfImageOnly());
    expect(result.skip).toBeUndefined();
    expect(result.pagesWithoutText).toBeGreaterThan(0);
  });

  it('skips a truncated PDF as corrupt without throwing', async () => {
    const result = await extractPdf(Buffer.from('%PDF-1.4\ntruncated'));
    expect(result.skip).toBe('corrupt');
    expect(result.chunks ?? []).toHaveLength(0);
  });

  it('skips an encrypted PDF without throwing', async () => {
    const result = await extractPdf(pdfEncrypted());
    expect(result.skip).toBe('encrypted');
  });

  it('reads at most 300 pages and reports the rest as truncated', async () => {
    const pages = Array.from({ length: 301 }, (_, i) => `Page ${i + 1} claim`);
    const result = await extractPdf(pdfWithText(pages));
    expect(result.skip).toBeUndefined();
    expect(result.chunks?.some((c) => c.locator === 'page:300')).toBe(true);
    expect(result.chunks?.some((c) => c.locator === 'page:301')).toBe(false);
    expect(result.truncatedPages).toBe(1);
  });
});
