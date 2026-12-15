import { describe, expect, it } from 'vitest';
import { OUTSIDE_MARK, restrictStoredDoc, touchesOutside } from '../../../../../src/main/brain/index/sources/exchanges';
import type { NewDoc } from '../../../../../src/main/brain/types';

const root = '/home/someone/project-A';
const action = (text: string): NewDoc => ({ kind: 'action', source: 'session.jsonl', locator: 's#1', ts: 0, text });

describe('file URIs in tool inputs', () => {
  it('treats file:///home/... outside the project as outside', () => {
    expect(touchesOutside('Read', { uri: 'file:///home/someone/other/x.md' }, root, [root], {})).toBe(true);
  });

  it('treats file:///Users/... outside the project as outside', () => {
    expect(touchesOutside('Read', { file_path: 'file:///Users/someone/other/x.txt' }, root, [root], {})).toBe(true);
  });

  it('keeps file:///home/... inside the project', () => {
    expect(touchesOutside('Read', { file_path: 'file:///home/someone/project-A/src/a.ts' }, root, [root], {})).toBe(
      false,
    );
  });

  it('still treats a file URI for another Windows drive path as outside', () => {
    const win = 'C:\\work\\example';
    expect(touchesOutside('Read', { file_path: 'file:///C:/other/x.txt' }, win, [win], {})).toBe(true);
    expect(touchesOutside('Read', { file_path: 'file:///C:/work/example/src/a.ts' }, win, [win], {})).toBe(false);
  });

  it('reduces a stored action whose uri is a POSIX file URI outside the project', () => {
    const doc = action('mcp__fs__read_text_file\n{"uri":"file:///home/someone/other/x.md"}\n→ OTHER-MCP');
    expect(restrictStoredDoc(doc, root, [root])?.text).toBe(`mcp__fs__read_text_file\n${OUTSIDE_MARK}`);
  });

  it('reduces a stored action whose path is a file:///Users URI outside the project', () => {
    const doc = action('Read\n{"file_path":"file:///Users/someone/other/x.txt"}\n→ OTHER-USERS');
    expect(restrictStoredDoc(doc, root, [root])?.text).toBe(`Read\n${OUTSIDE_MARK}`);
  });

  it('keeps a stored action whose file URI is inside the project', () => {
    const doc = action('Read\n{"file_path":"file:///home/someone/project-A/src/a.ts"}\n→ INSIDE-READ');
    expect(restrictStoredDoc(doc, root, [root])?.text).toContain('INSIDE-READ');
  });
});
