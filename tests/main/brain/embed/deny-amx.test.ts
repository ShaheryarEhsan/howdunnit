import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AMX_GUARD_MISSING, denyAmxForEmbedder, type AmxGuardStandIn } from '../../../../src/main/brain/embed/deny-amx';
import { tempDir } from '../../../helpers/temp';

const missingAddon = (): AmxGuardStandIn => ({
  platform: 'linux',
  arch: 'x64',
  addonPath: join(tempDir('amx-missing'), 'deny-amx.node'),
});

function seccompMode(): number {
  if (process.platform !== 'linux') return 0;
  const line = readFileSync('/proc/self/status', 'utf8')
    .split('\n')
    .find((entry) => entry.startsWith('Seccomp:'));
  return Number(line?.split(':')[1]?.trim() ?? '0');
}

function amxTemps(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('howdunnit-amx-'));
}

describe('the AMX guard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing off linux x64, including linux arm64', () => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((msg: unknown) => {
      warnings.push(String(msg));
    });
    const beforeSeccomp = seccompMode();
    const beforeTemps = amxTemps();
    const missing = missingAddon().addonPath;
    for (const standIn of [
      { platform: 'win32' as const, arch: 'x64', addonPath: missing },
      { platform: 'darwin' as const, arch: 'arm64', addonPath: missing },
      { platform: 'linux' as const, arch: 'arm64', addonPath: missing },
    ]) {
      expect(() => denyAmxForEmbedder(standIn)).not.toThrow();
    }
    expect(warnings).toEqual([]);
    expect(seccompMode()).toBe(beforeSeccomp);
    expect(amxTemps()).toEqual(beforeTemps);
  });

  it('warns once when the linux x64 addon is missing, and a second call does nothing', () => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((msg: unknown) => {
      warnings.push(String(msg));
    });
    const beforeSeccomp = seccompMode();
    const beforeTemps = amxTemps();
    const standIn = missingAddon();
    expect(() => denyAmxForEmbedder(standIn)).not.toThrow();
    expect(() => denyAmxForEmbedder(standIn)).not.toThrow();
    expect(warnings.filter((msg) => msg.includes(AMX_GUARD_MISSING))).toHaveLength(1);
    expect(seccompMode()).toBe(beforeSeccomp);
    expect(amxTemps()).toEqual(beforeTemps);
  });
});
