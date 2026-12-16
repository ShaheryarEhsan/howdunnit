// How this PC's other-side audio is captured. Windows (and macOS, until its own ticket) ask for loopback.
// Linux does not: Electron 45 documents no silent loopback, and a monitor input was not measured here.
// The bodies below are the failing seam. The decision they name is filled in by the tests.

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

/** The query the audio-check page reads. Empty when this platform uses loopback. */
export function pcAudioQuery(platform: string): string {
  void platform;
  return '';
}

export function isMonitorLabel(label: string): boolean {
  void label;
  return false;
}

export function pcAudioMode(platform: string, probe: PcAudioProbe = {}): PcAudioMode {
  void platform;
  void probe;
  return 'loopback';
}

export function decidePcAudio(platform: string, probe: PcAudioProbe = {}): PcAudioDecision {
  void platform;
  void probe;
  return { mode: 'loopback', reason: 'loopback' };
}

/** The capture source a meeting uses when no end-to-end override is set. */
export function defaultCaptureSource(platform: string): 'loopback' | 'unavailable' {
  void platform;
  return 'loopback';
}

export async function detectPcAudio(os: PcAudioOs): Promise<PcAudioDecision> {
  await Promise.resolve(os.platform());
  return { mode: 'loopback', reason: 'loopback' };
}
