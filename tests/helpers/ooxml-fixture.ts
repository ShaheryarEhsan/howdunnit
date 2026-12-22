import { zipBuffer, type ZipEntry } from './zip-fixture';

const slideXml = (text: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody>
    <a:p><a:r><a:t>${text}</a:t></a:r></a:p>
  </p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`;

const notesXml = (text: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody>
    <a:p><a:r><a:t>${text}</a:t></a:r></a:p>
  </p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`;

export function pptxBuffer(opts: { slides: string[]; notes?: string[] }): Buffer {
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: '<Types></Types>' },
    {
      name: 'ppt/presentation.xml',
      data: '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>',
    },
  ];
  opts.slides.forEach((text, i) => {
    entries.push({ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(text) });
  });
  (opts.notes ?? []).forEach((text, i) => {
    entries.push({ name: `ppt/notesSlides/notesSlide${i + 1}.xml`, data: notesXml(text) });
  });
  return zipBuffer(entries);
}

export function docxBuffer(opts: {
  heading?: string;
  paragraphs?: string[];
  table?: string[][];
  footnote?: string;
}): Buffer {
  const heading = opts.heading
    ? `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${opts.heading}</w:t></w:r></w:p>`
    : '';
  const paras = (opts.paragraphs ?? []).map((t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('');
  const table = opts.table
    ? `<w:tbl>${opts.table
        .map((row) => `<w:tr>${row.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`)
        .join('')}</w:tbl>`
    : '';
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${heading}${paras}${table}</w:body>
</w:document>`;
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: '<Types></Types>' },
    { name: 'word/document.xml', data: document },
  ];
  if (opts.footnote) {
    entries.push({
      name: 'word/footnotes.xml',
      data: `<?xml version="1.0"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>${opts.footnote}</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    });
  }
  return zipBuffer(entries);
}

export function xlsxBuffer(opts: { sheetName: string; rows: string[][] }): Buffer {
  const strings = [...new Set(opts.rows.flat())];
  const shared = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings
    .map((s) => `<si><t>${s}</t></si>`)
    .join('')}</sst>`;
  const sheetRows = opts.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const col = String.fromCharCode(65 + c);
          const idx = strings.indexOf(cell);
          return `<c r="${col}${r + 1}" t="s"><v>${idx}</v></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  return zipBuffer([
    { name: '[Content_Types].xml', data: '<Types></Types>' },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${opts.sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    { name: 'xl/sharedStrings.xml', data: shared },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
    },
  ]);
}

export function ooxmlWithDoctype(): Buffer {
  return zipBuffer([
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>`,
    },
  ]);
}

export function zipSlipDocx(): Buffer {
  return zipBuffer([
    { name: '../../evil.xml', data: '<w:t>slipped</w:t>' },
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Safe</w:t></w:r></w:p></w:body></w:document>`,
    },
  ]);
}

/** A highly compressible entry that inflates past the ratio or total cap. */
export function zipBombDocx(inflatedBytes: number): Buffer {
  return zipBuffer([{ name: 'word/document.xml', data: Buffer.alloc(inflatedBytes, 0x61) }]);
}
