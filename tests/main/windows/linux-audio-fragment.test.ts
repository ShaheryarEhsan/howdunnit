import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/main/windows/audio-test', () => ({ audioTest: () => ({ end: vi.fn() }) }));
vi.mock('../../../src/main/windows/secure-window', () => ({ createSecureWindow: vi.fn() }));

import { audioTestFragment } from '../../../src/main/windows/audio-test-window';
import { setReportedCaptureSource } from '../../../src/main/platform/pc-audio-host';

const saved = {
  platform: Object.getOwnPropertyDescriptor(process, 'platform'),
  arch: Object.getOwnPropertyDescriptor(process, 'arch'),
  getSystemVersion: Object.getOwnPropertyDescriptor(process, 'getSystemVersion'),
};

/** Puts a Mac (or any host) on `process` for one assertion, then puts the real host back. */
function asHost(platform: string, arch: string, version: string): void {
  const proc = process as NodeJS.Process & { getSystemVersion?: () => string };
  Object.defineProperty(proc, 'platform', { configurable: true, value: platform });
  Object.defineProperty(proc, 'arch', { configurable: true, value: arch });
  Object.defineProperty(proc, 'getSystemVersion', { configurable: true, value: () => version });
}

afterEach(() => {
  const proc = process as NodeJS.Process & { getSystemVersion?: () => string };
  if (saved.platform) Object.defineProperty(proc, 'platform', saved.platform);
  if (saved.arch) Object.defineProperty(proc, 'arch', saved.arch);
  if (saved.getSystemVersion) Object.defineProperty(proc, 'getSystemVersion', saved.getSystemVersion);
  else Reflect.deleteProperty(proc, 'getSystemVersion');
});

describe('the audio-check page address', () => {
  it('adds pc=0 on linux so the hidden window does not request loopback', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    expect(audioTestFragment({ microphone: false, micDeviceId: null })).toBe('mic=0&pc=0');
    expect(audioTestFragment({ microphone: true, micDeviceId: 'mic a' })).toBe('mic=1&dev=mic%20a&pc=0');
  });

  it('a supplied pc source drops pc=0 even on linux, and an explicit platform still wins', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    setReportedCaptureSource('synthetic');
    try {
      expect(audioTestFragment({ microphone: false, micDeviceId: null })).toBe('mic=0');
      expect(audioTestFragment({ microphone: false, micDeviceId: null }, 'linux', {})).toBe('mic=0&pc=0');
    } finally {
      setReportedCaptureSource(undefined);
    }
  });

  it('follows an explicit platform when the host object is empty', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    expect(audioTestFragment({ microphone: false, micDeviceId: null }, 'win32', {})).toBe('mic=0');
    expect(audioTestFragment({ microphone: false, micDeviceId: null }, 'linux', {})).toBe('mic=0&pc=0');
  });

  it('leaves the address unchanged on windows', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    expect(audioTestFragment({ microphone: true, micDeviceId: null })).toBe('mic=1');
  });

  it.each([
    ['arm64', '14.2.1', 'mic=0'],
    ['arm64', '14.1', 'mic=0&pc=0'],
    ['x64', '14.2.1', 'mic=0&pc=0'],
  ] as const)('darwin %s %s with no host argument is %s', (arch, version, fragment) => {
    asHost('darwin', arch, version);
    expect(audioTestFragment({ microphone: false, micDeviceId: null })).toBe(fragment);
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
