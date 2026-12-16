import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  openLoopback: vi.fn(),
  openMicrophone: vi.fn(),
  startPcmCapture: vi.fn(),
  setMicDeviceId: vi.fn(),
  setLevel: vi.fn(),
  level: { value: 0 },
}));
vi.mock('../../../../src/renderer/common/audio-capture', () => ({
  openLoopback: mocks.openLoopback,
  openMicrophone: mocks.openMicrophone,
  toAudioOnly: (s: unknown) => s,
}));
vi.mock('../../../../src/renderer/overlay/store', () => ({
  useOverlayStore: {
    getState: () => ({ setMicDeviceId: mocks.setMicDeviceId, setLevel: mocks.setLevel, level: mocks.level.value }),
  },
}));
vi.mock('../../../../src/renderer/common/pcm-capture', () => ({ startPcmCapture: mocks.startPcmCapture }));

import {
  beginCapture,
  endCapture,
  startSource,
  stopSource,
} from '../../../../src/renderer/overlay/audio/meeting-capture';

const sendMeetingAudio = vi.fn();

function track() {
  const listeners = new Set<() => void>();
  return {
    readyState: 'live' as 'live' | 'ended',
    stop: vi.fn(function stop(this: { readyState: 'live' | 'ended' }) {
      this.readyState = 'ended';
      for (const fn of [...listeners]) fn();
    }),
    addEventListener(_type: 'ended', fn: () => void) {
      listeners.add(fn);
    },
    removeEventListener(_type: 'ended', fn: () => void) {
      listeners.delete(fn);
    },
    end() {
      this.stop();
    },
  };
}

function streamOf(audio: ReturnType<typeof track>) {
  return {
    getTracks: () => [audio],
    getAudioTracks: () => [audio],
  };
}

const pcm = (samples: number[]): ArrayBuffer => new Int16Array(samples).buffer;

beforeEach(() => {
  try {
    endCapture();
  } catch {
    // a previous test left a throwing capture
  }
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.stubGlobal('navigator', { mediaDevices: {} });
  (globalThis as unknown as { window: unknown }).window = { howdunnit: { sendMeetingAudio } };
});

describe('pc audio that cannot be kept', () => {
  it('reports pc-unavailable when the audio track ends within 2 seconds, and the microphone keeps running', async () => {
    const audio = track();
    const mic = track();
    const pcStop = vi.fn();
    const micStop = vi.fn();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.openMicrophone.mockResolvedValue({ getTracks: () => [mic], getAudioTracks: () => [mic] });
    mocks.startPcmCapture.mockResolvedValueOnce({ stop: pcStop }).mockResolvedValueOnce({ stop: micStop });
    await beginCapture('loopback', { onPcUnavailable });
    expect(onPcUnavailable).not.toHaveBeenCalled();
    audio.end();
    expect(onPcUnavailable).toHaveBeenCalledOnce();
    expect(pcStop).toHaveBeenCalled();
    expect(micStop).not.toHaveBeenCalled();
    const micSend = mocks.startPcmCapture.mock.calls[1][1] as (frame: ArrayBuffer) => void;
    micSend(pcm([1, 2, 3]));
    expect(sendMeetingAudio).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'you');
  });

  it('reports pc-unavailable when the track ends just inside 2 seconds', async () => {
    vi.useFakeTimers();
    const audio = track();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.startPcmCapture.mockResolvedValue({ stop: vi.fn() });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(onPcUnavailable).not.toHaveBeenCalled();
    audio.end();
    expect(onPcUnavailable).toHaveBeenCalledOnce();
  });

  it('reports pc-unavailable when the track ends after 2 seconds of real audio', async () => {
    vi.useFakeTimers();
    const audio = track();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.startPcmCapture.mockResolvedValue({ stop: vi.fn() });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    const send = mocks.startPcmCapture.mock.calls[0][1] as (frame: ArrayBuffer) => void;
    send(pcm([9000]));
    await vi.advanceTimersByTimeAsync(2_001);
    expect(onPcUnavailable).not.toHaveBeenCalled();
    audio.end();
    expect(onPcUnavailable).toHaveBeenCalledOnce();
    expect(sendMeetingAudio).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'others');
  });

  it('silent Windows loopback stays on: no notice, and the track is not stopped', async () => {
    vi.useFakeTimers();
    const audio = track();
    const pcStop = vi.fn();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.startPcmCapture.mockResolvedValue({ stop: pcStop });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    const send = mocks.startPcmCapture.mock.calls[0][1] as (frame: ArrayBuffer) => void;
    send(pcm([0, 0, 0]));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onPcUnavailable).not.toHaveBeenCalled();
    expect(pcStop).not.toHaveBeenCalled();
    expect(audio.stop).not.toHaveBeenCalled();
    expect(audio.readyState).toBe('live');
    send(pcm([0, 0]));
    expect(sendMeetingAudio).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'others');
  });

  it('turning PC audio back on reports when that new track ends', async () => {
    const first = track();
    const second = track();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValueOnce(streamOf(first)).mockResolvedValueOnce(streamOf(second));
    mocks.startPcmCapture.mockResolvedValue({ stop: vi.fn() });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    stopSource('pc');
    await expect(startSource('pc', { source: 'loopback', onPcUnavailable })).resolves.toBe(true);
    expect(onPcUnavailable).not.toHaveBeenCalled();
    second.end();
    expect(onPcUnavailable).toHaveBeenCalledOnce();
  });

  it('does not report when a real sample arrives before 5 seconds of silence', async () => {
    vi.useFakeTimers();
    const audio = track();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.startPcmCapture.mockResolvedValue({ stop: vi.fn() });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    const send = mocks.startPcmCapture.mock.calls[0][1] as (frame: ArrayBuffer) => void;
    send(pcm([0, 0]));
    await vi.advanceTimersByTimeAsync(4_000);
    send(pcm([0, 12]));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onPcUnavailable).not.toHaveBeenCalled();
    expect(sendMeetingAudio).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'others');
  });

  it('does not report when the meeting stops the track itself', async () => {
    const audio = track();
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockResolvedValue(streamOf(audio));
    mocks.startPcmCapture.mockResolvedValue({ stop: vi.fn() });
    await beginCapture('loopback', { microphone: false, onPcUnavailable });
    endCapture();
    expect(audio.stop).toHaveBeenCalled();
    expect(onPcUnavailable).not.toHaveBeenCalled();
  });

  it('a permission refusal from getDisplayMedia rejects and does not also call the watcher', async () => {
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    await expect(beginCapture('loopback', { microphone: false, onPcUnavailable })).rejects.toThrow('denied');
    expect(onPcUnavailable).not.toHaveBeenCalled();
    expect(mocks.openMicrophone).not.toHaveBeenCalled();
  });

  it('any other failure to open the loopback rejects the same way', async () => {
    const onPcUnavailable = vi.fn();
    mocks.openLoopback.mockRejectedValue(new Error('boom'));
    await expect(beginCapture('loopback', { microphone: false, onPcUnavailable })).rejects.toThrow('boom');
    expect(onPcUnavailable).not.toHaveBeenCalled();
  });
});
