// Loads the packed ONNX binding for this PC under Electron and checks safeStorage can encrypt.
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/win-arm64-unpacked
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/linux-unpacked
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/mac-arm64/howdunnit.app/Contents
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { app, safeStorage } from 'electron';

const require = createRequire(import.meta.url);
const unpacked = process.argv.find((arg) => arg.startsWith('--unpacked='))?.slice('--unpacked='.length);
// basic_text is Electron's fallback when Linux has no keyring. A real keyring backend is required.
const KEYRING_BACKENDS = ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'];

function fail(message) {
  console.error(message);
  app.exit(1);
}

if (process.platform === 'darwin' && process.arch !== 'arm64') {
  fail(`process.arch is ${process.arch}; macOS support is arm64 only.`);
} else if (!unpacked) {
  fail('Missing --unpacked=<unpacked folder>.');
} else {
  const osName = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
  const arch = process.platform === 'darwin' ? 'arm64' : process.arch;
  const binding = join(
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
  if (!existsSync(binding)) {
    fail(`onnxruntime_binding.node is missing at ${binding}.`);
  } else {
    let timer;
    const ready = Promise.race([
      app.whenReady(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Electron did not become ready within 30000ms.')), 30_000);
      }),
    ]);
    ready
      .finally(() => clearTimeout(timer))
      .then(async () => {
        require(binding);
        if (process.platform === 'linux') {
          let backend;
          try {
            backend = safeStorage.getSelectedStorageBackend();
          } catch (error) {
            throw new Error('safeStorage.getSelectedStorageBackend failed.', { cause: error });
          }
          if (!KEYRING_BACKENDS.includes(backend)) {
            throw new Error(`safeStorage backend is ${backend}; a keyring is required.`);
          }
        }
        if ((await safeStorage.isAsyncEncryptionAvailable()) !== true) {
          throw new Error('safeStorage.isAsyncEncryptionAvailable is not true.');
        }
        console.log(process.arch);
        if (process.platform !== 'win32') console.log('success');
        app.exit(0);
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        const cause = error instanceof Error && error.cause instanceof Error ? ` ${error.cause.message}` : '';
        console.error(`${message}${cause}`);
        app.exit(1);
      });
  }
}
