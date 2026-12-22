import { describe, expect, it } from 'vitest';
import { extractBib, extractLatex } from '../../../../../src/main/brain/index/extract/latex';

describe('latex extractor', () => {
  it('splits by section and subsection and never follows input or include', () => {
    const src = [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\section{Intro}',
      'Hello \\textbf{world}.',
      '\\input{../secret}',
      '\\include{../outside}',
      '\\subsection{More}',
      'Body.',
      '\\end{document}',
    ].join('\n');
    const chunks = extractLatex(src, 'paper.tex');
    expect(chunks.map((c) => c.locator)).toEqual(['sec:Intro', 'sec:More']);
    expect(chunks[0]?.text).toContain('Hello');
    expect(chunks[0]?.text).toContain('world');
    expect(chunks.map((c) => c.text).join('\n')).not.toContain('\\input');
    expect(chunks.map((c) => c.text).join('\n')).not.toContain('../secret');
  });

  it('keeps caption, footnote and citation text while dropping non-prose command arguments', () => {
    const src = [
      '\\section{Results}',
      'See \\caption{The measured yield} and \\footnote{Counted twice} with \\cite{knuth1984}.',
      '\\label{sec:results}',
      '\\includegraphics{plot.png}',
      '\\usepackage{amsmath}',
    ].join('\n');
    const text = extractLatex(src, 'paper.tex')
      .map((c) => c.text)
      .join('\n');
    expect(text).toContain('The measured yield');
    expect(text).toContain('Counted twice');
    expect(text).toContain('knuth1984');
    expect(text).not.toContain('plot.png');
    expect(text).not.toContain('amsmath');
    expect(text).not.toContain('sec:results');
  });

  it('splits a bib file by entry key', () => {
    const src = '@article{knuth1984,\n  title={The Book},\n  author={Knuth}\n}\n@book{lamport,\n  title={LaTeX}\n}\n';
    const chunks = extractBib(src, 'refs.bib');
    expect(chunks.map((c) => c.locator)).toEqual(['bib:knuth1984', 'bib:lamport']);
    expect(chunks[0]?.text).toContain('The Book');
  });
});
