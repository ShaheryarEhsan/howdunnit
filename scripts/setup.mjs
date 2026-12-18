// npm run setup: build howdunnit on this computer and install it for the current user.
//
// The package is made here, from the cloned source, and installed from here. Nothing is downloaded through a browser.
// Windows gets the same installed app a downloaded installer would give: Start Menu entry, icon, and an uninstall entry.
// Debian and Ubuntu install the deb, which adds the AppArmor profile the sandbox needs.
// Other Linux distros copy an AppImage into ~/.local/bin and a desktop file into ~/.local/share/applications.
// macOS copies the app bundle into ~/Applications. macOS builds are Apple Silicon (arm64) only.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The oldest Node the build accepts: the floor of package.json `engines`, which is the version in .nvmrc. */
export const NODE_FLOOR = /^>=(\d+)\.(\d+)\.(\d+)/
  .exec(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines.node)
  .slice(1)
  .map(Number);

/** Architectures setup will pack. macOS is arm64 only: onnxruntime-node ships no darwin/x64 binary. */
const SUPPORTED_ARCH = {
  win32: ['x64', 'arm64'],
  linux: ['x64', 'arm64'],
  darwin: ['arm64'],
};

/** Why this computer cannot run the setup, or null when it can. */
export function hostProblem(platform, nodeVersion, arch) {
  const arches = SUPPORTED_ARCH[platform];
  if (!arches) return `howdunnit runs on Windows, Linux, and macOS (Apple Silicon); this system reports ${platform}.`;
  if (!arches.includes(arch)) {
    // The Windows sentence stays as it was: existing tests and the Windows message depend on this wording.
    if (platform === 'win32') return `howdunnit is built for 64-bit Windows (x64 and arm64); this PC reports ${arch}.`;
    if (platform === 'darwin')
      return `howdunnit on macOS is built for Apple Silicon (arm64) only; this Mac reports ${arch}.`;
    return `howdunnit is built for 64-bit Linux (x64 and arm64); this PC reports ${arch}.`;
  }
  // The app runs on the Node inside Electron 45, which is Node 24, so the build uses the same major. Development and CI
  // pin the exact version in .nvmrc; a user building from source needs that version or a later 24, the range package.json
  // `engines` names.
  const [major = 0, minor = 0, patch = 0] = nodeVersion.split('.').map(Number);
  if (major !== NODE_FLOOR[0] || minor < NODE_FLOOR[1] || (minor === NODE_FLOOR[1] && patch < NODE_FLOOR[2])) {
    return `Building howdunnit needs Node ${NODE_FLOOR.join('.')} or a later ${NODE_FLOOR[0]}; this is Node ${nodeVersion}.`;
  }
  return null;
}

function requirePackArch(platform, arch) {
  if (platform === 'darwin') {
    if (arch !== 'arm64') throw new Error(`setup packs macOS for Apple Silicon (arm64) only; got ${arch}.`);
    return;
  }
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`setup packs x64 or arm64; got ${arch}.`);
}

/** electron-builder names an x64 AppImage `x86_64`. Every other artifact uses the Node arch name. */
function artifactArch(platform, arch) {
  if (platform === 'linux' && arch === 'x64') return 'x86_64';
  return arch;
}

function artifactExt(platform) {
  if (platform === 'linux') return 'AppImage';
  if (platform === 'darwin') return 'zip';
  return 'exe';
}

/** Where electron-builder writes the packed file: the `build` config of package.json says the folder and the file name. */
export function installerPath(version, build, arch, platform = 'win32') {
  requirePackArch(platform, arch);
  if (!build?.artifactName)
    throw new Error('package.json build.artifactName is missing, so setup cannot tell which installer was packed.');
  // electron-builder's own default output folder, used when the config names none.
  const output = build.directories?.output ?? 'dist';
  return join(
    output,
    build.artifactName
      .replaceAll('${version}', version)
      .replaceAll('${arch}', artifactArch(platform, arch))
      .replaceAll('${ext}', artifactExt(platform)),
  );
}

/**
 * The unpacked macOS bundle electron-builder writes next to the zip.
 * `getArchSuffix` omits the arch when it equals `mac.defaultArch`, and an unset default is x64, so arm64 with
 * `defaultArch: "arm64"` lands in `mac/` and arm64 with no default lands in `mac-arm64/`.
 */
export function packedMacApp(build, productName, arch) {
  const output = build?.directories?.output ?? 'dist';
  const configured = build?.mac?.defaultArch;
  const defaultArch = configured ? configured : 'x64';
  const folder = arch === defaultArch ? 'mac' : `mac-${arch}`;
  return join(output, folder, `${productName}.app`);
}

/** True when os-release names Debian or Ubuntu, including a derivative whose ID_LIKE lists one of them. */
export function isDebianLike(releaseText) {
  const text = releaseText ?? (existsSync('/etc/os-release') ? readFileSync('/etc/os-release', 'utf8') : '');
  for (const raw of text.split('\n')) {
    const match = /^(ID|ID_LIKE)=(.*)$/.exec(raw.trim());
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    for (const part of value.split(/\s+/)) if (part === 'debian' || part === 'ubuntu') return true;
  }
  return false;
}

/** The commands, in order. Windows builds, packs NSIS, and runs it. Linux and macOS build and pack; install is a file copy. */
export function setupSteps(version, build, arch, platform = 'win32', debianLike = false) {
  requirePackArch(platform, arch);
  const buildStep = { label: 'Building the app', command: 'npm', args: ['run', 'build'], shell: true };
  if (platform === 'linux') {
    const target = debianLike ? 'deb' : 'AppImage';
    return [
      buildStep,
      {
        label: debianLike ? 'Packing the deb' : 'Packing the AppImage',
        command: 'npx',
        args: ['electron-builder', '--linux', target, `--${arch}`, '--publish', 'never'],
        shell: true,
      },
    ];
  }
  if (platform === 'darwin') {
    return [
      buildStep,
      {
        label: 'Packing the app',
        command: 'npx',
        // The package signs ad hoc (`mac.identity` is "-"). Do not search the keychain for a certificate.
        args: ['electron-builder', '--mac', 'zip', '--arm64', '--publish', 'never'],
        shell: true,
        env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
      },
    ];
  }
  return [
    buildStep,
    {
      label: 'Packing the installer',
      command: 'npx',
      args: ['electron-builder', '--win', 'nsis', `--${arch}`, '--publish', 'never'],
      shell: true,
    },
    {
      label: 'Installing for your user',
      command: installerPath(version, build, arch, 'win32'),
      args: ['/S'],
      shell: false,
    },
  ];
}

/** The Start Menu shortcut the installer makes. */
export function startMenuShortcut(appData) {
  return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'howdunnit.lnk');
}

/** Where the current user's install goes. A space in `home` stays inside one path segment. */
export function installLocation(platform, home, productName) {
  if (platform === 'linux') {
    return {
      executable: join(home, '.local', 'bin', `${productName}.AppImage`),
      desktop: join(home, '.local', 'share', 'applications', `${productName}.desktop`),
    };
  }
  if (platform === 'darwin') return { app: join(home, 'Applications', `${productName}.app`) };
  throw new Error(`installLocation does not support ${platform}.`);
}

/** Quoted Exec argument, then key-file encoding. A literal backslash is four backslashes in the file. */
function escapeExec(exec) {
  const value = String(exec)
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('$', '\\$')
    .replaceAll('`', '\\`')
    .replaceAll('%', '%%')
    .replaceAll('\\', '\\\\');
  return `"${value}"`;
}

function installedIcon(home, productName) {
  return join(home, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', `${productName}.png`);
}

function linuxDesktopExec(exec) {
  const script = `if [ -n "$DISPLAY" ]; then exec ${escapeExec(exec)} --ozone-platform=x11; else echo "Howdunnit needs XWayland (DISPLAY) so the meeting bar can stay above other windows." >&2; exit 1; fi`;
  return `sh -c ${escapeExec(script)}`;
}

function desktopEntry(productName, exec, iconName) {
  const icon = iconName ? `Icon=${iconName}\n` : '';
  // The menu starts under XWayland when DISPLAY is set. Without it, say why instead of Electron's missing-server exit.
  return `[Desktop Entry]\nType=Application\nName=${productName}\nExec=${linuxDesktopExec(exec)}\n${icon}Terminal=false\nCategories=Development;\n`;
}

function debArtifact(version, build, arch) {
  const output = build?.directories?.output ?? 'dist';
  const archName = arch === 'x64' ? 'amd64' : arch;
  const file = (build?.artifactName ?? 'howdunnit-Setup-${version}-${arch}.${ext}')
    .replaceAll('${version}', version)
    .replaceAll('${arch}', archName)
    .replaceAll('${ext}', 'deb');
  return join(output, file);
}

/** Write beside the target, then rename over it, so a failed copy leaves the installed file as it was. */
function installExecutable(source, dest) {
  const partial = `${dest}.${randomBytes(6).toString('hex')}.partial`;
  try {
    copyFileSync(source, partial);
    chmodSync(partial, 0o755);
    renameSync(partial, dest);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/** Copy the packed file into the user install location, replacing anything already there. */
export function placeInstall(platform, home, productName, source) {
  const location = installLocation(platform, home, productName);
  if (platform === 'linux') {
    mkdirSync(dirname(location.executable), { recursive: true });
    mkdirSync(dirname(location.desktop), { recursive: true });
    installExecutable(source.artifact, location.executable);
    let iconName;
    if (source.icon && existsSync(source.icon)) {
      const iconFile = installedIcon(home, productName);
      mkdirSync(dirname(iconFile), { recursive: true });
      copyFileSync(source.icon, iconFile);
      iconName = productName;
    }
    writeFileSync(location.desktop, desktopEntry(productName, location.executable, iconName));
    return;
  }
  if (platform === 'darwin') {
    const dest = location.app;
    const parent = dirname(dest);
    mkdirSync(parent, { recursive: true });
    // Same directory as the installed app, so the rename stays on one filesystem.
    const staging = join(parent, `.${productName}.${randomBytes(6).toString('hex')}.app`);
    try {
      cpSync(source.appBundle, staging, { recursive: true, verbatimSymlinks: true });
    } catch (error) {
      rmSync(staging, { recursive: true, force: true });
      throw error;
    }
    const backup = join(parent, `.${productName}.previous.app`);
    rmSync(backup, { recursive: true, force: true });
    let moved = false;
    try {
      if (existsSync(dest)) {
        renameSync(dest, backup);
        moved = true;
      }
      renameSync(staging, dest);
    } catch (error) {
      rmSync(staging, { recursive: true, force: true });
      if (moved && existsSync(backup) && !existsSync(dest)) renameSync(backup, dest);
      throw error;
    }
    rmSync(backup, { recursive: true, force: true });
    return;
  }
  throw new Error(`placeInstall does not support ${platform}.`);
}

function openCommand(platform, target, env = {}) {
  if (platform === 'win32') {
    return { command: 'cmd.exe', args: ['/d', '/c', 'start', '""', `"${target}"`], windowsVerbatimArguments: true };
  }
  if (platform === 'darwin') return { command: 'open', args: [target] };
  if ((env.DISPLAY ?? '') !== '') return { command: target, args: ['--ozone-platform=x11'] };
  return { command: target, args: [] };
}

function launchEnv(env) {
  const next = { ...env };
  delete next.ELECTRON_RUN_AS_NODE;
  return next;
}

function fileExists(ctx, target) {
  return ctx.exists ? ctx.exists(target) : existsSync(target);
}

export function runSteps(steps, spawnSyncImpl, cwd, log = () => {}) {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    log(`\n[${i + 1}/${steps.length}] ${step.label}...`);
    const result = spawnSyncImpl(step.command, step.args, {
      cwd,
      stdio: 'inherit',
      shell: step.shell,
      env: step.env ? { ...process.env, ...step.env } : undefined,
    });
    if (result.status !== 0) return { ok: false, failedAt: i, status: result.status, error: result.error };
  }
  return { ok: true };
}

function launch(ctx, platform, target) {
  const open = openCommand(platform, target, ctx.env);
  const child = ctx.spawn(open.command, open.args, {
    detached: true,
    stdio: 'ignore',
    env: launchEnv(ctx.env),
    windowsVerbatimArguments: open.windowsVerbatimArguments === true,
  });
  if (typeof child.on === 'function') child.on('error', () => {});
  child.unref();
}

/**
 * Build, pack, and install. Returns an exit code. A failed step or a missing packed file does not write the install.
 * `env.HOWDUNNIT_SETUP_NO_OPEN=1` installs without launching the app (no display, sound device, or admin prompt).
 */
export function performSetup(ctx) {
  const problem = hostProblem(ctx.platform, ctx.nodeVersion, ctx.arch);
  if (problem) return { code: 1, problem, changed: false, opened: false };
  const debianLike = ctx.platform === 'linux' && ctx.debianLike === true;
  const steps = setupSteps(ctx.version, ctx.build, ctx.arch, ctx.platform, debianLike);
  const run = runSteps(steps, ctx.spawnSync, ctx.cwd, ctx.log ?? (() => {}));
  if (!run.ok) return { code: 1, failedStep: steps[run.failedAt], run, changed: false, opened: false };

  const open = ctx.env.HOWDUNNIT_SETUP_NO_OPEN !== '1';
  if (ctx.platform === 'win32') {
    const appData = ctx.appData ?? '';
    const shortcut = startMenuShortcut(appData);
    if (appData && fileExists(ctx, shortcut) && open) {
      launch(ctx, 'win32', shortcut);
      return { code: 0, changed: true, opened: true };
    }
    return { code: 0, changed: true, opened: false };
  }

  if (debianLike) return installDebianPackage(ctx, open);

  const artifact = join(ctx.cwd, installerPath(ctx.version, ctx.build, ctx.arch, ctx.platform));
  const bundle =
    ctx.platform === 'darwin' ? join(ctx.cwd, packedMacApp(ctx.build, ctx.productName, ctx.arch)) : undefined;
  if (!fileExists(ctx, artifact) || (bundle && !fileExists(ctx, bundle))) {
    return { code: 1, changed: false, opened: false, missing: true };
  }
  const iconFile = ctx.build?.linux?.icon ? join(ctx.cwd, ctx.build.linux.icon) : undefined;
  try {
    placeInstall(ctx.platform, ctx.home, ctx.productName, {
      artifact,
      appBundle: bundle,
      icon: iconFile && fileExists(ctx, iconFile) ? iconFile : undefined,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      code: 1,
      changed: true,
      opened: false,
      installError: `Installing failed: ${detail}. The new AppImage may already be in place.`,
    };
  }
  if (!open) return { code: 0, changed: true, opened: false };
  const location = installLocation(ctx.platform, ctx.home, ctx.productName);
  launch(ctx, ctx.platform, ctx.platform === 'linux' ? location.executable : location.app);
  return { code: 0, changed: true, opened: true };
}

function installDebianPackage(ctx, open) {
  const deb = join(ctx.cwd, debArtifact(ctx.version, ctx.build, ctx.arch));
  if (!fileExists(ctx, deb)) return { code: 1, changed: false, opened: false, missing: true };
  const log = ctx.log ?? (() => {});
  log("Installing the deb needs sudo: it adds the AppArmor profile that keeps Chromium's sandbox on.");
  const installed = ctx.spawnSync('sudo', ['apt-get', 'install', '-y', deb], {
    cwd: ctx.cwd,
    stdio: 'inherit',
    shell: false,
  });
  if (installed?.error?.code === 'ENOENT') return { code: 1, changed: false, opened: false, sudoMissing: true };
  if (!installed || installed.status !== 0) return { code: 1, changed: false, opened: false, sudoFailed: true };
  const legacy = installLocation('linux', ctx.home, ctx.productName);
  if (legacy.executable) rmSync(legacy.executable, { force: true });
  if (legacy.desktop) rmSync(legacy.desktop, { force: true });
  const installedDeb = { installedAt: '/usr/bin/howdunnit', installMode: 'deb' };
  if (!open) return { code: 0, changed: true, opened: false, ...installedDeb };
  launch(ctx, 'linux', '/usr/bin/howdunnit');
  return { code: 0, changed: true, opened: true, ...installedDeb };
}

/** The lines `main` prints. A deb install names /usr/bin/howdunnit, not the AppImage setup removes. */
export function setupResultText(result, info) {
  if (result.problem) return { error: result.problem };
  if (result.code !== 0) {
    if (result.installError) return { error: result.installError };
    if (result.sudoMissing) {
      return { error: '\nsudo was not found, so the deb was not installed. Nothing else was changed.' };
    }
    if (result.sudoFailed) {
      return {
        error: '\nInstalling the deb was cancelled or sudo apt-get install failed. Nothing else was changed.',
      };
    }
    if (result.failedStep) {
      const run = result.run;
      return {
        error: `\n${result.failedStep.label} failed${run.error ? `: ${run.error.message}` : ` (exit code ${run.status})`}. Nothing else was changed.`,
      };
    }
    return { error: '\nThe packed file is missing. Nothing else was changed.' };
  }
  if (info.platform === 'win32') {
    return {
      log: result.opened
        ? `\nhowdunnit ${info.version} is installed and opening. Next time, open it from the Start Menu.`
        : `\nhowdunnit ${info.version} is installed. Open it from the Start Menu.`,
    };
  }
  const location = installLocation(info.platform, info.home, info.productName);
  const where = result.installedAt ?? (info.platform === 'linux' ? location.executable : location.app);
  return {
    log: result.opened
      ? `\nhowdunnit ${info.version} is installed and opening from ${where}.`
      : `\nhowdunnit ${info.version} is installed at ${where}.`,
  };
}

function main() {
  const { version, build } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const result = performSetup({
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.versions.node,
    version,
    build,
    productName: build.productName,
    debianLike: process.platform === 'linux' && isDebianLike(),
    env: process.env,
    appData: process.env.APPDATA ?? '',
    home: homedir(),
    cwd: root,
    log: (line) => console.log(line),
    spawnSync,
    spawn,
  });
  const text = setupResultText(result, {
    platform: process.platform,
    version,
    home: homedir(),
    productName: build.productName,
  });
  if (text.error) {
    console.error(text.error);
    process.exit(1);
  }
  console.log(text.log);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
