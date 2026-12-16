import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as cursorApi from '../../../../src/main/brain/index/sources/cursor';
import { CursorSource } from '../../../../src/main/brain/index/sources/cursor';

type UserDir = (platform: NodeJS.Platform, env: { APPDATA?: string; XDG_CONFIG_HOME?: string }, home: string) => string;

const cursorUserDir = (cursorApi as { cursorUserDir?: UserDir }).cursorUserDir;

/** The folder the unit-test setup must produce. Linux honours an absolute XDG_CONFIG_HOME. */
function expectedUserDir(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string {
  if (platform === 'win32') {
    const base = env.APPDATA ?? win32.join(home, 'AppData', 'Roaming');
    return win32.join(base, 'Cursor', 'User');
  }
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', 'Cursor', 'User');
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg && posix.isAbsolute(xdg) ? xdg : posix.join(home, '.config');
  return posix.join(base, 'Cursor', 'User');
}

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
    const expected = expectedUserDir(process.platform, homedir(), process.env);
    expect(src.userDir).toBe(expected);
    underTemp(src.userDir);
    expect(cursorUserDir?.(process.platform, process.env, homedir())).toBe(expected);
  });

  it('keeps the Linux and macOS Cursor folders under the temp home and opens no database', () => {
    const home = process.env.HOME ?? homedir();
    const env = { APPDATA: process.env.APPDATA, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    for (const platform of ['linux', 'darwin'] as const) {
      const expected = expectedUserDir(platform, home, env);
      underTemp(expected);
      expect(cursorUserDir?.(platform, env, home)).toBe(expected);
    }
  });

  it('does not read test or E2E Cursor env overrides inside CursorSource', () => {
    const prevE2e = process.env.HOWDUNNIT_E2E_CURSOR_DIR;
    const prevTest = process.env.HOWDUNNIT_CURSOR_DIR;
    process.env.HOWDUNNIT_E2E_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-e2e');
    process.env.HOWDUNNIT_CURSOR_DIR = join(tmpdir(), 'not-a-cursor-home-vitest');
    try {
      const src = new CursorSource();
      expect(src.userDir).not.toContain('not-a-cursor-home');
      expect(src.userDir).toBe(expectedUserDir(process.platform, homedir(), process.env));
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
