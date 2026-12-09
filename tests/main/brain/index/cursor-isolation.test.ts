import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CursorSource } from '../../../../src/main/brain/index/sources/cursor';

const realCursorUser = join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Cursor', 'User');

describe('Cursor history stays off the real user folder during tests', () => {
  it('points the default Cursor folder at an empty folder under vitest', () => {
    const src = new CursorSource();
    expect(src.userDir).toBe(process.env.HOWDUNNIT_CURSOR_DIR);
    expect(src.userDir.startsWith(tmpdir())).toBe(true);
    expect(src.userDir).not.toBe(realCursorUser);
    expect(existsSync(join(src.userDir, 'globalStorage', 'state.vscdb'))).toBe(false);
  });

  it('does not open a database when a sync is given no sources and no Cursor folder', async () => {
    const src = new CursorSource();
    await expect(src.readProblem()).resolves.toBeUndefined();
    expect(src.userDir).not.toBe(realCursorUser);
  });
});
