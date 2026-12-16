import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromRoot } from '../helpers/paths';
import { tempDir } from '../helpers/temp';

const require = createRequire(import.meta.url);
const electron = require('electron') as string;

function runtimeOs(platform: string): string {
  if (platform === 'win32') return 'win32';
  if (platform === 'darwin') return 'darwin';
  return 'linux';
}

describe('smoke-native-modules', () => {
  it('exits non-zero and names the packed binding when that file is missing', () => {
    const dir = tempDir('smoke-missing-');
    mkdirSync(dir, { recursive: true });
    const osName = runtimeOs(process.platform);
    const arch = process.platform === 'darwin' ? 'arm64' : process.arch;
    const binding = join(
      dir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'onnxruntime-node',
      'bin',
      'napi-v6',
      osName,
      arch,
      'onnxruntime_binding.node',
    );
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    // The test setup points HOME at an empty folder, so Electron would not find the display cookie.
    if (!env.XAUTHORITY) {
      const cookie = join(userInfo().homedir, '.Xauthority');
      if (existsSync(cookie)) env.XAUTHORITY = cookie;
    }
    let status = 0;
    let stderr = '';
    try {
      execFileSync(electron, [fromRoot('scripts/smoke-native-modules.mjs'), `--unpacked=${dir}`], {
        encoding: 'utf8',
        stdio: 'pipe',
        env,
      });
    } catch (error) {
      const failed = error as { status?: number; stderr?: string };
      status = failed.status ?? 1;
      stderr = failed.stderr ?? '';
    }
    expect(status).not.toBe(0);
    expect(stderr).toContain(binding);
    expect(stderr).toContain('onnxruntime_binding.node');
  });
});
