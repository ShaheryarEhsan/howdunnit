// Whether this Mac should be asked for system audio. The split is Electron's desktop-capturer page for the
// installed version (v45.2.1): CoreAudio Tap is described for macOS 14.2 and later, and that page says 12.7.6 and
// older have no path. It is not a measurement. Apple silicon only: darwin-x64 is out of scope.

/** A track that ends this soon after capture starts is the dead track that page describes. A later end is reported too. */
export const PC_TRACK_END_WINDOW_MS = 2_000;
/** A live track with only zero samples for this long is treated as silence, not as a quiet room. Not a measured cutoff. */
export const PC_SILENT_WINDOW_MS = 5_000;

const MACOS_LOOPBACK_MIN_MAJOR = 14;
const MACOS_LOOPBACK_MIN_MINOR = 2;

export type PcAudioMode = 'loopback' | 'unavailable';

/**
 * `loopback` on Windows and Linux (unchanged), and on Apple silicon when `osVersion` is macOS 14.2 or later.
 * `unavailable` on every other Darwin host, including an unreadable version. `osVersion` is the macOS version
 * (`14.2.1`), never the Darwin kernel version.
 */
export function pcAudioMode(platform: string, osVersion: string, arch: string): PcAudioMode {
  if (platform !== 'darwin') return 'loopback';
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

function parseMacVersion(raw: string): { major: number; minor: number } | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}
