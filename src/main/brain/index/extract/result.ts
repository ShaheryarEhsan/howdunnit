import type { ExtractedChunk } from './limits';

export type ExtractSkip = 'corrupt' | 'encrypted' | 'too-large' | 'timeout' | 'unsafe-archive';

export interface ExtractResult {
  chunks?: ExtractedChunk[];
  skip?: ExtractSkip;
  pagesWithoutText?: number;
  truncatedPages?: number;
}

export const MAX_CORPUS_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 500;
export const MAX_XML_ENTRY_BYTES = 5 * 1024 * 1024;
export const MAX_ARCHIVE_INFLATED_BYTES = 20 * 1024 * 1024;
export const MAX_COMPRESSION_RATIO = 100;
export const RATIO_AFTER_BYTES = 64 * 1024;
export const MAX_XML_DEPTH = 64;
export const MAX_PDF_PAGES = 300;
export const PDF_TIMEOUT_MS = 15_000;
