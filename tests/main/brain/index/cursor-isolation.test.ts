import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CursorSource, cursorUserDir } from '../../../../src/main/brain/index/sources/cursor';

function underTemp(dir: string): void {
  const root = tmpdir().replace(/[\\/]+$/, '');
  const slash = (p: string) => p.replace(/\\/g, '/');
  const dirSlash = slash(dir);
  const rootSlash = slash(root);
  expect(dirSlash === rootSlash || dirSlash.startsWith(`${rootSlash}/`)).toBe(true);
  expect(existsSync(join(dir, 'globalStorage', 'state.vscdb'))).toBe(false);
}

describe('Cursor history stays off the real user folder during tests', () => {
  it('points the default Cursor folder under the temp folder for this system', () => {
    const src = new CursorSource();
    expect(src.userDir).toBe(cursorUserDir(process.platform, process.env, homedir()));
    underTemp(src.userDir);
  });

  it('keeps the Linux and macOS Cursor folders under the temp home and opens no database', () => {
    const home = process.env.HOME ?? homedir();
    const env = { APPDATA: process.env.APPDATA, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    for (const platform of ['linux', 'darwin'] as const) underTemp(cursorUserDir(platform, env, home));
  });

  it('does not read test or E2E Cursor env overrides inside CursorSource', () => {
    const prevE2e = process.env.HOWDUNNIT_E2E_CURSOR_DIR;
    const prevTest = process.env.HOWDUNNIT_CURSOR_DIR;
    process.env.HOWDUNNIT_E2E_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-e2e');
    process.env.HOWDUNNIT_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-vitest');
    try {
      const src = new CursorSource();
      expect(src.userDir).not.toContain('not-a-cursor-home');
      expect(src.userDir).toBe(cursorUserDir(process.platform, process.env, homedir()));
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
    underTemp(src.userDir);
  });
});
