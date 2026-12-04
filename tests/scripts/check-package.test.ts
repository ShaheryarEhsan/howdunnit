import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPackage, readArchOption } from '../../scripts/check-package.mjs';
import { tempDir } from '../helpers/temp';

/** An unpacked app with everything in it that should be. */
function goodApp(): string {
  const dir = tempDir('check-package-');
  const runtime = join(
    dir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    'win32',
    'x64',
  );
  mkdirSync(runtime, { recursive: true });
  for (const f of ['onnxruntime.dll', 'onnxruntime_binding.node']) writeFileSync(join(runtime, f), 'x');
  mkdirSync(join(dir, 'resources', 'models', 'model'), { recursive: true });
  writeFileSync(join(dir, 'resources', 'models', 'model', 'model.onnx'), 'x');
  writeFileSync(join(dir, 'resources', 'LICENSE.txt'), 'MIT');
  return dir;
}
const runtimeOf = (dir: string): string =>
  join(dir, 'resources', 'app.asar.unpacked', 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64');

/**
 * An unpacked app in the folder electron-builder writes for `arch`
 * (`win-unpacked` for x64, `win-arm64-unpacked` for arm64).
 */
function unpackedApp(arch: 'x64' | 'arm64', runtimeFiles = ['onnxruntime.dll', 'onnxruntime_binding.node']): string {
  const dir = join(tempDir('check-package-'), arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked');
  const runtime = join(
    dir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    'win32',
    arch,
  );
  mkdirSync(runtime, { recursive: true });
  for (const f of runtimeFiles) writeFileSync(join(runtime, f), 'x');
  mkdirSync(join(dir, 'resources', 'models', 'model'), { recursive: true });
  writeFileSync(join(dir, 'resources', 'models', 'model', 'model.onnx'), 'x');
  writeFileSync(join(dir, 'resources', 'LICENSE.txt'), 'MIT');
  return dir;
}

/** An unpacked app whose own folder name does not say which Windows arch it is. */
function customApp(arch: 'x64' | 'arm64'): string {
  const dir = tempDir('check-package-custom-');
  const runtime = join(
    dir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    'win32',
    arch,
  );
  mkdirSync(runtime, { recursive: true });
  for (const f of ['onnxruntime.dll', 'onnxruntime_binding.node']) writeFileSync(join(runtime, f), 'x');
  mkdirSync(join(dir, 'resources', 'models', 'model'), { recursive: true });
  writeFileSync(join(dir, 'resources', 'models', 'model', 'model.onnx'), 'x');
  writeFileSync(join(dir, 'resources', 'LICENSE.txt'), 'MIT');
  return dir;
}

describe('checkPackage', () => {
  it('accepts an app with the model, the licence and the runtime', () => {
    expect(checkPackage(goodApp())).toEqual([]);
  });

  it('names a missing model folder, licence and runtime', () => {
    const dir = tempDir('check-package-empty-');
    mkdirSync(join(dir, 'resources'), { recursive: true });
    const problems = checkPackage(dir);
    expect(problems).toHaveLength(4);
    expect(problems.join('\n')).toMatch(/models/);
    expect(problems.join('\n')).toMatch(/LICENSE\.txt/);
    expect(problems.join('\n')).toMatch(/onnxruntime\.dll/);
    expect(problems.join('\n')).toMatch(/onnxruntime_binding\.node/);
  });

  it('refuses the DirectML files, which are not open source', () => {
    const dir = goodApp();
    for (const f of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) writeFileSync(join(runtimeOf(dir), f), 'x');
    const problems = checkPackage(dir);
    expect(problems).toHaveLength(3);
    for (const f of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) expect(problems.join('\n')).toContain(f);
  });

  it('refuses a runtime folder for another platform', () => {
    const dir = goodApp();
    const bin = join(runtimeOf(dir), '..', '..');
    mkdirSync(join(bin, 'darwin', 'arm64'), { recursive: true });
    mkdirSync(join(bin, 'linux', 'x64'), { recursive: true });
    const problems = checkPackage(dir);
    expect(problems.some((p) => /darwin/.test(p))).toBe(true);
    expect(problems.some((p) => /linux/.test(p))).toBe(true);
  });

  it('accepts an arm64 app with the model, the licence and the arm64 runtime', () => {
    expect(checkPackage(unpackedApp('arm64'))).toEqual([]);
  });

  it('names the arm64 runtime when that unpacked folder is missing it', () => {
    const problems = checkPackage(unpackedApp('arm64', [])).join('\n');
    expect(problems).toMatch(/win32\/arm64\/onnxruntime\.dll/);
    expect(problems).toMatch(/win32\/arm64\/onnxruntime_binding\.node/);
  });

  it('refuses the DirectML files under the arm64 runtime, which are not open source', () => {
    const dir = unpackedApp('arm64');
    const runtime = join(
      dir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'onnxruntime-node',
      'bin',
      'napi-v6',
      'win32',
      'arm64',
    );
    for (const f of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) writeFileSync(join(runtime, f), 'x');
    const problems = checkPackage(dir);
    expect(problems).toHaveLength(3);
    for (const f of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) expect(problems.join('\n')).toContain(f);
  });

  it('refuses the other Windows architecture runtime in an arm64 package', () => {
    const dir = unpackedApp('arm64');
    const other = join(
      dir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'onnxruntime-node',
      'bin',
      'napi-v6',
      'win32',
      'x64',
    );
    mkdirSync(other, { recursive: true });
    // Both runtime files, so a checker that only requires win32/x64 stays quiet. The failure is the other-arch folder.
    for (const f of ['onnxruntime.dll', 'onnxruntime_binding.node']) writeFileSync(join(other, f), 'x');
    expect(checkPackage(dir).join('\n')).toMatch(/win32\/x64/);
  });

  it('refuses the arm64 runtime in an x64 package', () => {
    const dir = unpackedApp('x64');
    const other = join(
      dir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'onnxruntime-node',
      'bin',
      'napi-v6',
      'win32',
      'arm64',
    );
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'onnxruntime.dll'), 'x');
    expect(checkPackage(dir).join('\n')).toMatch(/win32\/arm64/);
  });

  it('accepts an arm64 tree in a folder of any name when --arch=arm64 is passed', () => {
    expect(checkPackage(customApp('arm64'), 'arm64')).toEqual([]);
  });

  it('infers arm64 from the only win32 folder when the directory name does not say', () => {
    expect(checkPackage(customApp('arm64'))).toEqual([]);
  });

  it('asks for --arch when a folder of any name holds both Windows runtimes', () => {
    const dir = customApp('arm64');
    const other = join(
      dir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'onnxruntime-node',
      'bin',
      'napi-v6',
      'win32',
      'x64',
    );
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'onnxruntime.dll'), 'x');
    expect(checkPackage(dir).join('\n')).toMatch(/--arch/);
  });

  it('reads --arch=x64 and --arch=arm64 and refuses any other value', () => {
    expect(readArchOption(['release/win-unpacked', '--arch=arm64'])).toBe('arm64');
    expect(readArchOption(['--arch=x64'])).toBe('x64');
    expect(readArchOption(['release/win-unpacked'])).toBeUndefined();
    expect(() => readArchOption(['--arch=ia32'])).toThrow(/ia32/);
    expect(() => checkPackage(customApp('x64'), 'ppc64')).toThrow(/ppc64/);
  });
});
