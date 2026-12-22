import { extractCsv } from './csv';
import { extractDocx } from './docx';
import { extractBib, extractLatex } from './latex';
import { capExtracted, type ExtractedChunk } from './limits';
import { extractMarkdown } from './markdown';
import { extractPdf } from './pdf';
import { extractPptx } from './pptx';
import type { ExtractResult } from './result';
import { extractXlsx } from './xlsx';

export { EXTRACTED_TEXT_MAX, capExtracted } from './limits';
export type { ExtractedChunk } from './limits';
export { corpusRoleOf } from './role';
export type { ExtractResult, ExtractSkip } from './result';
export { MAX_CORPUS_FILE_BYTES } from './result';

const OFFICE = /\.(docx|pptx|xlsx|pdf)$/i;

const baseName = (rel: string): string => rel.replaceAll('\\', '/').split('/').pop() ?? rel;

export const isOfficeOrPdf = (rel: string): boolean => OFFICE.test(baseName(rel));

/** Extract a corpus file by extension. Unknown extensions yield nothing. */
export function extractCorpusFile(rel: string, text: string): ExtractedChunk[] {
  const base = baseName(rel);
  const lower = base.toLowerCase();
  let chunks: ExtractedChunk[] = [];
  if (lower.endsWith('.md') || lower.endsWith('.txt')) chunks = extractMarkdown(text, base);
  else if (lower.endsWith('.csv')) chunks = extractCsv(text, base, ',');
  else if (lower.endsWith('.tsv')) chunks = extractCsv(text, base, '\t');
  else if (lower.endsWith('.tex')) chunks = extractLatex(text, base);
  else if (lower.endsWith('.bib')) chunks = extractBib(text, base);
  return capExtracted(chunks);
}

/** Extract a binary corpus file. Never throws: a failure is a typed skip. */
export async function extractCorpusBuffer(rel: string, buf: Buffer): Promise<ExtractResult> {
  const lower = baseName(rel).toLowerCase();
  try {
    if (lower.endsWith('.docx')) return await extractDocx(buf);
    if (lower.endsWith('.pptx')) return await extractPptx(buf);
    if (lower.endsWith('.xlsx')) return await extractXlsx(buf);
    if (lower.endsWith('.pdf')) return await extractPdf(buf);
    return { skip: 'corrupt' };
  } catch {
    return { skip: 'corrupt' };
  }
}
