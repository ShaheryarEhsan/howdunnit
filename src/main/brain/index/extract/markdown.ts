import type { ExtractedChunk } from './limits';

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;

/** Split markdown or plain text by ATX headings. A file with no heading is one chunk named after the file. */
export function extractMarkdown(text: string, filename: string): ExtractedChunk[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const chunks: ExtractedChunk[] = [];
  let title = filename;
  let body: string[] = [];
  let seenHeading = false;
  const flush = (): void => {
    const piece = body.join('\n').trim();
    if (piece !== '' || seenHeading) chunks.push({ locator: `sec:${title}`, text: piece || title });
    body = [];
  };
  for (const line of lines) {
    const m = HEADING.exec(line);
    if (m) {
      if (seenHeading || body.some((l) => l.trim() !== '')) flush();
      else body = [];
      title = m[2].trim();
      seenHeading = true;
      body.push(line);
    } else body.push(line);
  }
  flush();
  if (chunks.length === 0 && text.trim() !== '') return [{ locator: `sec:${filename}`, text: text.trim() }];
  return chunks;
}
