import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/main/windows/audio-test', () => ({ audioTest: () => ({ end: vi.fn() }) }));
vi.mock('../../../src/main/windows/secure-window', () => ({ createSecureWindow: vi.fn() }));

import { audioTestFragment } from '../../../src/main/windows/audio-test-window';

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform);
});

describe('the audio-check page address', () => {
  it('adds pc=0 on linux so the hidden window does not request loopback', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    expect(audioTestFragment({ microphone: false, micDeviceId: null })).toBe('mic=0&pc=0');
    expect(audioTestFragment({ microphone: true, micDeviceId: 'mic a' })).toBe('mic=1&dev=mic%20a&pc=0');
  });

  it('leaves the address unchanged on windows', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    expect(audioTestFragment({ microphone: true, micDeviceId: null })).toBe('mic=1');
  });

  it('keeps loopback on an Apple silicon Mac at macOS 14.2 or later', () => {
    expect(
      audioTestFragment({ microphone: false, micDeviceId: null }, 'darwin', { osVersion: '14.2.1', arch: 'arm64' }),
    ).toBe('mic=0');
  });

  it('marks a Darwin host that is not arm64 on macOS 14.2 or later as unavailable', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    expect(audioTestFragment({ microphone: false, micDeviceId: null })).toBe('mic=0&pc=0');
  });
});
