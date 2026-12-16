import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bindingProblem } from '../../scripts/native-binding.mjs';
import { tempDir } from '../helpers/temp';

describe('smoke-native-modules', () => {
  it('names the packed binding when that file is missing', () => {
    const dir = tempDir('smoke-missing-');
    const arch = process.platform === 'darwin' ? 'arm64' : process.arch;
    const result = bindingProblem(dir, process.platform, arch);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('onnxruntime_binding.node');
    expect(result.binding).toBeDefined();
    expect(result.message).toContain(result.binding);
  });

  it('rejects an Intel Mac and accepts a binding file that is present', () => {
    const intel = bindingProblem(tempDir('smoke-intel-'), 'darwin', 'x64');
    expect(intel.ok).toBe(false);
    if (!intel.ok) expect(intel.message).toMatch(/arm64/);

    const dir = tempDir('smoke-present-');
    const present = bindingProblem(dir, 'linux', 'x64');
    expect(present.ok).toBe(false);
    if (present.ok || present.binding === undefined) return;
    mkdirSync(dirname(present.binding), { recursive: true });
    writeFileSync(present.binding, 'x');
    expect(bindingProblem(dir, 'linux', 'x64')).toEqual({ ok: true, binding: present.binding });
  });
});
