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

  it('splits a bib file by entry key', () => {
    const src = '@article{knuth1984,\n  title={The Book},\n  author={Knuth}\n}\n@book{lamport,\n  title={LaTeX}\n}\n';
    const chunks = extractBib(src, 'refs.bib');
    expect(chunks.map((c) => c.locator)).toEqual(['bib:knuth1984', 'bib:lamport']);
    expect(chunks[0]?.text).toContain('The Book');
  });
});
