import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@playwright/test', () => ({
  _electron: {
    launch: vi.fn(async (opts: { env: Record<string, string> }) => opts),
  },
  expect: {},
}));

import { launchApp } from './helpers';

describe('launchApp Cursor folder', () => {
  const created: string[] = [];

  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('gives each launch a separate Cursor folder under that launch user-data directory', async () => {
    const userDataA = join(tmpdir(), 'e2e-user-a');
    const userDataB = join(tmpdir(), 'e2e-user-b');
    const first = (await launchApp(userDataA, {})) as unknown as { env: Record<string, string> };
    const second = (await launchApp(userDataB, {})) as unknown as { env: Record<string, string> };
    const dirA = first.env.HOWDUNNIT_E2E_CURSOR_DIR;
    const dirB = second.env.HOWDUNNIT_E2E_CURSOR_DIR;
    created.push(dirA, dirB);
    expect(dirA.startsWith(userDataA)).toBe(true);
    expect(dirB.startsWith(userDataB)).toBe(true);
    expect(dirA).not.toBe(dirB);
  });
});
