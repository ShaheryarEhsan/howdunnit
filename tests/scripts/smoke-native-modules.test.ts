import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bindingProblem, packedBindingPath } from '../../scripts/native-binding.mjs';
import { tempDir } from '../helpers/temp';

/** The binding path the smoke must load, built here so a wrong OS or arch mapping fails. */
function bindingAt(unpacked: string, osName: string, arch: string): string {
  return join(
    resolve(unpacked),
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
}

describe('smoke-native-modules', () => {
  it('builds the packed binding path for win32, linux and darwin', () => {
    const dir = tempDir('smoke-path-');
    expect(packedBindingPath(dir, 'win32', 'x64')).toBe(bindingAt(dir, 'win32', 'x64'));
    expect(packedBindingPath(dir, 'win32', 'arm64')).toBe(bindingAt(dir, 'win32', 'arm64'));
    expect(packedBindingPath(dir, 'linux', 'x64')).toBe(bindingAt(dir, 'linux', 'x64'));
    expect(packedBindingPath(dir, 'darwin', 'arm64')).toBe(bindingAt(dir, 'darwin', 'arm64'));
    // An x64 argument on darwin still selects the arm64 binding.
    expect(packedBindingPath(dir, 'darwin', 'x64')).toBe(bindingAt(dir, 'darwin', 'arm64'));
  });

  it('rejects an Intel Mac with the arm64-only message and no binding path', () => {
    expect(bindingProblem(tempDir('smoke-intel-'), 'darwin', 'x64')).toEqual({
      ok: false,
      message: 'process.arch is x64; macOS support is arm64 only.',
    });
  });

  it('names a missing unpacked folder', () => {
    expect(bindingProblem(undefined, 'linux', 'x64')).toEqual({
      ok: false,
      message: 'Missing --unpacked=<unpacked folder>.',
    });
  });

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

  it('accepts a binding file that is present', () => {
    const dir = tempDir('smoke-present-');
    const present = bindingProblem(dir, 'linux', 'x64');
    expect(present.ok).toBe(false);
    if (present.ok || present.binding === undefined) return;
    mkdirSync(dirname(present.binding), { recursive: true });
    writeFileSync(present.binding, 'x');
    expect(bindingProblem(dir, 'linux', 'x64')).toEqual({ ok: true, binding: present.binding });
  });
});
