import { describe, expect, it } from 'vitest';
import { pcAudioMode } from '../../src/shared/pc-audio';

// The shared decision. Linux is unavailable. Darwin is loopback only on arm64 at macOS 14.2 or later.
// Nothing here was measured on a Mac or on a Linux desktop with a sound device.

describe('pcAudioMode', () => {
  it.each([
    ['6.8.0', 'x64'],
    ['', 'arm64'],
    ['6.8.0-generic', 'x64'],
  ])('linux %s %s is unavailable', (version, arch) => {
    expect(pcAudioMode('linux', version, arch)).toBe('unavailable');
  });

  it.each([
    ['10.0.22631', 'x64'],
    ['10.0.26100', 'arm64'],
    ['', 'x64'],
  ])('win32 %s %s is loopback', (version, arch) => {
    expect(pcAudioMode('win32', version, arch)).toBe('loopback');
  });

  it.each([
    ['14.2.0', 'loopback'],
    ['14.2', 'loopback'],
    ['14.2.1', 'loopback'],
    ['15.1.1', 'loopback'],
    ['26.0.1', 'loopback'],
    [' 14.2.0 ', 'loopback'],
  ] as const)('darwin arm64 %s is %s', (version, mode) => {
    expect(pcAudioMode('darwin', version, 'arm64')).toBe(mode);
  });

  it.each(['14.1.9', '14.1', '14.0.0', '13.6.7', '12.7.6', '', 'nope', '14.2.0-beta'])(
    'darwin arm64 %j is unavailable',
    (version) => {
      expect(pcAudioMode('darwin', version, 'arm64')).toBe('unavailable');
    },
  );

  it.each(['x64', 'ia32', 'arm', 'ARM64', ''])('darwin %s is unavailable even on a new macOS', (arch) => {
    expect(pcAudioMode('darwin', '15.1.1', arch)).toBe('unavailable');
  });

  it('an unknown system is unavailable', () => {
    expect(pcAudioMode('freebsd', '14.0', 'x64')).toBe('unavailable');
    expect(pcAudioMode('', '', '')).toBe('unavailable');
  });
});
