// Whether this host should be asked for system audio. The Darwin split is Electron's desktop-capturer page
// for the installed version (v45.2.1): CoreAudio Tap is described for macOS 14.2 and later. It is not a
// measurement. Apple silicon only: darwin-x64 is out of scope. Linux is unavailable here; that platform's
// capture is a separate change against this same function.

const MACOS_LOOPBACK_MIN_MAJOR = 14;
const MACOS_LOOPBACK_MIN_MINOR = 2;

export type PcAudioMode = 'loopback' | 'unavailable';

/**
 * `loopback` on Windows, and on Apple silicon when `osVersion` is macOS 14.2 or later.
 * `unavailable` on Linux, on every other platform, and on every other Darwin host.
 * `osVersion` is the macOS version (`14.2.1`), never the Darwin kernel version.
 */
export function pcAudioMode(platform: string, osVersion: string, arch: string): PcAudioMode {
  if (platform === 'win32') return 'loopback';
  if (platform !== 'darwin') return 'unavailable';
  if (arch !== 'arm64') return 'unavailable';
  const version = parseMacVersion(osVersion);
  if (!version) return 'unavailable';
  if (version.major > MACOS_LOOPBACK_MIN_MAJOR) return 'loopback';
  if (version.major === MACOS_LOOPBACK_MIN_MAJOR && version.minor >= MACOS_LOOPBACK_MIN_MINOR) return 'loopback';
  return 'unavailable';
}

/** The macOS version string a host reports, or empty when it cannot. */
export function systemVersionOf(proc: { getSystemVersion?: () => string }): string {
  try {
    const version = proc.getSystemVersion?.();
    return typeof version === 'string' ? version : '';
  } catch {
    return '';
  }
}

/** The capture source a meeting uses when no end-to-end override is set. */
export function defaultCaptureSource(platform: string, osVersion: string, arch: string): 'loopback' | 'unavailable' {
  return pcAudioMode(platform, osVersion, arch) === 'loopback' ? 'loopback' : 'unavailable';
}

/** The query the audio-check page reads. Empty when this host uses loopback. */
export function pcAudioQuery(platform: string, osVersion: string, arch: string): string {
  return pcAudioMode(platform, osVersion, arch) === 'loopback' ? '' : 'pc=0';
}

function parseMacVersion(raw: string): { major: number; minor: number } | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

const PC_AUDIO_ARG = '--howdunnit-pc-audio=';

/** The mode a window was given. A missing argument is loopback; any other value is unavailable. */
export function pcAudioModeFromArgv(argv: readonly string[]): PcAudioMode {
  const hit = argv.find((arg) => arg.startsWith(PC_AUDIO_ARG));
  if (!hit) return 'loopback';
  return hit.slice(PC_AUDIO_ARG.length) === 'loopback' ? 'loopback' : 'unavailable';
}

export function pcAudioArgument(mode: PcAudioMode): string {
  return `${PC_AUDIO_ARG}${mode}`;
}
