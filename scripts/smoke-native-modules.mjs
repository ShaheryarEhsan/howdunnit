// Loads the packed arm64 ONNX binding and asks Electron whether safeStorage can encrypt.
// Run under Electron, not plain Node: safeStorage is an Electron API (DPAPI on Windows).
//   npx electron scripts/smoke-native-modules.mjs --require-arch=arm64 --unpacked=release/win-arm64-unpacked
// There is no keystore npm package. Tests import the helpers below and pass a fake loader
// and a fake safeStorage; Electron is loaded only when this file is the main script.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { isAbsolute as posixAbsolute } from 'node:path/posix';
import { isAbsolute as winAbsolute } from 'node:path/win32';
import { pathToFileURL } from 'node:url';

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
const BINDING_MARKER = 'napi-v6/win32/arm64/onnxruntime_binding.node';

/** `--unpacked=` and optional `--require-arch=` from the command line. */
export function readSmokeOptions(argv) {
  let unpacked;
  let requireArch;
  for (const arg of argv) {
    if (arg.startsWith('--unpacked=')) {
      if (unpacked !== undefined) throw new Error('--unpacked was given more than once.');
      unpacked = arg.slice('--unpacked='.length);
      continue;
    }
    if (arg.startsWith('--require-arch=')) {
      if (requireArch !== undefined) throw new Error('--require-arch was given more than once.');
      requireArch = arg.slice('--require-arch='.length);
    }
  }
  if (!unpacked) {
    throw new Error('Missing --unpacked. Usage: --unpacked=<unpacked folder> [--require-arch=arm64]');
  }
  if (requireArch === '') throw new Error('Missing value for --require-arch. Usage: --require-arch=arm64');
  return { unpacked, requireArch };
}

/** Absolute path of the packed win32/arm64 ONNX binding inside an unpacked app tree. */
export function resolveBindingPath(unpacked) {
  const root = resolve(unpacked);
  if (!existsSync(root)) throw new Error(`No unpacked app at ${root}.`);
  const binding = join(root, ...BINDING_PARTS);
  if (!existsSync(binding)) throw new Error(`onnxruntime_binding.node is missing at ${binding}.`);
  return binding;
}

// A path from either platform: the ARM log may use `\` and the unit tests also run on Linux.
function isAbsolutePath(loadedPath) {
  return typeof loadedPath === 'string' && (winAbsolute(loadedPath) || posixAbsolute(loadedPath));
}

/** The three `smoke-native:` lines. The loaded path must be absolute and name the arm64 binding. */
export function formatSmokeLines({ arch, loadedPath, encryptionAvailable }) {
  if (!isAbsolutePath(loadedPath)) throw new Error(`The loaded path must be absolute; got ${loadedPath}.`);
  const normalized = loadedPath.replaceAll('\\', '/');
  if (!normalized.endsWith(BINDING_MARKER)) {
    throw new Error(`The loaded path must contain ${BINDING_MARKER}; got ${loadedPath}.`);
  }
  return [
    `smoke-native: process.arch=${arch}`,
    `smoke-native: onnxruntime-node loaded path=${loadedPath}`,
    `smoke-native: safeStorage.isAsyncEncryptionAvailable=${encryptionAvailable}`,
  ];
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the arch, binding-load and safeStorage checks.
 * `load` and `encryptionAvailable` are the real Electron calls in the CLI and fakes in tests.
 * Exit 0 only when every check passes. The lines are empty on failure so a log cannot show a false pass.
 */
export async function smokeNativeModules({ arch, unpacked, requireArch, load, encryptionAvailable }) {
  if (requireArch !== undefined && arch !== requireArch) {
    return { exitCode: 1, lines: [], error: `process.arch is ${arch}; expected ${requireArch}.` };
  }
  let loadedPath;
  try {
    loadedPath = resolveBindingPath(unpacked);
  } catch (error) {
    return { exitCode: 1, lines: [], error: messageOf(error) };
  }
  try {
    await load(loadedPath);
  } catch (error) {
    return { exitCode: 1, lines: [], error: messageOf(error) };
  }
  let available;
  try {
    available = await encryptionAvailable();
  } catch (error) {
    return { exitCode: 1, lines: [], error: messageOf(error) };
  }
  if (available !== true) {
    return { exitCode: 1, lines: [], error: 'safeStorage.isAsyncEncryptionAvailable is not true.' };
  }
  return { exitCode: 0, lines: formatSmokeLines({ arch, loadedPath, encryptionAvailable: true }) };
}

async function main() {
  let options;
  try {
    options = readSmokeOptions(process.argv.slice(2));
  } catch (error) {
    console.error(messageOf(error));
    process.exit(1);
  }
  const { app, safeStorage } = await import('electron');
  const require = createRequire(import.meta.url);
  let code = 1;
  try {
    // On Windows, safeStorage reports encryption only after the app is ready.
    await app.whenReady();
    const result = await smokeNativeModules({
      arch: process.arch,
      unpacked: options.unpacked,
      requireArch: options.requireArch,
      // Require this exact packed file. The package's own resolver follows process.arch,
      // which would not prove the unpacked tree holds the arm64 binding.
      load(bindingPath) {
        require(bindingPath);
      },
      encryptionAvailable: async () => (await safeStorage.isAsyncEncryptionAvailable()) === true,
    });
    for (const line of result.lines) console.log(line);
    if (result.error) console.error(result.error);
    code = result.exitCode;
  } catch (error) {
    console.error(messageOf(error));
  }
  await new Promise((resolvePromise) => process.stdout.write('', () => resolvePromise()));
  await new Promise((resolvePromise) => process.stderr.write('', () => resolvePromise()));
  app.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(messageOf(error));
    process.exit(1);
  });
}
