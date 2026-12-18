import {
  pcAudioArgument,
  pcAudioMode,
  pcAudioModeFromArgv,
  systemVersionOf,
  type PcAudioMode,
} from '../../shared/pc-audio';
import type { CaptureSource } from '../../shared/types';

export { pcAudioArgument, pcAudioModeFromArgv };

type HostProc = { platform: string; arch: string; getSystemVersion?: () => string };

/** The mode of this process. `getSystemVersion()` is the macOS version; there is no `os.release()` or `sw_vers` fallback. */
export function hostPcAudioMode(proc: HostProc = process): PcAudioMode {
  return pcAudioMode(proc.platform, systemVersionOf(proc), proc.arch);
}

/** The capture source a window should follow when the meeting wiring was given one. Set once, before any window. */
let reportedSource: CaptureSource | undefined;

export function setReportedCaptureSource(source: CaptureSource | undefined): void {
  reportedSource = source;
}

/**
 * The mode the window argument and the meeting wiring both report.
 * A supplied PC source (synthetic, silent, or loopback) reports loopback, so the bar matches main.
 * An unavailable source, and every real host, stay on `hostPcAudioMode`.
 */
export function sharedPcAudioMode(
  source: CaptureSource | undefined = reportedSource,
  proc: HostProc = process,
): PcAudioMode {
  if (source !== undefined && source !== 'unavailable') return 'loopback';
  return hostPcAudioMode(proc);
}
