import { describe, expect, it } from 'vitest';
import { extractDocx } from '../../../../../src/main/brain/index/extract/docx';
import { extractPptx } from '../../../../../src/main/brain/index/extract/pptx';
import { openOoxml } from '../../../../../src/main/brain/index/extract/ooxml-zip';
import { ooxmlWithDoctype, zipBombDocx, zipSlipDocx } from '../../../../helpers/ooxml-fixture';
import { zipBuffer } from '../../../../helpers/zip-fixture';

describe('OOXML archive bounds (T39)', () => {
  it('aborts a document that carries a DOCTYPE', async () => {
    const result = await extractDocx(ooxmlWithDoctype());
    expect(result.skip).toBe('unsafe-archive');
  });

  it('aborts a pptx that carries a DOCTYPE', async () => {
    const buf = zipBuffer([
      {
        name: 'ppt/slides/slide1.xml',
        data: `<?xml version="1.0"?><!DOCTYPE sld [<!ENTITY a "AAAA">]><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><a:t>&a;</a:t></p:sld>`,
      },
    ]);
    const result = await extractPptx(buf);
    expect(result.skip).toBe('unsafe-archive');
  });

  it('rejects a zip-slip entry name', async () => {
    const opened = await openOoxml(zipSlipDocx());
    expect(opened.skip).toBe('unsafe-archive');
    const result = await extractDocx(zipSlipDocx());
    expect(result.skip).toBe('unsafe-archive');
  });

  it('aborts a zip bomb whose inflated size or ratio exceeds the cap', async () => {
    const result = await extractDocx(zipBombDocx(21 * 1024 * 1024));
    expect(result.skip).toBe('unsafe-archive');
  });
});
