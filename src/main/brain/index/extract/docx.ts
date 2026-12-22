import { capExtracted, type ExtractedChunk } from './limits';
import { openOoxml } from './ooxml-zip';
import type { ExtractResult } from './result';
import { localName, parseXml } from './xml-stream';

interface Block {
  heading?: string;
  text: string;
}

function blocksOf(xml: string): { blocks: Block[]; skip?: ExtractResult['skip'] } {
  const blocks: Block[] = [];
  let style = '';
  let para = '';
  let inT = false;
  let inP = false;
  let row: string[] = [];
  let cell = '';
  let inCell = false;
  const parsed = parseXml(xml, {
    open(name, attrs) {
      const local = localName(name);
      if (local === 'p') {
        inP = true;
        para = '';
        style = '';
      }
      if (local === 'pStyle') style = attrs['w:val'] ?? attrs.val ?? '';
      if (local === 't') inT = true;
      if (local === 'tab') {
        para += '\t';
        if (inCell) cell += '\t';
      }
      if (local === 'br') {
        para += '\n';
        if (inCell) cell += '\n';
      }
      if (local === 'tr') row = [];
      if (local === 'tc') {
        inCell = true;
        cell = '';
      }
    },
    close(name) {
      const local = localName(name);
      if (local === 't') inT = false;
      if (local === 'tc') {
        row.push(cell.trim());
        inCell = false;
      }
      if (local === 'tr' && row.length) {
        blocks.push({ text: row.join(' | ') });
        row = [];
      }
      if (local === 'p' && inP) {
        const text = para.trim();
        if (text) {
          if (/^Heading\d+$/i.test(style)) blocks.push({ heading: text, text });
          else if (!inCell) blocks.push({ text });
          else cell += (cell ? ' ' : '') + text;
        }
        inP = false;
      }
    },
    text(text) {
      if (inT) {
        para += text;
        if (inCell) cell += text;
      }
    },
  });
  return { blocks, skip: parsed.skip };
}

function chunksFrom(blocks: Block[], fallback: string): ExtractedChunk[] {
  const chunks: ExtractedChunk[] = [];
  let title = fallback;
  let body: string[] = [];
  const flush = (): void => {
    const text = body.join('\n').trim();
    if (text) chunks.push({ locator: `sec:${title}`, text });
    body = [];
  };
  for (const block of blocks) {
    if (block.heading) {
      flush();
      title = block.heading;
      body.push(block.heading);
    } else body.push(block.text);
  }
  flush();
  return chunks;
}

/** Read document.xml and optional footnotes. Heading styles become `sec:<heading>` locators. */
export async function extractDocx(buf: Buffer): Promise<ExtractResult> {
  try {
    const opened = await openOoxml(buf);
    if (opened.skip) return { skip: opened.skip };
    const files = opened.files ?? new Map();
    const document = files.get('word/document.xml');
    if (!document) return { skip: 'corrupt' };
    const main = blocksOf(document);
    if (main.skip) return { skip: main.skip };
    const chunks = chunksFrom(main.blocks, 'document');
    const footnotes = files.get('word/footnotes.xml');
    if (footnotes) {
      const notes = blocksOf(footnotes);
      if (notes.skip) return { skip: notes.skip };
      const text = notes.blocks
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (text) chunks.push({ locator: 'sec:footnotes', text });
    }
    return { chunks: capExtracted(chunks) };
  } catch {
    return { skip: 'corrupt' };
  }
}
