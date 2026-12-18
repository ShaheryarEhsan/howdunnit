import { describe, expect, it } from 'vitest';
import { hostPcAudioMode, pcAudioArgument, pcAudioModeFromArgv } from '../../../src/main/platform/pc-audio-host';
import { pcAudioModeFromArgv as fromArgv } from '../../../src/shared/pc-audio';

describe('hostPcAudioMode', () => {
  it('uses the process version, not a kernel version, and follows pcAudioMode', () => {
    expect(
      hostPcAudioMode({ platform: 'darwin', arch: 'arm64', getSystemVersion: () => '14.2' }),
    ).toBe('loopback');
    expect(
      hostPcAudioMode({ platform: 'darwin', arch: 'arm64', getSystemVersion: () => '14.1' }),
    ).toBe('unavailable');
    expect(hostPcAudioMode({ platform: 'linux', arch: 'x64', getSystemVersion: () => '' })).toBe('unavailable');
    expect(hostPcAudioMode({ platform: 'win32', arch: 'x64', getSystemVersion: () => '' })).toBe('loopback');
    expect(hostPcAudioMode({ platform: 'darwin', arch: 'x64', getSystemVersion: () => '15.0' })).toBe('unavailable');
  });
});

describe('the pc-audio argument the three windows share', () => {
  it('names loopback or unavailable and treats anything else as unavailable', () => {
    expect(pcAudioArgument('loopback')).toBe('--howdunnit-pc-audio=loopback');
    expect(pcAudioArgument('unavailable')).toBe('--howdunnit-pc-audio=unavailable');
    expect(fromArgv(['app', '--howdunnit-pc-audio=loopback'])).toBe('loopback');
    expect(fromArgv(['app', '--howdunnit-pc-audio=unavailable'])).toBe('unavailable');
    expect(fromArgv(['app', '--howdunnit-pc-audio=nope'])).toBe('unavailable');
    expect(fromArgv(['app'])).toBe('loopback');
    expect(pcAudioModeFromArgv(['app', '--howdunnit-pc-audio=unavailable'])).toBe('unavailable');
  });
});
