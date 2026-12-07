// Loads the packed arm64 ONNX binding under Electron and checks safeStorage can encrypt.
//   npx electron scripts/smoke-native-modules.mjs --unpacked=release/win-arm64-unpacked
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { app, safeStorage } from 'electron';

const require = createRequire(import.meta.url);
const unpacked = process.argv.find((arg) => arg.startsWith('--unpacked='))?.slice('--unpacked='.length);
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
    if (process.arch !== 'arm64') throw new Error(`process.arch is ${process.arch}; expected arm64.`);
    if (!unpacked) throw new Error('Missing --unpacked=<unpacked folder>.');
    const binding = join(
      resolve(unpacked),
      'resources/app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/onnxruntime_binding.node',
    );
    if (!existsSync(binding)) throw new Error(`onnxruntime_binding.node is missing at ${binding}.`);
    require(binding);
    if ((await safeStorage.isAsyncEncryptionAvailable()) !== true) {
      throw new Error('safeStorage.isAsyncEncryptionAvailable is not true.');
    }
    console.log(process.arch);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
  });
