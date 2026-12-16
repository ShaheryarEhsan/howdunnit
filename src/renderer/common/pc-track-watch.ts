/** The slice of a media track this watch needs. A fake in a test is enough. */
export interface WatchableTrack {
  readyState: string;
  addEventListener(type: 'ended', listener: () => void): void;
  removeEventListener(type: 'ended', listener: () => void): void;
}

export interface PcTrackWatch {
  /** Ignore a later `ended`. Call this before stopping the track on purpose. */
  stop(): void;
}

/**
 * Tells the caller when system audio cannot be used. Electron's desktop-capturer page says a missing or denied
 * System Audio Recording permission yields a track that is already `ended` and never delivers samples, with no
 * error. A live track that is quiet is not that failure: silence keeps the capture. `stop` is our own teardown
 * and reports nothing.
 */
export function watchPcAudio(track: WatchableTrack, onUnavailable: () => void): PcTrackWatch {
  let stopped = false;
  let reported = false;

  const report = (): void => {
    if (stopped || reported) return;
    reported = true;
    onUnavailable();
  };

  const onEnded = (): void => {
    report();
  };

  if (track.readyState === 'ended') report();
  else track.addEventListener('ended', onEnded);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      track.removeEventListener('ended', onEnded);
    },
  };
}
