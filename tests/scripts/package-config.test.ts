import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { fromRoot } from '../helpers/paths';

type FileList = string[] | undefined;
/** A target is a name, or one name pinned to architectures, as the macOS block writes it. */
type Target = string | { target: string; arch?: string[] };
type PlatformBuild = {
  target?: Target[];
  category?: string;
  icon?: string;
  maintainer?: string;
  files?: FileList;
};
type Build = { files?: FileList; win?: PlatformBuild; linux?: PlatformBuild; mac?: PlatformBuild };

function build(): Build {
  return pkg.build;
}

/** Patterns electron-builder applies for one platform: the shared list, then that platform's list. */
function patternsFor(platform: 'win' | 'linux' | 'mac'): string[] {
  const config = build();
  return [...(config.files ?? []), ...(config[platform]?.files ?? [])].filter((pattern) => typeof pattern === 'string');
}

/** True when a pattern drops a whole ONNX operating-system folder (`linux`, `darwin` or `win32`). */
function dropsWholeRuntime(patterns: string[], osName: string): boolean {
  return patterns.some(
    (pattern) => pattern.startsWith('!') && new RegExp(`/napi-v6/${osName}\\$\\{/\\*\\}$`).test(pattern),
  );
}

describe('linux package config', () => {
  it('packs an AppImage and a deb, with a category, an icon file and a maintainer email', () => {
    const linux = build().linux;
    expect(linux?.target).toEqual(expect.arrayContaining(['AppImage', 'deb']));
    expect(typeof linux?.category).toBe('string');
    expect((linux?.category ?? '').length).toBeGreaterThan(0);
    expect(typeof linux?.icon).toBe('string');
    expect(linux?.icon !== undefined && existsSync(fromRoot(linux.icon))).toBe(true);
    expect(linux?.maintainer).toMatch(/<[^>\s]+@[^>\s]+>/);
    expect(linux?.maintainer).not.toMatch(/example\.com/);
    expect(linux?.maintainer).toBe('howdunnit contributors <TehreemFarooqi@users.noreply.github.com>');
    expect((linux as { executableArgs?: string[] } | undefined)?.executableArgs).toEqual(['--ozone-platform=x11']);
  });

  it('keeps the Linux runtime for this arch and drops darwin, win32 and the other Linux arch', () => {
    const patterns = patternsFor('linux');
    expect(dropsWholeRuntime(patterns, 'linux')).toBe(false);
    expect(dropsWholeRuntime(patterns, 'darwin')).toBe(true);
    expect(dropsWholeRuntime(patterns, 'win32')).toBe(true);
    expect(patterns.some((pattern) => pattern.startsWith('!') && pattern.includes('/linux/!('))).toBe(true);
  });

  it('still drops darwin, linux and the other Windows arch when packing Windows', () => {
    const patterns = patternsFor('win');
    expect(dropsWholeRuntime(patterns, 'darwin')).toBe(true);
    expect(dropsWholeRuntime(patterns, 'linux')).toBe(true);
    expect(patterns.some((pattern) => pattern.startsWith('!') && pattern.includes('/win32/!('))).toBe(true);
    for (const file of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) {
      expect(patterns.some((pattern) => pattern.includes(file))).toBe(true);
    }
  });

  it('keeps darwin/arm64 and drops linux, win32 and the other darwin arch when packing macOS', () => {
    const patterns = patternsFor('mac');
    expect(dropsWholeRuntime(patterns, 'darwin')).toBe(false);
    expect(dropsWholeRuntime(patterns, 'linux')).toBe(true);
    expect(dropsWholeRuntime(patterns, 'win32')).toBe(true);
    expect(patterns.some((pattern) => pattern.includes('/darwin/!(${arch})'))).toBe(true);
  });

  it('uses one shared set of ONNX file rules', () => {
    const config = build();
    expect(config.files).toEqual([
      'out/**',
      '!out/THIRD_PARTY_NOTICES.txt',
      '!out/main/testing/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32/!(${arch})${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32/${arch}/DirectML.dll',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32/${arch}/dxcompiler.dll',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32/${arch}/dxil.dll',
    ]);
    expect(config.linux?.files).toEqual([
      'out/**',
      '!out/THIRD_PARTY_NOTICES.txt',
      '!out/main/testing/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/darwin${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/linux/!(${arch})${/*}',
    ]);
    expect(config.mac?.files).toEqual([
      'out/**',
      '!out/THIRD_PARTY_NOTICES.txt',
      '!out/main/testing/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/linux${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/darwin/!(${arch})${/*}',
    ]);
    expect(config.win?.files).toEqual([
      'out/**',
      '!out/THIRD_PARTY_NOTICES.txt',
      '!out/main/testing/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/darwin${/*}',
      '!node_modules/onnxruntime-node/bin/napi-v6/linux${/*}',
    ]);
  });
});
