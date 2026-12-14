import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CursorSource } from '../../../../src/main/brain/index/sources/cursor';

const realCursorUser = join(homedir(), 'AppData', 'Roaming', 'Cursor', 'User');

describe('Cursor history stays off the real user folder during tests', () => {
  it('points the default Cursor folder under the Vitest APPDATA temp folder', () => {
    const src = new CursorSource();
    expect(src.userDir).toBe(join(process.env.APPDATA!, 'Cursor', 'User'));
    expect(src.userDir.startsWith(tmpdir())).toBe(true);
    expect(src.userDir).not.toBe(realCursorUser);
    expect(existsSync(join(src.userDir, 'globalStorage', 'state.vscdb'))).toBe(false);
  });

  it('does not read test or E2E Cursor env overrides inside CursorSource', () => {
    const prevE2e = process.env.HOWDUNNIT_E2E_CURSOR_DIR;
    const prevTest = process.env.HOWDUNNIT_CURSOR_DIR;
    process.env.HOWDUNNIT_E2E_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-e2e');
    process.env.HOWDUNNIT_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-vitest');
    try {
      const src = new CursorSource();
      expect(src.userDir).not.toContain('not-a-cursor-home');
      expect(src.userDir).toBe(join(process.env.APPDATA!, 'Cursor', 'User'));
    } finally {
      if (prevE2e === undefined) delete process.env.HOWDUNNIT_E2E_CURSOR_DIR;
      else process.env.HOWDUNNIT_E2E_CURSOR_DIR = prevE2e;
      if (prevTest === undefined) delete process.env.HOWDUNNIT_CURSOR_DIR;
      else process.env.HOWDUNNIT_CURSOR_DIR = prevTest;
    }
  });

  it('does not open a database when constructed with no folder', async () => {
    const src = new CursorSource();
    await expect(src.readProblem()).resolves.toBeUndefined();
    expect(src.userDir).not.toBe(realCursorUser);
  });
});
