import type { ExtractedChunk } from './limits';

/** Drop TeX comments. A `%` starts a comment unless it is escaped. */
function stripComments(src: string): string {
  return src
    .split(/\r?\n/)
    .map((line) => {
      let out = '';
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '%' && line[i - 1] !== '\\') break;
        out += line[i];
      }
      return out;
    })
    .join('\n');
}

/**
 * Strip macros without reading any other file. `\input` and `\include` are removed with their argument and never followed.
 */
export function stripLatex(src: string): string {
  let text = stripComments(src);
  text = text.replace(/\\(?:input|include)\s*\{[^}]*\}/g, '');
  text = text.replace(/\\(?:input|include)\s+[^\s]+/g, '');
  text = text.replace(/\\(?:textbf|textit|emph|texttt|underline|textrm|textsf)\s*\{([^{}]*)\}/g, '$1');
  text = text.replace(/\\[a-zA-Z]+\*?(?:\s*\[[^\]]*\])?(?:\s*\{[^{}]*\})?/g, ' ');
  text = text.replace(/[{}]/g, ' ');
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SECTION = /\\(section|subsection|subsubsection)\*?\s*\{([^}]*)\}/g;

/** Split a TeX file by sectioning commands. Locators are `sec:<title>`. */
export function extractLatex(src: string, filename: string): ExtractedChunk[] {
  const text = stripComments(src);
  const matches = [...text.matchAll(SECTION)];
  if (matches.length === 0) {
    const body = stripLatex(text);
    return body === '' ? [] : [{ locator: `sec:${filename}`, text: body }];
  }
  const chunks: ExtractedChunk[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const title = (m[2] ?? '').trim() || filename;
    const from = (m.index ?? 0) + m[0].length;
    const to = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    const body = stripLatex(text.slice(from, to));
    chunks.push({ locator: `sec:${title}`, text: body === '' ? title : `${title}\n${body}` });
  }
  return chunks;
}

const BIB_ENTRY = /@\w+\s*\{\s*([^,\s]+)\s*,/g;

/** Split a BibTeX file by entry. Locators are `bib:<key>`. */
export function extractBib(src: string, _filename: string): ExtractedChunk[] {
  const text = stripComments(src);
  const matches = [...text.matchAll(BIB_ENTRY)];
  const chunks: ExtractedChunk[] = [];
  for (let i = 0; i < matches.length; i++) {
    const key = matches[i][1] ?? '';
    const from = matches[i].index ?? 0;
    const to = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    const body = text.slice(from, to).trim();
    if (key !== '' && body !== '') chunks.push({ locator: `bib:${key}`, text: body });
  }
  return chunks;
}
