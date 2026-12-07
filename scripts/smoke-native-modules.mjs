// Loads the packed arm64 ONNX binding and asks Electron whether safeStorage can encrypt.
// Run under Electron, not plain Node: safeStorage is an Electron API (DPAPI on Windows).
//   npx electron scripts/smoke-native-modules.mjs --require-arch=arm64 --unpacked=release/win-arm64-unpacked
// There is no keystore npm package. Tests import the helpers and pass fakes.
// Electron is started only when this process is Electron (process.versions.electron), so a
// switch before the script name cannot skip the checks. Plain Node prints usage and exits.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { isAbsolute as posixAbsolute } from 'node:path/posix';
import { isAbsolute as winAbsolute } from 'node:path/win32';
import { clearTimeout, setTimeout as delay } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const USAGE = 'Usage: --require-arch=arm64 --unpacked=<unpacked folder>';
// Bound the wait so a desktop session that never becomes ready fails the job.
const READY_MS = 30_000;

/** `--unpacked=` and required `--require-arch=` from the command line. */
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
  if (!unpacked) throw new Error(`Missing --unpacked. ${USAGE}`);
  if (!requireArch) throw new Error(`Missing --require-arch. ${USAGE}`);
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

function withTimeout(work, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = delay(() => reject(new Error(`Electron did not become ready within ${ms}ms.`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Runs the arch, binding-load and safeStorage checks.
 * `load` and `encryptionAvailable` are the real Electron calls in the CLI and fakes in tests.
 * Exit 0 only when every check passes. The lines are empty on failure so a log cannot show a false pass.
 * Only the boolean true counts: a truthy stand-in such as 1 is a failure.
 */
export async function smokeNativeModules({ arch, unpacked, requireArch, load, encryptionAvailable }) {
  if (!requireArch) return { exitCode: 1, lines: [], error: `Missing --require-arch. ${USAGE}` };
  if (arch !== requireArch) {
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

/**
 * CLI body. `electron`, `load` and `exit` are the real calls under Electron and fakes in tests.
 * Returns the exit code after calling `exit`. A missing flag is a usage error and does not wait for ready.
 */
export async function runSmokeCli({
  argv,
  arch,
  electron,
  load,
  log = (line) => console.log(line),
  error = (line) => console.error(line),
  exit = (code) => process.exit(code),
  readyTimeoutMs = READY_MS,
}) {
  let options;
  try {
    options = readSmokeOptions(argv);
  } catch (caught) {
    error(messageOf(caught));
    exit(1);
    return 1;
  }
  let code = 1;
  try {
    await withTimeout(electron.whenReady(), readyTimeoutMs);
    const result = await smokeNativeModules({
      arch,
      unpacked: options.unpacked,
      requireArch: options.requireArch,
      load,
      encryptionAvailable: () => electron.encryptionAvailable(),
    });
    for (const line of result.lines) log(line);
    if (result.error) error(result.error);
    code = result.exitCode;
  } catch (caught) {
    error(messageOf(caught));
  }
  exit(code);
  return code;
}

function invokedAsNodeScript() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    if (import.meta.url === pathToFileURL(entry).href) return true;
    const left = resolve(entry);
    const right = resolve(fileURLToPath(import.meta.url));
    return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
  } catch {
    return false;
  }
}

// process.versions.electron is set for the whole Electron process, including when a switch
// such as --no-sandbox sits in argv before this file. Plain Node must not import Electron.
if (process.versions.electron) {
  const require = createRequire(import.meta.url);
  import('electron')
    .then(async ({ app, safeStorage }) => {
      await runSmokeCli({
        // Scan every argument. A leading Electron switch is not in a fixed argv slot.
        argv: process.argv.slice(1),
        arch: process.arch,
        electron: {
          whenReady: () => app.whenReady(),
          encryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
        },
        // Require this exact packed file. The package's own resolver follows process.arch,
        // which would not prove the unpacked tree holds the arm64 binding.
        load(bindingPath) {
          require(bindingPath);
        },
        exit(code) {
          app.exit(code);
        },
      });
    })
    .catch((caught) => {
      console.error(messageOf(caught));
      process.exit(1);
    });
} else if (invokedAsNodeScript()) {
  console.error(`Run under Electron, not Node. ${USAGE}`);
  process.exit(1);
}
