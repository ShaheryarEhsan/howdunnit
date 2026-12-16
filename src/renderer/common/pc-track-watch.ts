import { PC_SILENT_WINDOW_MS } from '../../shared/pc-audio';

/** The clock the watch uses. Tests pass their own; the page uses `setTimeout`. */
export interface PcTrackClock {
  delay(ms: number, fn: () => void): { cancel(): void };
}

export function realPcTrackClock(): PcTrackClock {
  return {
    delay(ms, fn) {
      const id = setTimeout(fn, ms);
      return { cancel: () => clearTimeout(id) };
    },
  };
}

/** The slice of a media track this watch needs. A fake in a test is enough. */
export interface WatchableTrack {
  readyState: string;
  addEventListener(type: 'ended', listener: () => void): void;
  removeEventListener(type: 'ended', listener: () => void): void;
}

export interface PcTrackWatch {
  /** Ignore a later `ended` and cancel the silence wait. Call this before stopping the track on purpose. */
  stop(): void;
  /** One PCM frame. A non-zero sample means the track is real audio, and later silence is left alone. */
  onFrame(frame: ArrayBuffer): void;
}

/**
 * Tells the caller when system audio cannot be used. An `ended` track is not silence: Electron's desktop-capturer
 * page says a missing or denied System Audio Recording permission yields a track that is already `ended` and never
 * delivers samples, with no error. A track that stays `live` but never delivers a non-zero sample within
 * {@link PC_SILENT_WINDOW_MS} is the same failure. `stop` is our own teardown and reports nothing.
 */
export function watchPcAudio(
  track: WatchableTrack,
  onUnavailable: () => void,
  clock: PcTrackClock = realPcTrackClock(),
): PcTrackWatch {
  let stopped = false;
  let reported = false;
  let heard = false;

  const report = (): void => {
    if (stopped || reported) return;
    reported = true;
    silence.cancel();
    onUnavailable();
  };

  const onEnded = (): void => {
    report();
  };

  const silence = clock.delay(PC_SILENT_WINDOW_MS, () => {
    if (!heard) report();
  });

  if (track.readyState === 'ended') report();
  else track.addEventListener('ended', onEnded);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      silence.cancel();
      track.removeEventListener('ended', onEnded);
    },
    onFrame(frame) {
      if (stopped || reported || heard) return;
      if (!isSilentPcm(frame)) {
        heard = true;
        silence.cancel();
      }
    },
  };
}

/** True when every 16-bit sample is zero. An empty buffer has no sound in it either. */
function isSilentPcm(frame: ArrayBuffer): boolean {
  const samples = new Int16Array(frame, 0, Math.floor(frame.byteLength / 2));
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] !== 0) return false;
  }
  return true;
}
