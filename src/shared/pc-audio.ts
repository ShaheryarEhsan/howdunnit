// How this PC's other-side audio is captured. Windows keeps the display-media loopback request.
// macOS keeps that request until its own ticket. Linux does not ask: Electron 45.2.1 types say
// loopback system audio is only supported on Windows, and a monitor input was not measured on a
// machine with no sound device. Every Linux probe, including a listed monitor, is unavailable.

export type PcAudioMode = 'loopback' | 'unavailable';

/** Why a probe ended where it did. Callers decide by this, never by a sentence. */
export type PcAudioReason =
  'loopback' | 'unsupported' | 'no-device' | 'error' | 'permission-denied' | 'cancelled' | 'silent';

export interface PcAudioProbe {
  /** What a loopback request did, when one was made. */
  loopback?: 'granted' | 'rejected' | 'permission-denied' | 'error' | 'cancelled';
  /** Whether a monitor input was listed. */
  monitor?: 'listed' | 'absent' | 'permission-denied' | 'error';
  /** A monitor input was opened and its frames were silence. */
  silent?: boolean;
}

export interface PcAudioDecision {
  mode: PcAudioMode;
  reason: PcAudioReason;
}

/** A failure from a mocked platform or media call. `reason` is the code the detector maps. */
export class PcAudioOsError extends Error {
  readonly reason: 'error' | 'permission-denied' | 'cancelled' | 'rejected';

  constructor(reason: 'error' | 'permission-denied' | 'cancelled' | 'rejected', message: string) {
    super(message);
    this.name = 'PcAudioOsError';
    this.reason = reason;
  }
}

/** The platform and media calls detection is allowed to make. Tests replace every one. */
export interface PcAudioOs {
  platform(): string;
  /** Labels of audio inputs. Throws on failure. */
  listInputLabels(): Promise<string[]>;
  /** The loopback request. Throws on failure. Resolves granted or rejected. */
  requestLoopback(): Promise<'granted' | 'rejected'>;
  /** RMS of a monitor read, or null when no source was opened. Throws on failure. */
  monitorLevel(): Promise<number | null>;
}

const MONITOR_LABEL = /^\s*monitor of\s+/i;

/** A PulseAudio or PipeWire monitor source, as Chromium labels it: "Monitor of …". */
export function isMonitorLabel(label: string): boolean {
  return MONITOR_LABEL.test(label);
}

function linuxReason(probe: PcAudioProbe): PcAudioReason {
  if (probe.loopback === 'permission-denied' || probe.monitor === 'permission-denied') return 'permission-denied';
  if (probe.loopback === 'cancelled') return 'cancelled';
  if (probe.loopback === 'error' || probe.monitor === 'error') return 'error';
  if (probe.silent) return 'silent';
  if (probe.monitor === 'absent' || probe.loopback === 'rejected') return 'no-device';
  return 'unsupported';
}

/** Windows and macOS stay on loopback. Linux and anything else are unavailable. The probe only names why. */
export function decidePcAudio(platform: string, probe: PcAudioProbe = {}): PcAudioDecision {
  if (platform === 'win32' || platform === 'darwin') return { mode: 'loopback', reason: 'loopback' };
  if (platform !== 'linux') return { mode: 'unavailable', reason: 'unsupported' };
  return { mode: 'unavailable', reason: linuxReason(probe) };
}

export function pcAudioMode(platform: string, osVersion: string, arch: string): PcAudioMode {
  void osVersion;
  void arch;
  return decidePcAudio(platform).mode;
}

/** The query the audio-check page reads. Empty when this platform uses loopback. */
export function pcAudioQuery(platform: string): string {
  return pcAudioMode(platform, '', '') === 'loopback' ? '' : 'pc=0';
}

/** The capture source a meeting uses when no end-to-end override is set. */
export function defaultCaptureSource(platform: string): 'loopback' | 'unavailable' {
  return pcAudioMode(platform, '', '') === 'loopback' ? 'loopback' : 'unavailable';
}

function thrownKind(err: unknown): 'permission-denied' | 'cancelled' | 'error' | 'rejected' {
  if (err instanceof PcAudioOsError) return err.reason;
  if (err instanceof Error && err.name === 'NotAllowedError') return 'permission-denied';
  if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
  if (code === 'EACCES' || code === 'EPERM' || code === 'permission-denied') return 'permission-denied';
  if (code === 'cancelled') return 'cancelled';
  return 'error';
}

/**
 * Classifies a platform from mocked calls. Windows and macOS are not probed. Linux is probed and
 * is still unavailable: a granted loopback or a loud monitor is not used.
 */
export async function detectPcAudio(os: PcAudioOs): Promise<PcAudioDecision> {
  const platform = os.platform();
  if (platform !== 'linux') return decidePcAudio(platform);
  const probe: PcAudioProbe = {};
  try {
    probe.loopback = await os.requestLoopback();
  } catch (err) {
    const kind = thrownKind(err);
    probe.loopback = kind === 'rejected' ? 'rejected' : kind;
  }
  try {
    const labels = await os.listInputLabels();
    probe.monitor = labels.some(isMonitorLabel) ? 'listed' : 'absent';
  } catch (err) {
    probe.monitor = thrownKind(err) === 'permission-denied' ? 'permission-denied' : 'error';
  }
  if (probe.monitor === 'listed') {
    try {
      const level = await os.monitorLevel();
      if (level !== null && level <= 0) probe.silent = true;
    } catch (err) {
      const kind = thrownKind(err);
      if (kind === 'permission-denied') probe.monitor = 'permission-denied';
      else if (kind === 'cancelled') probe.loopback = 'cancelled';
      else probe.monitor = 'error';
    }
  }
  return decidePcAudio(platform, probe);
}
