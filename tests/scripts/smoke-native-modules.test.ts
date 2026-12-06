import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  formatSmokeLines,
  readSmokeOptions,
  resolveBindingPath,
  runSmokeCli,
  smokeNativeModules,
} from '../../scripts/smoke-native-modules.mjs';
import { tempDir } from '../helpers/temp';

const SCRIPT = fileURLToPath(new URL('../../scripts/smoke-native-modules.mjs', import.meta.url));

const BINDING_PARTS = [
  'resources',
  'app.asar.unpacked',
  'node_modules',
  'onnxruntime-node',
  'bin',
  'napi-v6',
  'win32',
  'arm64',
  'onnxruntime_binding.node',
];
const MARKER = 'napi-v6/win32/arm64/onnxruntime_binding.node';
const LOADED_PREFIX = 'smoke-native: onnxruntime-node loaded path=';

/** Forward-slash absolute path. Absolute on Windows and on Linux. */
const FORWARD_BINDING =
  '/opt/release/win-arm64-unpacked/resources/app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/onnxruntime_binding.node';
/** Backslash absolute path, lowercase drive, so a checker cannot assume `C:`. */
const BACKSLASH_BINDING =
  'c:\\release\\win-arm64-unpacked\\resources\\app.asar.unpacked\\node_modules\\onnxruntime-node\\bin\\napi-v6\\win32\\arm64\\onnxruntime_binding.node';

function unpackedTree(): string {
  const root = join(tempDir('smoke-native-'), 'win-arm64-unpacked');
  const bindingDir = join(root, ...BINDING_PARTS.slice(0, -1));
  mkdirSync(bindingDir, { recursive: true });
  writeFileSync(join(bindingDir, 'onnxruntime_binding.node'), '');
  return root;
}

function normalize(p: string): string {
  return p.replaceAll('\\', '/');
}

/** The loaded-path line names this absolute path, with either separator. */
function expectLoadedLine(line: string, absolutePath: string): void {
  expect(line.startsWith(LOADED_PREFIX)).toBe(true);
  const printed = line.slice(LOADED_PREFIX.length);
  expect(normalize(printed)).toBe(normalize(absolutePath));
  expect(normalize(printed).endsWith(MARKER)).toBe(true);
  expect(printed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(printed) || printed.startsWith('\\\\')).toBe(true);
}

describe('readSmokeOptions', () => {
  it('reads --unpacked and --require-arch=arm64', () => {
    expect(readSmokeOptions(['--unpacked=D:\\work\\release\\win-arm64-unpacked', '--require-arch=arm64'])).toEqual({
      unpacked: 'D:\\work\\release\\win-arm64-unpacked',
      requireArch: 'arm64',
    });
  });

  it('keeps either slash and ignores flag order and unknown flags', () => {
    expect(
      readSmokeOptions([
        '--require-arch=arm64',
        '--no-sandbox',
        'release/win-arm64-unpacked',
        '--unpacked=/opt/win-arm64-unpacked',
      ]),
    ).toEqual({ unpacked: '/opt/win-arm64-unpacked', requireArch: 'arm64' });
  });

  it('names --unpacked when the flag is missing or empty, and rejects a repeated flag', () => {
    expect(() => readSmokeOptions([])).toThrow(/--unpacked/);
    expect(() => readSmokeOptions(['--require-arch=arm64'])).toThrow(/--unpacked/);
    expect(() => readSmokeOptions(['--unpacked='])).toThrow(/--unpacked/);
    expect(() => readSmokeOptions(['--unpacked=release/win-arm64-unpacked', '--unpacked=other'])).toThrow(/--unpacked/);
    expect(() => readSmokeOptions(['--unpacked=release\\win-arm64-unpacked'])).toThrow(/--require-arch/);
    expect(() => readSmokeOptions(['--unpacked=release/win-arm64-unpacked', '--require-arch='])).toThrow(
      /--require-arch/,
    );
    expect(() =>
      readSmokeOptions(['--unpacked=release/win-arm64-unpacked', '--require-arch=arm64', '--require-arch=x64']),
    ).toThrow(/--require-arch/);
  });
});

describe('resolveBindingPath', () => {
  it('returns the win32/arm64 binding inside an unpacked tree', () => {
    const root = unpackedTree();
    const binding = resolveBindingPath(root);
    expect(isAbsolute(binding)).toBe(true);
    expect(relative(root, binding).split(sep)).toEqual(BINDING_PARTS);
  });

  it('accepts a trailing separator on the unpacked folder', () => {
    const root = unpackedTree();
    expect(resolveBindingPath(root + sep)).toBe(resolveBindingPath(root));
  });

  it('fails when the unpacked tree or the binding file is missing', () => {
    const missingTree = join(tempDir('smoke-native-'), 'win-arm64-unpacked');
    expect(() => resolveBindingPath(missingTree)).toThrow(/No unpacked app/);
    expect(() => resolveBindingPath(tempDir('smoke-native-'))).toThrow(/onnxruntime_binding\.node/);
  });
});

describe('formatSmokeLines', () => {
  it('emits the three smoke-native lines', () => {
    expect(formatSmokeLines({ arch: 'arm64', loadedPath: FORWARD_BINDING, encryptionAvailable: true })).toEqual([
      'smoke-native: process.arch=arm64',
      `${LOADED_PREFIX}${FORWARD_BINDING}`,
      'smoke-native: safeStorage.isAsyncEncryptionAvailable=true',
    ]);
  });

  it('accepts a forward-slash absolute path and a backslash path with a lowercase drive', () => {
    const forward = formatSmokeLines({ arch: 'arm64', loadedPath: FORWARD_BINDING, encryptionAvailable: true });
    const backward = formatSmokeLines({ arch: 'arm64', loadedPath: BACKSLASH_BINDING, encryptionAvailable: true });
    expectLoadedLine(forward[1], FORWARD_BINDING);
    expectLoadedLine(backward[1], BACKSLASH_BINDING);
    expect(forward[0]).toBe('smoke-native: process.arch=arm64');
    expect(backward[2]).toBe('smoke-native: safeStorage.isAsyncEncryptionAvailable=true');
  });

  it('rejects a relative path and a path that is not the win32/arm64 binding', () => {
    const relativeBinding = `release/win-arm64-unpacked/resources/app.asar.unpacked/node_modules/onnxruntime-node/bin/${MARKER}`;
    const relativeBackslash = relativeBinding.replaceAll('/', '\\');
    expect(() => formatSmokeLines({ arch: 'arm64', loadedPath: relativeBinding, encryptionAvailable: true })).toThrow(
      /absolute/,
    );
    expect(() => formatSmokeLines({ arch: 'arm64', loadedPath: relativeBackslash, encryptionAvailable: true })).toThrow(
      /absolute/,
    );
    const otherArch = 'C:\\release\\bin\\napi-v6\\win32\\x64\\onnxruntime_binding.node';
    const suffix = `${FORWARD_BINDING}.extra`;
    expect(() => formatSmokeLines({ arch: 'arm64', loadedPath: otherArch, encryptionAvailable: true })).toThrow(
      /onnxruntime_binding\.node/,
    );
    expect(() => formatSmokeLines({ arch: 'arm64', loadedPath: suffix, encryptionAvailable: true })).toThrow(
      /onnxruntime_binding\.node/,
    );
  });
});

describe('smokeNativeModules', () => {
  it('exits 0 when a fake loader and safeStorage succeed and process.arch is arm64', async () => {
    const root = unpackedTree();
    const binding = resolveBindingPath(root);
    let loaded: string | undefined;
    const result = await smokeNativeModules({
      arch: 'arm64',
      unpacked: root,
      requireArch: 'arm64',
      load: (bindingPath: string) => {
        loaded = bindingPath;
      },
      encryptionAvailable: async () => true,
    });
    expect(loaded).toBe(binding);
    expect(result.exitCode).toBe(0);
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]).toBe('smoke-native: process.arch=arm64');
    expectLoadedLine(result.lines[1], binding);
    expect(result.lines[2]).toBe('smoke-native: safeStorage.isAsyncEncryptionAvailable=true');
    expect(result.error).toBeUndefined();
  });

  it('fails when --require-arch is omitted', async () => {
    const root = unpackedTree();
    const result = await smokeNativeModules({
      arch: 'arm64',
      unpacked: root,
      load: () => undefined,
      encryptionAvailable: () => true,
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([]);
    expect(result.error).toMatch(/--require-arch/);
  });

  it('fails when safeStorage.isAsyncEncryptionAvailable is truthy but not true', async () => {
    const root = unpackedTree();
    for (const value of [1, 'yes']) {
      const result = await smokeNativeModules({
        arch: 'arm64',
        unpacked: root,
        requireArch: 'arm64',
        load: () => undefined,
        encryptionAvailable: async () => value,
      });
      expect(result.exitCode).toBe(1);
      expect(result.lines).toEqual([]);
      expect(result.error).toMatch(/isAsyncEncryptionAvailable/);
    }
  });

  it('fails when process.arch is not arm64 and --require-arch=arm64 is set', async () => {
    const root = unpackedTree();
    let loaded = false;
    const result = await smokeNativeModules({
      arch: 'x64',
      unpacked: root,
      requireArch: 'arm64',
      load: () => {
        loaded = true;
      },
      encryptionAvailable: async () => true,
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([]);
    expect(result.error).toMatch(/x64/);
    expect(result.error).toMatch(/arm64/);
    expect(loaded).toBe(false);
  });

  it('fails when the loader throws', async () => {
    const root = unpackedTree();
    const result = await smokeNativeModules({
      arch: 'arm64',
      unpacked: root,
      requireArch: 'arm64',
      load: () => {
        throw new Error('binding failed to open');
      },
      encryptionAvailable: async () => true,
    });
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([]);
    expect(result.error).toMatch(/binding failed to open/);
  });

  it('fails when safeStorage.isAsyncEncryptionAvailable is false or throws', async () => {
    const root = unpackedTree();
    const unavailable = await smokeNativeModules({
      arch: 'arm64',
      unpacked: root,
      requireArch: 'arm64',
      load: () => undefined,
      encryptionAvailable: async () => false,
    });
    expect(unavailable.exitCode).toBe(1);
    expect(unavailable.lines).toEqual([]);
    expect(unavailable.error).toMatch(/isAsyncEncryptionAvailable/);
    const thrown = await smokeNativeModules({
      arch: 'arm64',
      unpacked: root,
      requireArch: 'arm64',
      load: () => undefined,
      encryptionAvailable: async () => {
        throw new Error('safeStorage unavailable');
      },
    });
    expect(thrown.exitCode).toBe(1);
    expect(thrown.lines).toEqual([]);
    expect(thrown.error).toMatch(/safeStorage unavailable/);
  });

  it('fails when the unpacked tree is missing and does not call the loader', async () => {
    let calls = 0;
    const result = await smokeNativeModules({
      arch: 'arm64',
      unpacked: join(tempDir('smoke-native-'), 'missing-unpacked'),
      requireArch: 'arm64',
      load: () => {
        calls += 1;
      },
      encryptionAvailable: async () => true,
    });
    expect(calls).toBe(0);
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([]);
    expect(result.error).toMatch(/No unpacked app/);
  });
});

describe('runSmokeCli', () => {
  async function run(overrides: Record<string, unknown> = {}) {
    const root = unpackedTree();
    const out: string[] = [];
    const err: string[] = [];
    let code: number | undefined;
    let readyCalls = 0;
    const status = await runSmokeCli({
      argv: [`--unpacked=${root}`, '--require-arch=arm64'],
      arch: 'arm64',
      electron: {
        whenReady: async () => {
          readyCalls += 1;
        },
        encryptionAvailable: async () => true,
      },
      load: () => undefined,
      log: (line: string) => out.push(line),
      error: (line: string) => err.push(line),
      exit: (next: number) => {
        code = next;
      },
      readyTimeoutMs: 50,
      ...overrides,
    });
    return { status, code, out, err, root, readyCalls };
  }

  it('exits 0 and prints the three smoke lines when every check passes', async () => {
    const result = await run();
    expect(result.status).toBe(0);
    expect(result.code).toBe(0);
    expect(result.out).toHaveLength(3);
    expect(result.out[0]).toBe('smoke-native: process.arch=arm64');
    expect(result.out[2]).toBe('smoke-native: safeStorage.isAsyncEncryptionAvailable=true');
    expectLoadedLine(result.out[1], resolveBindingPath(result.root));
    expect(result.err).toEqual([]);
    expect(result.readyCalls).toBe(1);
  });

  it('exits 1 and prints the error for a bad arch, a bad binding, a missing tree, a missing flag, or safeStorage false', async () => {
    const arch = await run({ arch: 'x64' });
    expect(arch.status).toBe(1);
    expect(arch.code).toBe(1);
    expect(arch.out).toEqual([]);
    expect(arch.err.join('\n')).toMatch(/x64/);
    expect(arch.err.join('\n')).toMatch(/arm64/);

    const binding = await run({
      load: () => {
        throw new Error('binding failed to open');
      },
    });
    expect(binding.status).toBe(1);
    expect(binding.out).toEqual([]);
    expect(binding.err.join('\n')).toMatch(/binding failed to open/);

    const missing = await run({
      argv: [`--unpacked=${join(tempDir('smoke-native-'), 'missing-unpacked')}`, '--require-arch=arm64'],
    });
    expect(missing.status).toBe(1);
    expect(missing.out).toEqual([]);
    expect(missing.err.join('\n')).toMatch(/No unpacked app/);

    let ready = 0;
    const usage = await run({
      argv: ['--require-arch=arm64'],
      electron: {
        whenReady: async () => {
          ready += 1;
        },
        encryptionAvailable: async () => true,
      },
    });
    expect(usage.status).toBe(1);
    expect(usage.out).toEqual([]);
    expect(usage.err.join('\n')).toMatch(/--unpacked/);
    expect(ready).toBe(0);

    const locked = await run({
      electron: {
        whenReady: async () => undefined,
        encryptionAvailable: async () => false,
      },
    });
    expect(locked.status).toBe(1);
    expect(locked.out).toEqual([]);
    expect(locked.err.join('\n')).toMatch(/isAsyncEncryptionAvailable/);
  });

  it('exits 1 when Electron does not become ready in time', async () => {
    const result = await run({
      electron: {
        whenReady: () => new Promise(() => undefined),
        encryptionAvailable: async () => true,
      },
    });
    expect(result.status).toBe(1);
    expect(result.out).toEqual([]);
    expect(result.err.join('\n')).toMatch(/ready/);
  });
});

describe('plain Node entry', () => {
  it('prints a usage error and exits non-zero, without a whenReady TypeError', () => {
    const missing = join(tempDir('smoke-native-'), 'missing-unpacked');
    const result = spawnSync(process.execPath, [SCRIPT, '--require-arch=arm64', `--unpacked=${missing}`], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    expect(result.status).toBeGreaterThan(0);
    const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    expect(text).toMatch(/--unpacked/);
    expect(text).toMatch(/--require-arch/);
    expect(text).not.toMatch(/whenReady/);
    expect(text).not.toMatch(/TypeError/);
  });
});
