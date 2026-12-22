import { describe, expect, it } from 'vitest';
import { extractMarkdown } from '../../../../../src/main/brain/index/extract/markdown';

describe('markdown extractor', () => {
  it('splits a markdown file by headings and emits sec locators', () => {
    const chunks = extractMarkdown('# Intro\n\nHello.\n\n## Details\n\nMore.\n', 'notes.md');
    expect(chunks.map((c) => c.locator)).toEqual(['sec:Intro', 'sec:Details']);
    expect(chunks[0]?.text).toContain('Hello.');
    expect(chunks[1]?.text).toContain('More.');
  });

  it('treats a txt file with no headings as one chunk with a stable locator', () => {
    const chunks = extractMarkdown('Just a note.\n', 'readme.txt');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.locator).toBe('sec:readme.txt');
    expect(chunks[0]?.text).toContain('Just a note.');
  });

  it('does not treat a hash line inside a fenced code block as a heading', () => {
    const chunks = extractMarkdown('# Real\n\nIntro.\n\n```\n# not a heading\n```\n\nStill real.\n', 'notes.md');
    expect(chunks.map((c) => c.locator)).toEqual(['sec:Real']);
    expect(chunks[0]?.text).toContain('# not a heading');
    expect(chunks[0]?.text).toContain('Still real.');
  });

  it('closes a fence only on a matching fence with no info string', () => {
    const chunks = extractMarkdown(
      '# Real\n\n````\n```\n# still inside the fence\n````\n\n## After\n\nDone.\n',
      'notes.md',
    );
    expect(chunks.map((c) => c.locator)).toEqual(['sec:Real', 'sec:After']);
    expect(chunks[0]?.text).toContain('# still inside the fence');
  });

  it('is deterministic across runs', () => {
    const text = '# One\n\nA\n\n# Two\n\nB\n';
    expect(extractMarkdown(text, 'a.md')).toEqual(extractMarkdown(text, 'a.md'));
  });
});
