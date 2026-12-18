import { mkdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builtPage } from './built-page';
import { tempDir } from './temp';

describe('builtPage', () => {
  it('returns a page URL whose file path is inside the renderer folder, including a space and a non-ASCII name', () => {
    const rendererDir = join(tempDir('built-page-'), 'My App', 'レンダラー');
    mkdirSync(rendererDir, { recursive: true });
    const built = builtPage(rendererDir, 'overlay/index.html');
    expect(built.rendererDir).toBe(rendererDir);
    const file = fileURLToPath(built.pageUrl);
    const rel = relative(rendererDir, file);
    expect(isAbsolute(rel)).toBe(false);
    expect(rel === '' || rel.startsWith('..')).toBe(false);
    expect(file).toBe(join(rendererDir, 'overlay', 'index.html'));
    expect(file).toContain('My App');
    expect(file).toContain('レンダラー');
  });

  it('keeps a query string and a hash off the file path', () => {
    const rendererDir = join(tempDir('built-page-'), 'out renderer');
    mkdirSync(rendererDir, { recursive: true });
    const built = builtPage(rendererDir, 'app/index.html?theme=dark#section');
    const cut = built.pageUrl.search(/[?#]/);
    expect(cut).toBeGreaterThan(0);
    expect(built.pageUrl.slice(cut)).toBe('?theme=dark#section');
    const file = fileURLToPath(built.pageUrl.slice(0, cut));
    const rel = relative(rendererDir, file);
    expect(isAbsolute(rel)).toBe(false);
    expect(rel.startsWith('..')).toBe(false);
    expect(file).toBe(join(rendererDir, 'app', 'index.html'));
  });
});
