import {
  pcAudioArgument,
  pcAudioMode,
  pcAudioModeFromArgv,
  systemVersionOf,
  type PcAudioMode,
} from '../../shared/pc-audio';

export { pcAudioArgument, pcAudioModeFromArgv };

/** The mode of this process. `getSystemVersion()` is the macOS version; there is no `os.release()` or `sw_vers` fallback. */
export function hostPcAudioMode(
  proc: { platform: string; arch: string; getSystemVersion?: () => string } = process,
): PcAudioMode {
  return pcAudioMode(proc.platform, systemVersionOf(proc), proc.arch);
}
