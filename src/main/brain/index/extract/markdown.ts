import type { ExtractedChunk } from './limits';

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;
const FENCE_LINE = /^\s*(`{3,}|~{3,})(.*)$/;

/** A closing fence uses the same character, is at least as long, and has no info string. */
function closesFence(line: string, open: { char: string; len: number }): boolean {
  const m = FENCE_LINE.exec(line);
  if (!m) return false;
  const mark = m[1]!;
  return mark[0] === open.char && mark.length >= open.len && m[2]!.trim() === '';
}

/** Split markdown or plain text by ATX headings. A file with no heading is one chunk named after the file. */
export function extractMarkdown(text: string, filename: string): ExtractedChunk[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const chunks: ExtractedChunk[] = [];
  let title = filename;
  let body: string[] = [];
  let seenHeading = false;
  let fence: { char: string; len: number } | null = null;
  const flush = (): void => {
    const piece = body.join('\n').trim();
    if (piece !== '' || seenHeading) chunks.push({ locator: `sec:${title}`, text: piece || title });
    body = [];
  };
  for (const line of lines) {
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else {
      const open = FENCE_LINE.exec(line);
      if (open) fence = { char: open[1]![0]!, len: open[1]!.length };
    }
    const m = !fence ? HEADING.exec(line) : null;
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
