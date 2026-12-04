// Checks the unpacked app that electron-builder makes (release/win-unpacked for x64,
// release/win-arm64-unpacked for arm64): what must be in the package and what must not.
// Usage: node scripts/check-package.mjs [<unpacked app folder>]
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ONNX = join('resources', 'app.asar.unpacked', 'node_modules', 'onnxruntime-node');
const RUNTIME_ROOT = join(ONNX, 'bin', 'napi-v6');
// Not open source, or for another platform: left out of the package.
const FORBIDDEN_FILES = ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll'];
const FORBIDDEN_FOLDERS = ['darwin', 'linux'];
const WINDOWS_ARCHS = ['x64', 'arm64'];

// electron-builder names the x64 tree `win-unpacked` and the arm64 tree `win-arm64-unpacked`.
// A folder with neither name is checked as x64, the package setup writes on an x64 PC.
function packageArch(dir) {
  return basename(dir) === 'win-arm64-unpacked' ? 'arm64' : 'x64';
}

/** True when `rel` is the other Windows arch's ONNX folder (`.../win32/<arch>`). */
function isOtherWindowsArch(rel, otherArch) {
  const parts = rel.split(sep);
  const at = parts.indexOf('win32');
  return at !== -1 && parts[at + 1] === otherArch && parts.length === at + 2;
}

/** Every file and folder under `dir`, as paths relative to it. */
function walk(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return [
      { rel: path.slice(base.length + 1), name: e.name, folder: e.isDirectory() },
      ...(e.isDirectory() ? walk(path, base) : []),
    ];
  });
}

/** What is wrong with the unpacked app in `dir`: an empty list when it is as it should be. */
export function checkPackage(dir) {
  const arch = packageArch(dir);
  const problems = [];
  const models = join(dir, 'resources', 'models');
  if (!existsSync(models) || readdirSync(models).length === 0)
    problems.push('resources/models is missing or empty: the embedding model is not in the package');
  if (!existsSync(join(dir, 'resources', 'LICENSE.txt')))
    problems.push("resources/LICENSE.txt is missing: the project's licence is not in the package");
  const runtime = join(RUNTIME_ROOT, 'win32', arch);
  for (const file of ['onnxruntime.dll', 'onnxruntime_binding.node']) {
    if (!existsSync(join(dir, runtime, file)))
      problems.push(
        `${join(runtime, file).split(sep).join('/')} is missing: the ONNX runtime is not unpacked from the archive`,
      );
  }
  const onnx = join(dir, ONNX);
  if (existsSync(onnx)) {
    const otherArch = WINDOWS_ARCHS.find((candidate) => candidate !== arch);
    for (const e of walk(onnx)) {
      if (!e.folder && FORBIDDEN_FILES.includes(e.name))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is not open source`);
      if (e.folder && FORBIDDEN_FOLDERS.includes(e.name))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is for another platform`);
      if (e.folder && isOtherWindowsArch(e.rel, otherArch))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is for another platform`);
    }
  }
  return problems;
}

function main() {
  const dir = resolve(
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'release', 'win-unpacked'),
  );
  if (!existsSync(dir)) {
    console.error(`No unpacked app at ${dir}: pack the installer first.`);
    process.exit(1);
  }
  const problems = checkPackage(dir);
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log(`The package at ${dir} holds what it should.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
