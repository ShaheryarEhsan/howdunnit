import { capExtracted, type ExtractedChunk } from './limits';
import { MAX_PDF_PAGES, PDF_TIMEOUT_MS, type ExtractResult } from './result';

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { skip: 'timeout' })), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function skipOf(err: unknown): ExtractResult['skip'] {
  const skip = (err as { skip?: ExtractResult['skip'] }).skip;
  if (skip) return skip;
  const message = err instanceof Error ? err.message.toLowerCase() : '';
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  if (name.includes('password') || message.includes('password') || message.includes('encrypt')) return 'encrypted';
  return 'corrupt';
}

async function destroyPdf(pdf: { destroy?: () => unknown; cleanup?: () => unknown } | undefined): Promise<void> {
  if (!pdf) return;
  try {
    if (pdf.destroy) await pdf.destroy();
    else if (pdf.cleanup) await pdf.cleanup();
  } catch {
    // The document is already unusable.
  }
}

/** Extract PDF text page by page. JS, external fonts, network and rendering stay off. */
export async function extractPdf(buf: Buffer): Promise<ExtractResult> {
  let pdf: { destroy?: () => unknown; cleanup?: () => unknown } | undefined;
  try {
    const { getDocumentProxy, extractText } = await import('unpdf');
    const data = new Uint8Array(buf);
    const loading = getDocumentProxy(data, {
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      disableAutoFetch: true,
      disableStream: true,
      verbosity: 0,
    });
    let loaded: Awaited<typeof loading>;
    try {
      loaded = await withTimeout(loading, PDF_TIMEOUT_MS);
    } catch (err) {
      void loading.then((late) => destroyPdf(late)).catch(() => undefined);
      throw err;
    }
    pdf = loaded;
    const total = loaded.numPages;
    const limit = Math.min(total, MAX_PDF_PAGES);
    const pages = Array.from({ length: limit }, (_, i) => i + 1);
    const extracting = extractText(loaded, { mergePages: false, pages });
    let extracted: Awaited<typeof extracting>;
    try {
      extracted = await withTimeout(extracting, PDF_TIMEOUT_MS);
    } catch (err) {
      void extracting.catch(() => undefined);
      throw err;
    }
    const texts = Array.isArray(extracted.text) ? extracted.text : [extracted.text];
    const chunks: ExtractedChunk[] = [];
    let pagesWithoutText = 0;
    texts.forEach((text, i) => {
      const trimmed = text.trim();
      if (trimmed === '') pagesWithoutText++;
      else chunks.push({ locator: `page:${pages[i]}`, text: trimmed });
    });
    return {
      chunks: capExtracted(chunks),
      pagesWithoutText,
      truncatedPages: total > MAX_PDF_PAGES ? total - MAX_PDF_PAGES : 0,
    };
  } catch (err) {
    return { skip: skipOf(err) };
  } finally {
    await destroyPdf(pdf);
  }
}
