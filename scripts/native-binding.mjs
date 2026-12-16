// Where the packed ONNX binding lives, and whether that file is there.
// The smoke script imports this and then loads it under Electron.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The ONNX folder for a Node `process.platform` value. */
export function runtimeOs(platform) {
  if (platform === 'win32') return 'win32';
  if (platform === 'darwin') return 'darwin';
  return 'linux';
}

/** Absolute path of `onnxruntime_binding.node` inside an unpacked app. macOS is arm64 only. */
export function packedBindingPath(unpacked, platform, arch) {
  const osName = runtimeOs(platform);
  const useArch = platform === 'darwin' ? 'arm64' : arch;
  return join(
    resolve(unpacked),
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    osName,
    useArch,
    'onnxruntime_binding.node',
  );
}

/** Why this unpacked app cannot be smoked, or `{ ok: true, binding }` when the binding file is present. */
export function bindingProblem(unpacked, platform, arch) {
  if (platform === 'darwin' && arch !== 'arm64') {
    return { ok: false, message: `process.arch is ${arch}; macOS support is arm64 only.` };
  }
  if (!unpacked) return { ok: false, message: 'Missing --unpacked=<unpacked folder>.' };
  const binding = packedBindingPath(unpacked, platform, arch);
  if (!existsSync(binding)) {
    return { ok: false, binding, message: `onnxruntime_binding.node is missing at ${binding}.` };
  }
  return { ok: true, binding };
}
