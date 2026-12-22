import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostProblem, installerPath, packedMacApp, setupSteps, startMenuShortcut } from '../../scripts/setup.mjs';
import pkg from '../../package.json';
import { tempDir } from '../helpers/temp';

const name = pkg.build.productName;

type PlaceSource = { artifact?: string; appBundle?: string; icon?: string };
type Location = { executable?: string; desktop?: string; app?: string };
type Opened = { command: string; args: string[]; options: { env?: NodeJS.ProcessEnv; detached?: boolean } };
type SetupResult = {
  code: number;
  changed?: boolean;
  opened?: boolean;
  installError?: string;
  sudoFailed?: boolean;
  sudoMissing?: boolean;
  installedAt?: string;
  installMode?: string;
};
type SetupInfo = { platform: string; version: string; home: string; productName: string };
type PerformCtx = {
  debianLike?: boolean;
  platform: string;
  arch: string;
  nodeVersion: string;
  version: string;
  build: typeof pkg.build;
  productName: string;
  env: NodeJS.ProcessEnv;
  appData?: string;
  home?: string;
  cwd: string;
  exists?: (path: string) => boolean;
  spawnSync?: (command: string, args: string[], options: unknown) => { status: number | null; error?: Error };
  spawn?: (command: string, args: string[], options: Opened['options']) => { unref: () => void };
  log?: (line: string) => void;
};
type SetupExtras = {
  isDebianLike?: (text: string) => boolean;
  setupSteps?: (...args: unknown[]) => { command: string; args: string[] }[];
  installLocation?: (platform: string, home: string, productName: string) => Location;
  placeInstall?: (platform: string, home: string, productName: string, source: PlaceSource) => void;
  packedMacApp?: (build: typeof pkg.build, productName: string, arch: string) => string;
  performSetup?: (ctx: PerformCtx) => SetupResult;
  setupResultText?: (result: SetupResult, info: SetupInfo) => { error?: string; log?: string };
};

async function loadExtras(): Promise<SetupExtras> {
  return (await import('../../scripts/setup.mjs')) as SetupExtras;
}

function required<T>(value: T | undefined, exportName: string): T {
  if (value === undefined) throw new Error(`${exportName} is not exported from scripts/setup.mjs`);
  return value;
}

function execLine(text: string): string {
  const line = text.split('\n').find((entry) => entry.startsWith('Exec='));
  if (!line) throw new Error('desktop file has no Exec line');
  return line;
}

/**
 * Quoted Exec value from the Desktop Entry spec. Escape \ " $ ` inside the quotes, write % as %%,
 * then double every backslash for the key-file encoding.
 */
function expectedExecLine(execPath: string): string {
  const value = execPath
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('$', '\\$')
    .replaceAll('`', '\\`')
    .replaceAll('%', '%%')
    .replaceAll('\\', '\\\\');
  return `Exec="${value}"`;
}

function validateDesktopFile(file: string): void {
  const probe = spawnSync('desktop-file-validate', ['--version'], { encoding: 'utf8' });
  if (probe.error && (probe.error as NodeJS.ErrnoException).code === 'ENOENT') {
    console.log('skipped: desktop-file-validate is not installed');
    return;
  }
  const result = spawnSync('desktop-file-validate', [file], { encoding: 'utf8' });
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
}

describe('npm run setup', () => {
  it('names an old Node on Windows, Linux and Apple Silicon, and accepts a Node in the engines range', () => {
    for (const old of ['20.19.0', '22.17.1', '24.0.0', '24.11.0', '24.22.0']) {
      expect(hostProblem('win32', old, 'x64'), old).toContain(old);
      expect(hostProblem('linux', old, 'x64'), `linux ${old}`).toContain(old);
      expect(hostProblem('darwin', old, 'arm64'), `darwin ${old}`).toContain(old);
    }
    expect(hostProblem('win32', '25.0.0', 'x64')).toMatch(/25\.0\.0/);
    for (const ok of ['24.22.1', '24.22.2', '24.23.0', '24.99.9']) {
      expect(hostProblem('win32', ok, 'x64'), ok).toBeNull();
      expect(hostProblem('linux', ok, 'x64'), `linux ${ok}`).toBeNull();
      expect(hostProblem('darwin', ok, 'arm64'), `darwin ${ok}`).toBeNull();
    }
  });

  it('accepts 64-bit Linux and Apple Silicon, and names an unsupported arch', () => {
    expect(hostProblem('linux', '24.22.1', 'x64')).toBeNull();
    expect(hostProblem('linux', '24.22.1', 'arm64')).toBeNull();
    expect(hostProblem('darwin', '24.22.1', 'arm64')).toBeNull();
    expect(hostProblem('darwin', '24.22.1', 'x64')).toMatch(/x64/);
    expect(hostProblem('linux', '24.22.1', 'ia32')).toMatch(/ia32/);
    expect(hostProblem('darwin', '24.22.1', 'ia32')).toMatch(/ia32/);
    expect(hostProblem('freebsd', '24.22.1', 'x64')).not.toBeNull();
  });

  it('allows an arm64 Windows PC and refuses any other architecture, naming the one it found', () => {
    expect(hostProblem('win32', '24.22.1', 'arm64')).toBeNull();
    expect(hostProblem('win32', '24.22.1', 'ia32')).toMatch(/ia32/);
    expect(hostProblem('win32', '24.22.1', 'arm')).toMatch(/reports arm\./);
    expect(hostProblem('win32', '24.22.1', undefined as unknown as string)).not.toBeNull();
  });

  it('refuses to pack an arch other than x64 or arm64', () => {
    expect(() => setupSteps('1.2.3', pkg.build, 'ia32')).toThrow(/ia32/);
    expect(() => installerPath('1.2.3', pkg.build, undefined as unknown as string)).toThrow(/x64 or arm64/);
  });

  it('builds, packs the x64 installer, then runs that installer silently, in that order', () => {
    const steps = setupSteps('9.8.7', pkg.build, 'x64');
    expect(steps.map((s) => [s.command, ...s.args].join(' '))).toEqual([
      'npm run build',
      'npx electron-builder --win nsis --x64 --publish never',
      `${join('release', 'howdunnit-Setup-9.8.7-x64.exe')} /S`,
    ]);
    // npm and npx are .cmd files on Windows and need a shell; the installer is run directly.
    expect(steps.map((s) => s.shell)).toEqual([true, true, false]);
  });

  it('packs an arm64 Windows PC with --arm64 and an installer name that cannot collide with x64', () => {
    const steps = setupSteps('9.8.7', pkg.build, 'arm64');
    expect(steps.map((s) => [s.command, ...s.args].join(' '))).toEqual([
      'npm run build',
      'npx electron-builder --win nsis --arm64 --publish never',
      `${join('release', 'howdunnit-Setup-9.8.7-arm64.exe')} /S`,
    ]);
    expect(steps.map((s) => s.shell)).toEqual([true, true, false]);
  });

  it('takes the installer path from the builder config, so a packaging rename cannot leave setup looking for a missing file', () => {
    const installer = (build: object, arch = 'x64') => setupSteps('1.2.3', build, arch)[2].command;
    expect(installer({ directories: { output: 'out-dir' }, artifactName: 'app_${version}_setup.${ext}' })).toBe(
      join('out-dir', 'app_1.2.3_setup.exe'),
    );
    // electron-builder writes to dist when the config names no output folder.
    expect(installer({ artifactName: 'a-${version}.${ext}' })).toBe(join('dist', 'a-1.2.3.exe'));
    expect(
      installer(
        { directories: { output: 'release' }, artifactName: 'howdunnit-Setup-${version}-${arch}.${ext}' },
        'x64',
      ),
    ).toBe(join('release', 'howdunnit-Setup-1.2.3-x64.exe'));
    expect(
      installer(
        { directories: { output: 'release' }, artifactName: 'howdunnit-Setup-${version}-${arch}.${ext}' },
        'arm64',
      ),
    ).toBe(join('release', 'howdunnit-Setup-1.2.3-arm64.exe'));
    expect(() => installer({ directories: { output: 'release' } })).toThrow(/artifactName/);
  });

  it('opens the app through the Start Menu shortcut the installer makes', () => {
    expect(startMenuShortcut('C:\\Users\\a\\AppData\\Roaming')).toBe(
      join(
        'C:\\Users\\a\\AppData\\Roaming',
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        `${pkg.build.productName}.lnk`,
      ),
    );
  });

  it('packs a Linux AppImage for the host arch and no Windows installer', () => {
    for (const [arch, artifactArch] of [
      ['x64', 'x86_64'],
      ['arm64', 'arm64'],
    ] as const) {
      const steps = setupSteps('9.8.7', pkg.build, arch, 'linux');
      expect(steps.map((s) => [s.command, ...s.args].join(' '))).toEqual([
        'npm run build',
        `npx electron-builder --linux AppImage --${arch} --publish never`,
      ]);
      expect(steps.map((s) => s.shell)).toEqual([true, true]);
      expect(steps.flatMap((s) => s.args)).not.toContain('--win');
      expect(installerPath('9.8.7', pkg.build, arch, 'linux')).toBe(
        join('release', `howdunnit-Setup-9.8.7-${artifactArch}.AppImage`),
      );
    }
    // electron-builder's default AppImage runtime (toolset 0.0.0) dlopens libfuse.so.2, which Ubuntu 24.04 does not ship.
    expect(pkg.build.toolsets.appimage).toBe('1.0.3');
  });

  it('packs an Apple Silicon macOS zip and refuses an Intel Mac', () => {
    const steps = setupSteps('9.8.7', pkg.build, 'arm64', 'darwin');
    expect(steps.map((s) => [s.command, ...s.args].join(' '))).toEqual([
      'npm run build',
      'npx electron-builder --mac zip --arm64 --publish never',
    ]);
    expect(steps.map((s) => s.shell)).toEqual([true, true]);
    expect(steps[1].env).toMatchObject({ CSC_IDENTITY_AUTO_DISCOVERY: 'false' });
    expect(steps.flatMap((s) => s.args)).not.toContain('--win');
    expect(steps.flatMap((s) => s.args)).not.toContain('--x64');
    const packed = installerPath('9.8.7', pkg.build, 'arm64', 'darwin');
    expect(packed.endsWith('.zip') || packed.endsWith('.dmg')).toBe(true);
    expect(packed).toBe(join('release', 'howdunnit-Setup-9.8.7-arm64.zip'));
    // defaultArch arm64: electron-builder writes release/mac, with no arch suffix.
    expect(packedMacApp(pkg.build, name, 'arm64')).toBe(join('release', 'mac', `${name}.app`));
    // With defaultArch unset, x64 is the default, so arm64 keeps the suffix.
    expect(packedMacApp({ directories: { output: 'release' } } as typeof pkg.build, name, 'arm64')).toBe(
      join('release', 'mac-arm64', `${name}.app`),
    );
    expect(() => setupSteps('9.8.7', pkg.build, 'x64', 'darwin')).toThrow(/x64/);
    expect(() => installerPath('9.8.7', pkg.build, 'x64', 'darwin')).toThrow(/x64/);
  });

  it('names the Linux desktop file so the open window ties to its menu entry', () => {
    expect((pkg as { desktopName?: string }).desktopName).toBe(`${name}.desktop`);
    expect(pkg.build.linux).not.toHaveProperty('desktopName');
    expect((pkg.build.linux as { syncDesktopName?: boolean }).syncDesktopName).toBe(true);
  });

  it('names install paths under a home folder that contains a space', async () => {
    const { installLocation } = await loadExtras();
    const locate = required(installLocation, 'installLocation');
    const linuxHome = join('/home/someone', 'My Folder');
    const linux = locate('linux', linuxHome, name);
    expect(linux.executable).toBe(join(linuxHome, '.local', 'bin', `${name}.AppImage`));
    expect(linux.desktop).toBe(join(linuxHome, '.local', 'share', 'applications', `${name}.desktop`));
    const macHome = join('/Users/someone', 'My Folder');
    const mac = locate('darwin', macHome, name);
    expect(mac.app).toBe(join(macHome, 'Applications', `${name}.app`));
  });

  it('installs the Linux AppImage, points the desktop file at it, and replaces that install on a second run', async () => {
    const { installLocation, placeInstall } = await loadExtras();
    const locate = required(installLocation, 'installLocation');
    const place = required(placeInstall, 'placeInstall');
    const home = join(tempDir('setup-linux-'), 'My Folder');
    const artifact = join(tempDir('setup-artifact-'), 'howdunnit-Setup-9.8.7-x86_64.AppImage');
    const icon = join(tempDir('setup-icon-src-'), 'icon.png');
    writeFileSync(artifact, 'first-bytes');
    writeFileSync(icon, 'icon-bytes');
    chmodSync(artifact, 0o644);
    const location = locate('linux', home, name);
    place('linux', home, name, { artifact, icon });
    expect(readFileSync(location.executable!, 'utf8')).toBe('first-bytes');
    if (process.platform !== 'win32') expect(statSync(location.executable!).mode & 0o111).toBe(0o111);
    const line = execLine(readFileSync(location.desktop!, 'utf8'));
    expect(line).toBe(expectedExecLine(location.executable!));
    expect(line.startsWith('Exec="')).toBe(true);
    expect(line).not.toContain('sh -c');
    expect(line).not.toContain('--ozone-platform=x11');
    expect(line).toContain('My Folder');
    expect(readFileSync(location.desktop!, 'utf8')).toContain(`Icon=${name}`);
    const installedIcon = join(home, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', `${name}.png`);
    expect(readFileSync(installedIcon, 'utf8')).toBe('icon-bytes');
    writeFileSync(artifact, 'second-bytes');
    writeFileSync(icon, 'icon-bytes-2');
    place('linux', home, name, { artifact, icon });
    expect(readFileSync(location.executable!, 'utf8')).toBe('second-bytes');
    expect(
      readdirSync(join(home, '.local', 'share', 'applications')).filter((entry) => entry.endsWith('.desktop')),
    ).toEqual([`${name}.desktop`]);
  });

  it('keeps a backslash in the install path inside the desktop file', async () => {
    const { installLocation, placeInstall } = await loadExtras();
    const locate = required(installLocation, 'installLocation');
    const place = required(placeInstall, 'placeInstall');
    const home = join(tempDir('setup-backslash-'), 'a\\b');
    const artifact = join(tempDir('setup-backslash-art-'), 'app.AppImage');
    writeFileSync(artifact, 'bytes');
    place('linux', home, name, { artifact });
    const location = locate('linux', home, name);
    expect(location.executable).toContain('a\\b');
    expect(execLine(readFileSync(location.desktop!, 'utf8'))).toBe(expectedExecLine(location.executable!));
    expect(expectedExecLine('a\\b"c%d$e`f')).toBe('Exec="a\\\\\\\\b\\\\"c%%d\\\\$e\\\\`f"');
  });

  it('escapes a home path that contains a backslash, quote, percent, dollar, or backtick', async () => {
    const { installLocation, placeInstall } = await loadExtras();
    const locate = required(installLocation, 'installLocation');
    const place = required(placeInstall, 'placeInstall');
    // Windows file names cannot contain a quote. The other characters, and backslash separators, still run there.
    const segment = process.platform === 'win32' ? 'a%b$c`d' : 'a\\b"c%d$e`f';
    const home = join(tempDir('setup-exec-'), segment);
    const artifact = join(tempDir('setup-exec-art-'), 'app.AppImage');
    writeFileSync(artifact, 'bytes');
    place('linux', home, name, { artifact });
    const location = locate('linux', home, name);
    const line = execLine(readFileSync(location.desktop!, 'utf8'));
    expect(line).toBe(expectedExecLine(location.executable!));
    expect(line).not.toBe(`Exec="${location.executable}"`);
    validateDesktopFile(location.desktop!);
  });

  it('copies the macOS app into the home Applications folder and replaces the previous bundle', async () => {
    const { placeInstall } = await loadExtras();
    const place = required(placeInstall, 'placeInstall');
    const home = join(tempDir('setup-mac-'), 'My Folder');
    const bundle = join(tempDir('setup-bundle-'), `${name}.app`);
    const binary = join(bundle, 'Contents', 'MacOS', name);
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(binary, 'first-mach-o');
    place('darwin', home, name, { appBundle: bundle });
    const installed = join(home, 'Applications', `${name}.app`);
    expect(readFileSync(join(installed, 'Contents', 'MacOS', name), 'utf8')).toBe('first-mach-o');
    const framework = join(bundle, 'Contents', 'Frameworks', 'ReactiveObjC.framework');
    mkdirSync(join(framework, 'Versions', 'A'), { recursive: true });
    writeFileSync(join(framework, 'Versions', 'A', 'Resources'), 'icu');
    symlinkSync('Versions/A/Resources', join(framework, 'Resources'));
    place('darwin', home, name, { appBundle: bundle });
    const link = join(installed, 'Contents', 'Frameworks', 'ReactiveObjC.framework', 'Resources');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const target = readlinkSync(link);
    expect(target.replaceAll('\\', '/')).toBe('Versions/A/Resources');
    writeFileSync(join(installed, 'stale.txt'), 'left behind');
    writeFileSync(binary, 'second-mach-o');
    place('darwin', home, name, { appBundle: bundle });
    expect(readFileSync(join(installed, 'Contents', 'MacOS', name), 'utf8')).toBe('second-mach-o');
    expect(existsSync(join(installed, 'stale.txt'))).toBe(false);
  });

  it('leaves the previous macOS app in place when the copy fails', async () => {
    const { placeInstall } = await loadExtras();
    const place = required(placeInstall, 'placeInstall');
    const home = join(tempDir('setup-mac-fail-'), 'My Folder');
    const bundle = join(tempDir('setup-mac-fail-src-'), `${name}.app`);
    const binary = join(bundle, 'Contents', 'MacOS', name);
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(binary, 'keep-me');
    place('darwin', home, name, { appBundle: bundle });
    const installed = join(home, 'Applications', `${name}.app`);
    expect(() =>
      place('darwin', home, name, { appBundle: join(tempDir('setup-mac-missing-'), 'missing.app') }),
    ).toThrow();
    expect(readFileSync(join(installed, 'Contents', 'MacOS', name), 'utf8')).toBe('keep-me');
  });

  it('does not write an install when a step fails or the packed file is missing', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-fail-');
    const home = join(tempDir('setup-fail-home-'), 'My Folder');
    const calls: string[] = [];
    const failed = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: {},
      home,
      cwd,
      spawnSync: (command) => {
        calls.push(command);
        return command === 'npx' ? { status: 1 } : { status: 0 };
      },
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(failed.code).not.toBe(0);
    expect(failed.changed).toBe(false);
    expect(calls).toEqual(['npm', 'npx']);
    expect(existsSync(join(home, '.local', 'bin', `${name}.AppImage`))).toBe(false);

    const missing = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: {},
      home,
      cwd,
      exists: () => false,
      spawnSync: () => ({ status: 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(missing.code).not.toBe(0);
    expect(missing.changed).toBe(false);
    expect(existsSync(join(home, '.local', 'bin', `${name}.AppImage`))).toBe(false);
  });

  it('installs on Linux and opens the AppImage by its path, with no shell', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-open-');
    const home = join(tempDir('setup-open-home-'), 'My Folder');
    const artifact = join(cwd, installerPath('9.8.7', pkg.build, 'x64', 'linux'));
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(artifact, 'appimage-bytes');
    const opened: Opened[] = [];
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { ELECTRON_RUN_AS_NODE: '1', DISPLAY: ':0' },
      home,
      cwd,
      spawnSync: () => ({ status: 0 }),
      spawn: (command, args, options) => {
        opened.push({ command, args, options });
        return { unref() {} };
      },
    });
    const executable = join(home, '.local', 'bin', `${name}.AppImage`);
    expect(result.code).toBe(0);
    expect(result.opened).toBe(true);
    expect(readFileSync(executable, 'utf8')).toBe('appimage-bytes');
    const desktop = readFileSync(join(home, '.local', 'share', 'applications', `${name}.desktop`), 'utf8');
    expect(execLine(desktop)).toBe(expectedExecLine(executable));
    expect(desktop).not.toMatch(/DISPLAY|XWayland|sh -c/);
    if (process.platform !== 'win32') expect(statSync(executable).mode & 0o111).toBe(0o111);
    expect(opened.map((call) => [call.command, call.args])).toEqual([[executable, ['--ozone-platform=x11']]]);
    expect(opened[0].options.detached).toBe(true);
    expect(opened[0].options.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('prints one line when installing throws, and does not dump a stack', async () => {
    const { performSetup, installLocation } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const locate = required(installLocation, 'installLocation');
    const cwd = tempDir('setup-throw-');
    const home = join(tempDir('setup-throw-home-'), 'My Folder');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, installerPath('9.8.7', pkg.build, 'x64', 'linux')), 'kept-bytes');
    const desktop = locate('linux', home, name).desktop;
    if (!desktop) throw new Error('linux install has no desktop path');
    mkdirSync(desktop, { recursive: true });
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      spawnSync: () => ({ status: 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(result.code).toBe(1);
    expect(result.installError).toMatch(/^Installing failed: .+\. The new AppImage may already be in place\.$/);
    expect(result.installError).not.toMatch(/\n/);
    expect(result.installError).not.toContain('setup.mjs');
    expect(readFileSync(locate('linux', home, name).executable!, 'utf8')).toBe('kept-bytes');
  });

  it('installs without opening the app when launch is turned off', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-quiet-');
    const home = join(tempDir('setup-quiet-home-'), 'My Folder');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, installerPath('9.8.7', pkg.build, 'x64', 'linux')), 'quiet-bytes');
    let spawned = 0;
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      spawnSync: () => ({ status: 0 }),
      spawn: () => {
        spawned += 1;
        return { unref() {} };
      },
    });
    expect(result.code).toBe(0);
    expect(result.opened).toBe(false);
    expect(spawned).toBe(0);
    expect(readFileSync(join(home, '.local', 'bin', `${name}.AppImage`), 'utf8')).toBe('quiet-bytes');
  });

  it('copies a packed Apple Silicon app and opens it with open and the bundle path as one argument', async () => {
    const { performSetup, packedMacApp } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const packed = required(packedMacApp, 'packedMacApp');
    const cwd = tempDir('setup-mac-run-');
    const home = join(tempDir('setup-mac-home-'), 'My Folder');
    const bundle = join(cwd, packed(pkg.build, name, 'arm64'));
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(bundle, 'Contents', 'MacOS', name), 'mach-o');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, installerPath('9.8.7', pkg.build, 'arm64', 'darwin')), 'zip-bytes');
    const opened: Opened[] = [];
    const result = run({
      platform: 'darwin',
      arch: 'arm64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { ELECTRON_RUN_AS_NODE: '1' },
      home,
      cwd,
      spawnSync: () => ({ status: 0 }),
      spawn: (command, args, options) => {
        opened.push({ command, args, options });
        return { unref() {} };
      },
    });
    const app = join(home, 'Applications', `${name}.app`);
    expect(result.code).toBe(0);
    expect(readFileSync(join(app, 'Contents', 'MacOS', name), 'utf8')).toBe('mach-o');
    expect(opened.map((call) => [call.command, call.args])).toEqual([['open', [app]]]);
    expect(opened[0].options.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('keeps the Windows install steps and opens the Start Menu shortcut', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const appData = join('C:\\Users\\someone', 'AppData', 'Roaming');
    const shortcut = startMenuShortcut(appData);
    const commands: string[] = [];
    const opened: Opened[] = [];
    const result = run({
      platform: 'win32',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { ELECTRON_RUN_AS_NODE: '1', APPDATA: appData },
      appData,
      cwd: tempDir('setup-win-'),
      exists: (target) => target === shortcut,
      spawnSync: (command, args) => {
        commands.push([command, ...args].join(' '));
        return { status: 0 };
      },
      spawn: (command, args, options) => {
        opened.push({ command, args, options });
        return { unref() {} };
      },
    });
    expect(result.code).toBe(0);
    expect(commands).toEqual([
      'npm run build',
      'npx electron-builder --win nsis --x64 --publish never',
      `${join('release', 'howdunnit-Setup-9.8.7-x64.exe')} /S`,
    ]);
    expect(opened.map((call) => [call.command, call.args])).toEqual([
      ['cmd.exe', ['/d', '/c', 'start', '""', `"${shortcut}"`]],
    ]);
    expect(opened[0].options.detached).toBe(true);
    expect(opened[0].options.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('reads Debian and Ubuntu from os-release, and not another distribution', async () => {
    const { isDebianLike } = await loadExtras();
    const detect = required(isDebianLike, 'isDebianLike') as (text: string) => boolean;
    expect(detect('ID=ubuntu\nID_LIKE=debian\n')).toBe(true);
    expect(detect('ID=debian\n')).toBe(true);
    expect(detect('ID=linuxmint\nID_LIKE="ubuntu debian"\n')).toBe(true);
    expect(detect('ID=fedora\nID_LIKE="rhel fedora"\n')).toBe(false);
    expect(detect('ID=arch\n')).toBe(false);
  });

  it('on Debian packs a deb, installs it with sudo, removes a legacy AppImage, and opens /usr/bin/howdunnit', async () => {
    const { performSetup, setupSteps: stepsOf } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const steps = (required(stepsOf, 'setupSteps') as (...args: unknown[]) => { command: string; args: string[] }[])(
      '9.8.7',
      pkg.build,
      'x64',
      'linux',
      true,
    );
    expect(steps.map((step) => [step.command, ...step.args].join(' '))).toEqual([
      'npm run build',
      'npx electron-builder --linux deb --x64 --publish never',
    ]);
    const cwd = tempDir('setup-deb-');
    const home = join(tempDir('setup-deb-home-'), 'My Folder');
    const deb = join(cwd, 'release', 'howdunnit-Setup-9.8.7-amd64.deb');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(deb, 'deb-bytes');
    const legacyBin = join(home, '.local', 'bin', `${name}.AppImage`);
    const legacyDesktop = join(home, '.local', 'share', 'applications', `${name}.desktop`);
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    mkdirSync(join(home, '.local', 'share', 'applications'), { recursive: true });
    writeFileSync(legacyBin, 'old-appimage');
    writeFileSync(legacyDesktop, 'old-desktop');
    const commands: string[] = [];
    const logs: string[] = [];
    const opened: Opened[] = [];
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: {},
      home,
      cwd,
      debianLike: true,
      log: (line) => logs.push(line),
      spawnSync: (command, args) => {
        commands.push([command, ...args].join(' '));
        return { status: 0 };
      },
      spawn: (command, args, options) => {
        opened.push({ command, args, options });
        return { unref() {} };
      },
    });
    expect(result.code).toBe(0);
    expect(logs.join('\n')).toMatch(/sudo|AppArmor|sandbox/i);
    expect(commands).toContain(`sudo apt-get install -y ${deb}`);
    expect(existsSync(legacyBin)).toBe(false);
    expect(existsSync(legacyDesktop)).toBe(false);
    expect(opened.map((call) => call.command)).toEqual(['/usr/bin/howdunnit']);
  });

  it('a failed sudo does not install an AppImage', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-sudo-fail-');
    const home = join(tempDir('setup-sudo-home-'), 'person');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, 'release', 'howdunnit-Setup-9.8.7-amd64.deb'), 'deb-bytes');
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      debianLike: true,
      spawnSync: (command) => ({ status: command === 'sudo' ? 1 : 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(result.code).not.toBe(0);
    expect(existsSync(join(home, '.local', 'bin', `${name}.AppImage`))).toBe(false);
    expect(existsSync(join(home, '.local', 'share', 'applications', `${name}.desktop`))).toBe(false);
  });

  it('prints the deb install at /usr/bin/howdunnit, not the removed AppImage', async () => {
    const { performSetup, setupResultText } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-deb-summary-');
    const home = join(tempDir('setup-deb-summary-home-'), 'person');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, 'release', 'howdunnit-Setup-9.8.7-amd64.deb'), 'deb-bytes');
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      debianLike: true,
      spawnSync: () => ({ status: 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(result.installedAt).toBe('/usr/bin/howdunnit');
    expect(result.installMode).toBe('deb');
    const text = setupResultText?.(result, { platform: 'linux', version: '9.8.7', home, productName: name });
    const printed = `${text?.error ?? ''}${text?.log ?? ''}`;
    expect(printed).toContain('installed at /usr/bin/howdunnit');
    expect(printed).not.toContain('AppImage');
  });

  it('a cancelled or failed sudo says the apt install failed', async () => {
    const { performSetup, setupResultText } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-sudo-message-');
    const home = join(tempDir('setup-sudo-message-home-'), 'person');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, 'release', 'howdunnit-Setup-9.8.7-amd64.deb'), 'deb-bytes');
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      debianLike: true,
      spawnSync: (command) => ({ status: command === 'sudo' ? 1 : 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(result.sudoFailed).toBe(true);
    expect(result.sudoMissing).not.toBe(true);
    const text = setupResultText?.(result, { platform: 'linux', version: '9.8.7', home, productName: name });
    const printed = `${text?.error ?? ''}${text?.log ?? ''}`;
    expect(printed).toMatch(/sudo apt-get install/);
    expect(printed).toMatch(/cancelled|failed/i);
    expect(printed).not.toMatch(/packed file is missing/);
  });

  it('a missing sudo is not reported as a cancelled install', async () => {
    const { performSetup, setupResultText } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-sudo-missing-');
    const home = join(tempDir('setup-sudo-missing-home-'), 'person');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, 'release', 'howdunnit-Setup-9.8.7-amd64.deb'), 'deb-bytes');
    const missing = Object.assign(new Error('spawn sudo ENOENT'), { code: 'ENOENT' });
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { HOWDUNNIT_SETUP_NO_OPEN: '1' },
      home,
      cwd,
      debianLike: true,
      spawnSync: (command) => (command === 'sudo' ? { status: null, error: missing } : { status: 0 }),
      spawn: () => {
        throw new Error('spawn should not be called');
      },
    });
    expect(result.sudoMissing).toBe(true);
    const text = setupResultText?.(result, { platform: 'linux', version: '9.8.7', home, productName: name });
    const printed = `${text?.error ?? ''}${text?.log ?? ''}`;
    expect(printed).toMatch(/sudo/);
    expect(printed).toMatch(/not found|missing/i);
    expect(printed).not.toMatch(/cancelled/);
  });

  it('a failed launch after a good install does not crash setup', async () => {
    const { performSetup } = await loadExtras();
    const run = required(performSetup, 'performSetup');
    const cwd = tempDir('setup-launch-error-');
    const home = join(tempDir('setup-launch-error-home-'), 'person');
    mkdirSync(join(cwd, 'release'), { recursive: true });
    writeFileSync(join(cwd, installerPath('9.8.7', pkg.build, 'x64', 'linux')), 'appimage-bytes');
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = () => undefined;
    const result = run({
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.22.1',
      version: '9.8.7',
      build: pkg.build,
      productName: name,
      env: { DISPLAY: ':0' },
      home,
      cwd,
      spawnSync: () => ({ status: 0 }),
      spawn: () => child,
    });
    expect(result.code).toBe(0);
    expect(() => child.emit('error', new Error('display gone'))).not.toThrow();
  });

  it('replaces an AppImage without truncating the installed file when the new copy cannot be written', async () => {
    const { placeInstall } = await loadExtras();
    const place = required(placeInstall, 'placeInstall');
    const home = join(tempDir('setup-atomic-home-'), 'person');
    const bin = join(home, '.local', 'bin');
    mkdirSync(bin, { recursive: true });
    const dest = join(bin, `${name}.AppImage`);
    writeFileSync(dest, 'old-bytes');
    const missing = join(tempDir('setup-atomic-missing-'), 'no-such.AppImage');
    expect(() => place('linux', home, name, { artifact: missing })).toThrow();
    expect(readFileSync(dest, 'utf8')).toBe('old-bytes');
    const directory = tempDir('setup-atomic-dir-');
    expect(() => place('linux', home, name, { artifact: directory })).toThrow();
    expect(readFileSync(dest, 'utf8')).toBe('old-bytes');
    if (process.platform !== 'win32') {
      chmodSync(bin, 0o555);
      const artifact = join(tempDir('setup-atomic-art-'), 'app.AppImage');
      writeFileSync(artifact, 'new-bytes');
      try {
        expect(() => place('linux', home, name, { artifact })).toThrow();
        expect(readFileSync(dest, 'utf8')).toBe('old-bytes');
      } finally {
        chmodSync(bin, 0o755);
      }
    }
  });
});
