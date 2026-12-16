import { describe, expect, it, vi } from 'vitest';
import { watchPcAudio } from '../../../src/renderer/common/pc-track-watch';

function track(ready: 'live' | 'ended' = 'live') {
  const listeners = new Set<() => void>();
  return {
    readyState: ready as 'live' | 'ended',
    listenerCount: () => listeners.size,
    addEventListener(_type: 'ended', fn: () => void) {
      listeners.add(fn);
    },
    removeEventListener(_type: 'ended', fn: () => void) {
      listeners.delete(fn);
    },
    end() {
      this.readyState = 'ended';
      for (const fn of [...listeners]) fn();
    },
  };
}

describe('watchPcAudio', () => {
  it('reports a track that is already ended, before any frame', () => {
    const onUnavailable = vi.fn();
    watchPcAudio(track('ended'), onUnavailable);
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('reports a track that ends, and only once', () => {
    const onUnavailable = vi.fn();
    const audio = track();
    watchPcAudio(audio, onUnavailable);
    expect(onUnavailable).not.toHaveBeenCalled();
    audio.end();
    audio.end();
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('reports a track that ends after it has been live', () => {
    vi.useFakeTimers();
    const onUnavailable = vi.fn();
    const audio = track();
    watchPcAudio(audio, onUnavailable);
    vi.advanceTimersByTime(2_001);
    expect(onUnavailable).not.toHaveBeenCalled();
    audio.end();
    expect(onUnavailable).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('does not treat silence as a failure, and arms no timer', () => {
    vi.useFakeTimers();
    const onUnavailable = vi.fn();
    const audio = track();
    watchPcAudio(audio, onUnavailable);
    vi.advanceTimersByTime(10_000);
    expect(onUnavailable).not.toHaveBeenCalled();
    expect(audio.readyState).toBe('live');
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('stop removes the ended listener, so a later end and any timer do not report', () => {
    vi.useFakeTimers();
    const onUnavailable = vi.fn();
    const audio = track();
    const watch = watchPcAudio(audio, onUnavailable);
    expect(audio.listenerCount()).toBe(1);
    watch.stop();
    expect(audio.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    audio.end();
    vi.advanceTimersByTime(10_000);
    expect(onUnavailable).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
