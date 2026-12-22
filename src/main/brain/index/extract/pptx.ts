import { capExtracted, type ExtractedChunk } from './limits';
import { openOoxml } from './ooxml-zip';
import type { ExtractResult } from './result';
import { localName, parseXml } from './xml-stream';
import { parseRelationships, resolveTarget } from './ooxml-rels';

const slideNum = (name: string, prefix: string): number => {
  const m = new RegExp(`${prefix}(\\d+)\\.xml$`, 'i').exec(name);
  return m ? Number(m[1]) : 0;
};

function paragraphsOf(xml: string): { paras: string[]; skip?: ExtractResult['skip'] } {
  const paras: string[] = [];
  let current = '';
  let inT = false;
  const parsed = parseXml(xml, {
    open(name) {
      if (localName(name) === 't') inT = true;
      if (localName(name) === 'p') current = '';
    },
    close(name) {
      if (localName(name) === 't') inT = false;
      if (localName(name) === 'p') {
        const text = current.trim();
        if (text) paras.push(text);
        current = '';
      }
    },
    text(text) {
      if (inT) current += text;
    },
  });
  return { paras, skip: parsed.skip };
}

/** Read slides and optional speaker notes. Locators are `slide:N` and `slide:N:notes`. */
export async function extractPptx(buf: Buffer): Promise<ExtractResult> {
  try {
    const opened = await openOoxml(buf);
    if (opened.skip) return { skip: opened.skip };
    const files = opened.files ?? new Map();
    const slides = [...files.keys()]
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a, b) => slideNum(a, 'slide') - slideNum(b, 'slide'));
    const chunks: ExtractedChunk[] = [];
    for (const name of slides) {
      const n = slideNum(name, 'slide');
      const parsed = paragraphsOf(files.get(name) ?? '');
      if (parsed.skip) return { skip: parsed.skip };
      if (parsed.paras.length) chunks.push({ locator: `slide:${n}`, text: parsed.paras.join('\n') });
      const relsXml = files.get(`ppt/slides/_rels/slide${n}.xml.rels`);
      let notesName: string | null = relsXml ? null : `ppt/notesSlides/notesSlide${n}.xml`;
      if (relsXml) {
        const rels = parseRelationships(relsXml);
        if (rels.skip) return { skip: rels.skip };
        const notesRel = rels.rels.find((r) => !r.external && /notesSlide$/i.test(r.type));
        if (notesRel) notesName = resolveTarget('ppt/slides', notesRel.target);
      }
      const notesXml = notesName ? files.get(notesName) : undefined;
      if (notesXml) {
        const notes = paragraphsOf(notesXml);
        if (notes.skip) return { skip: notes.skip };
        if (notes.paras.length) chunks.push({ locator: `slide:${n}:notes`, text: notes.paras.join('\n') });
      }
    }
    return { chunks: capExtracted(chunks) };
  } catch {
    return { skip: 'corrupt' };
  }
}
