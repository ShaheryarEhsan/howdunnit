/** Extracted text stored from one corpus file. */
export const EXTRACTED_TEXT_MAX = 512 * 1024;

export interface ExtractedChunk {
  locator: string;
  text: string;
}

/** Keep chunks until the extracted text would pass the per-file cap. */
export function capExtracted(chunks: ExtractedChunk[], max = EXTRACTED_TEXT_MAX): ExtractedChunk[] {
  const out: ExtractedChunk[] = [];
  let used = 0;
  for (const chunk of chunks) {
    if (used >= max) break;
    const room = max - used;
    const text = chunk.text.length <= room ? chunk.text : chunk.text.slice(0, room);
    if (text.trim() === '') continue;
    out.push({ locator: chunk.locator, text });
    used += text.length;
  }
  return out;
}
