import { describe, expect, it, vi } from 'vitest';
import { watchPcAudio } from '../../../src/renderer/common/pc-track-watch';

const pcm = (samples: number[]): ArrayBuffer => new Int16Array(samples).buffer;

function clock() {
  let now = 0;
  const queued: Array<{ at: number; fn: () => void; cancelled: boolean }> = [];
  return {
    delays: [] as number[],
    delay(ms: number, fn: () => void) {
      this.delays.push(ms);
      const item = { at: now + ms, fn, cancelled: false };
      queued.push(item);
      return {
        cancel() {
          item.cancelled = true;
        },
      };
    },
    advance(ms: number) {
      now += ms;
      for (;;) {
        const due = queued.filter((item) => !item.cancelled && item.at <= now);
        if (due.length === 0) return;
        for (const item of due) item.cancelled = true;
        for (const item of due) item.fn();
      }
    },
  };
}

function track(ready: 'live' | 'ended' = 'live') {
  const listeners = new Set<() => void>();
  return {
    readyState: ready as 'live' | 'ended',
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
    const time = clock();
    watchPcAudio(track('ended'), onUnavailable, time);
    expect(onUnavailable).toHaveBeenCalledOnce();
    time.advance(10_000);
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('reports a track that ends within 2 seconds, and only once', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const audio = track();
    watchPcAudio(audio, onUnavailable, time);
    time.advance(1_999);
    expect(onUnavailable).not.toHaveBeenCalled();
    audio.end();
    audio.end();
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('reports a track that ends after 2 seconds (permission changed while the meeting listens)', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const audio = track();
    const watch = watchPcAudio(audio, onUnavailable, time);
    watch.onFrame(pcm([1000]));
    time.advance(2_001);
    expect(onUnavailable).not.toHaveBeenCalled();
    audio.end();
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('does not report when the watch itself was stopped before the track ended', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const audio = track();
    const watch = watchPcAudio(audio, onUnavailable, time);
    watch.stop();
    audio.end();
    time.advance(10_000);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('reports when every sample is zero for 5 seconds, and not a millisecond sooner', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const watch = watchPcAudio(track(), onUnavailable, time);
    expect(time.delays).toContain(5_000);
    watch.onFrame(pcm([0, 0, 0]));
    time.advance(4_999);
    expect(onUnavailable).not.toHaveBeenCalled();
    watch.onFrame(pcm([0]));
    time.advance(1);
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('reports when a live track delivers no frames for 5 seconds', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    watchPcAudio(track(), onUnavailable, time);
    time.advance(5_000);
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it('keeps going when a zero stretch is followed by a real sample before 5 seconds', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const watch = watchPcAudio(track(), onUnavailable, time);
    watch.onFrame(pcm([0, 0]));
    time.advance(4_000);
    watch.onFrame(pcm([0, -1, 0]));
    time.advance(10_000);
    watch.onFrame(pcm([0, 0, 0]));
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('does not treat a loud frame, then silence, as a failed capture', () => {
    const onUnavailable = vi.fn();
    const time = clock();
    const watch = watchPcAudio(track(), onUnavailable, time);
    watch.onFrame(pcm([0, 9000, -100]));
    time.advance(10_000);
    watch.onFrame(pcm([0, 0]));
    expect(onUnavailable).not.toHaveBeenCalled();
  });
});
