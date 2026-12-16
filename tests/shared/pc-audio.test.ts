import { describe, expect, it } from 'vitest';
import { pcAudioMode, systemVersionOf } from '../../src/shared/pc-audio';

// Versions come from Electron's desktop-capturer page for v45.2.1: CoreAudio Tap is described for macOS 14.2 and
// later, and 12.7.6 and older have no path. Nothing here was measured on a Mac. arm64 is the only Darwin chip this
// app targets; any other arch is unavailable.

describe('pcAudioMode', () => {
  it.each([
    ['14.2.0', 'loopback'],
    ['14.2', 'loopback'],
    ['14.2.1', 'loopback'],
    ['15.1.1', 'loopback'],
    ['15.6.0', 'loopback'],
    ['26.0.1', 'loopback'],
    [' 14.2.0 ', 'loopback'],
  ] as const)('darwin arm64 %s is %s', (version, mode) => {
    expect(pcAudioMode('darwin', version, 'arm64')).toBe(mode);
  });

  it.each([
    '14.1.9',
    '14.1',
    '14.0.0',
    '14',
    '13.6.7',
    '13.0.0',
    '12.7.6',
    '12.0',
    '11.7.10',
    '',
    'nope',
    '14.2.0-beta',
    '14.2.0.1',
  ])('darwin arm64 %j is unavailable', (version) => {
    expect(pcAudioMode('darwin', version, 'arm64')).toBe('unavailable');
  });

  it.each(['x64', 'ia32', 'arm', 'ARM64', ''])('darwin %s is unavailable even on a new macOS', (arch) => {
    expect(pcAudioMode('darwin', '15.1.1', arch)).toBe('unavailable');
  });

  it.each([
    ['win32', '10.0.22631', 'x64'],
    ['win32', '10.0.26100', 'arm64'],
    ['win32', '', 'x64'],
  ] as const)('win32 is loopback (%s, %s)', (_platform, version, arch) => {
    expect(pcAudioMode('win32', version, arch)).toBe('loopback');
  });

  it.each([
    ['6.8.0', 'x64'],
    ['', 'arm64'],
    ['', 'x64'],
  ] as const)('linux is unavailable (%s, %s)', (version, arch) => {
    expect(pcAudioMode('linux', version, arch)).toBe('unavailable');
  });

  it.each(['freebsd', 'aix'])('%s is unavailable', (platform) => {
    expect(pcAudioMode(platform, '14.2.0', 'arm64')).toBe('unavailable');
    expect(pcAudioMode(platform, '', 'x64')).toBe('unavailable');
  });

  it('darwin arm64 14.1 is unavailable and 14.2 is loopback', () => {
    expect(pcAudioMode('darwin', '14.1.0', 'arm64')).toBe('unavailable');
    expect(pcAudioMode('darwin', '14.1.9', 'arm64')).toBe('unavailable');
    expect(pcAudioMode('darwin', '14.2.0', 'arm64')).toBe('loopback');
    expect(pcAudioMode('darwin', '14.2', 'arm64')).toBe('loopback');
  });

  it('darwin x64 is unavailable on 14.2 and later', () => {
    expect(pcAudioMode('darwin', '14.2.0', 'x64')).toBe('unavailable');
    expect(pcAudioMode('darwin', '15.1.1', 'x64')).toBe('unavailable');
  });
});

describe('systemVersionOf', () => {
  it('reads the string a host reports', () => {
    expect(systemVersionOf({ getSystemVersion: () => '15.1.1' })).toBe('15.1.1');
  });

  it('is empty when the host has no reader, returns a non-string, or throws', () => {
    expect(systemVersionOf({})).toBe('');
    expect(systemVersionOf({ getSystemVersion: () => undefined as unknown as string })).toBe('');
    expect(
      systemVersionOf({
        getSystemVersion: () => {
          throw new Error('no electron');
        },
      }),
    ).toBe('');
  });
});
