import { describe, expect, it } from 'vitest';
import { PC_SILENT_WINDOW_MS, PC_TRACK_END_WINDOW_MS, pcAudioMode, systemVersionOf } from '../../src/shared/pc-audio';

// Versions come from Electron's desktop-capturer page for v45.2.1: CoreAudio Tap is described for macOS 14.2 and
// later, and 12.7.6 and older have no path. Nothing here was measured on a Mac. arm64 is the only Darwin chip this
// app targets; any other arch is unavailable.

describe('pcAudioMode', () => {
  it('keeps the 2 second ended-track window and the 5 second silence window', () => {
    expect(PC_TRACK_END_WINDOW_MS).toBe(2_000);
    expect(PC_SILENT_WINDOW_MS).toBe(5_000);
  });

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
    ['linux', '6.8.0', 'x64'],
    ['linux', '', 'arm64'],
  ] as const)('%s stays loopback (%s, %s)', (platform, version, arch) => {
    expect(pcAudioMode(platform, version, arch)).toBe('loopback');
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
