// Loads the packed ONNX binding for this PC under Electron and checks safeStorage can encrypt.
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/win-arm64-unpacked
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/linux-unpacked
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/mac-arm64/howdunnit.app/Contents
import { createRequire } from 'node:module';
import { clearTimeout, setTimeout } from 'node:timers';
import { app, safeStorage } from 'electron';
import { bindingProblem } from './native-binding.mjs';

const require = createRequire(import.meta.url);
const unpacked = process.argv.find((arg) => arg.startsWith('--unpacked='))?.slice('--unpacked='.length);
// basic_text is Electron's fallback when Linux has no keyring. A real keyring backend is required.
const KEYRING_BACKENDS = ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'];

function fail(message) {
  console.error(message);
  app.exit(1);
}

const problem = bindingProblem(unpacked, process.platform, process.arch);
if (!problem.ok) {
  fail(problem.message);
} else {
  const binding = problem.binding;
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
