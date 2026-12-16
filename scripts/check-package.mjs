// Checks the unpacked app that electron-builder makes (release/win-unpacked for x64,
// release/win-arm64-unpacked for arm64): what must be in the package and what must not.
// Usage: node scripts/check-package.mjs [<unpacked app folder>] [--arch=x64|arm64]
import { asarLeakProblems, listAsarEntries } from './mac-package.mjs';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ONNX = join('resources', 'app.asar.unpacked', 'node_modules', 'onnxruntime-node');
const RUNTIME_ROOT = join(ONNX, 'bin', 'napi-v6');
// Not open source, or for another platform: left out of the package.
const FORBIDDEN_FILES = ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll'];
const FORBIDDEN_FOLDERS = ['darwin', 'linux'];
const WINDOWS_ARCHS = ['x64', 'arm64'];
const USAGE = 'Usage: node scripts/check-package.mjs [<unpacked app folder>] [--arch=x64|arm64]';

/** The `--arch=` value on the command line, or undefined when the flag was omitted. */
export function readArchOption(argv) {
  let arch;
  for (const arg of argv) {
    if (!arg.startsWith('--arch=')) continue;
    if (arch !== undefined) throw new Error('--arch was given more than once.');
    arch = arg.slice('--arch='.length);
  }
  if (arch !== undefined && arch !== 'x64' && arch !== 'arm64')
    throw new Error(`--arch must be x64 or arm64; got ${arch}.`);
  return arch;
}

/** The folder and `--arch=` on the command line. Any other `--` flag is refused. */
export function parseArgs(argv) {
  for (const arg of argv) {
    if (arg.startsWith('--') && !arg.startsWith('--arch=')) throw new Error(`Unknown flag ${arg}.\n${USAGE}`);
  }
  const arch = readArchOption(argv);
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  if (positional.length > 1) throw new Error('check-package takes one unpacked folder.');
  return { folder: positional[0], arch };
}

// electron-builder names the x64 tree `win-unpacked` and the arm64 tree `win-arm64-unpacked`.
// `--arch=` overrides that. A folder with neither name is the one Windows arch it actually holds,
// or x64 when it holds neither (the shape of an empty fixture).
function packageArch(dir, override) {
  if (override != null) return override;
  const name = basename(dir);
  if (name === 'win-arm64-unpacked') return 'arm64';
  if (name === 'win-unpacked') return 'x64';
  const present = WINDOWS_ARCHS.filter((candidate) => existsSync(join(dir, RUNTIME_ROOT, 'win32', candidate)));
  if (present.length === 1) return present[0];
  if (present.length > 1) return null;
  return 'x64';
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

/** What is wrong with the unpacked app in `dir`: an empty list when it is as it should be.
 *  `arch` is the `--arch=` override (`x64` or `arm64`); omit it to infer the arch. */
export function checkPackage(dir, arch) {
  const resolved = packageArch(dir, arch);
  const problems = [];
  const models = join(dir, 'resources', 'models');
  if (!existsSync(models) || readdirSync(models).length === 0)
    problems.push('resources/models is missing or empty: the embedding model is not in the package');
  if (!existsSync(join(dir, 'resources', 'LICENSE.txt')))
    problems.push("resources/LICENSE.txt is missing: the project's licence is not in the package");
  if (resolved == null) {
    problems.push('win32 holds both x64 and arm64, so the architecture is ambiguous; pass --arch=x64 or --arch=arm64');
  } else {
    const runtime = join(RUNTIME_ROOT, 'win32', resolved);
    for (const file of ['onnxruntime.dll', 'onnxruntime_binding.node']) {
      if (!existsSync(join(dir, runtime, file)))
        problems.push(
          `${join(runtime, file).split(sep).join('/')} is missing: the ONNX runtime is not unpacked from the archive`,
        );
    }
  }
  const asar = join(dir, 'resources', 'app.asar');
  if (existsSync(asar)) problems.push(...asarLeakProblems(listAsarEntries(asar)));
  const onnx = join(dir, ONNX);
  if (existsSync(onnx)) {
    const otherArch = resolved == null ? null : WINDOWS_ARCHS.find((candidate) => candidate !== resolved);
    for (const e of walk(onnx)) {
      if (!e.folder && FORBIDDEN_FILES.includes(e.name))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is not open source`);
      if (e.folder && FORBIDDEN_FOLDERS.includes(e.name))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is for another platform`);
      if (otherArch && e.folder && isOtherWindowsArch(e.rel, otherArch))
        problems.push(`${e.rel.split(sep).join('/')} is in the package, and is for another platform`);
    }
  }
  return problems;
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const dir = resolve(parsed.folder ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'release', 'win-unpacked'));
  if (!existsSync(dir)) {
    console.error(`No unpacked app at ${dir}: pack the installer first.`);
    process.exit(1);
  }
  const problems = checkPackage(dir, parsed.arch);
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log(`The package at ${dir} holds what it should.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
