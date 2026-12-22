import { extractCsv } from './csv';
import { extractBib, extractLatex } from './latex';
import { capExtracted, type ExtractedChunk } from './limits';
import { extractMarkdown } from './markdown';

export { EXTRACTED_TEXT_MAX, capExtracted } from './limits';
export type { ExtractedChunk } from './limits';
export { corpusRoleOf } from './role';

/** Extract a corpus file by extension. Unknown extensions yield nothing. */
export function extractCorpusFile(rel: string, text: string): ExtractedChunk[] {
  const base = rel.split('/').pop() ?? rel;
  const lower = base.toLowerCase();
  let chunks: ExtractedChunk[] = [];
  if (lower.endsWith('.md') || lower.endsWith('.txt')) chunks = extractMarkdown(text, base);
  else if (lower.endsWith('.csv')) chunks = extractCsv(text, base, ',');
  else if (lower.endsWith('.tsv')) chunks = extractCsv(text, base, '\t');
  else if (lower.endsWith('.tex')) chunks = extractLatex(text, base);
  else if (lower.endsWith('.bib')) chunks = extractBib(text, base);
  return capExtracted(chunks);
}
