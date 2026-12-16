import { describe, expect, it } from 'vitest';
import {
  PcAudioOsError,
  decidePcAudio,
  defaultCaptureSource,
  detectPcAudio,
  isMonitorLabel,
  pcAudioMode,
  pcAudioQuery,
  type PcAudioOs,
  type PcAudioProbe,
  type PcAudioReason,
} from '../../src/shared/pc-audio';

const TABLE: Array<[string, PcAudioProbe, 'loopback' | 'unavailable', PcAudioReason]> = [
  ['win32', {}, 'loopback', 'loopback'],
  ['win32', { loopback: 'rejected', monitor: 'absent' }, 'loopback', 'loopback'],
  ['darwin', { loopback: 'error' }, 'loopback', 'loopback'],
  ['linux', {}, 'unavailable', 'unsupported'],
  ['linux', { loopback: 'rejected' }, 'unavailable', 'no-device'],
  ['linux', { monitor: 'absent' }, 'unavailable', 'no-device'],
  ['linux', { loopback: 'permission-denied' }, 'unavailable', 'permission-denied'],
  ['linux', { monitor: 'permission-denied' }, 'unavailable', 'permission-denied'],
  ['linux', { loopback: 'error' }, 'unavailable', 'error'],
  ['linux', { monitor: 'error' }, 'unavailable', 'error'],
  ['linux', { loopback: 'cancelled' }, 'unavailable', 'cancelled'],
  ['linux', { monitor: 'listed', silent: true }, 'unavailable', 'silent'],
  ['linux', { loopback: 'granted', monitor: 'listed' }, 'unavailable', 'unsupported'],
  ['freebsd', {}, 'unavailable', 'unsupported'],
  ['', {}, 'unavailable', 'unsupported'],
];

describe('pcAudioMode', () => {
  it.each(TABLE)('%s %j is %s (%s)', (platform, probe, mode, reason) => {
    expect(pcAudioMode(platform, probe)).toBe(mode);
    expect(decidePcAudio(platform, probe)).toEqual({ mode, reason });
  });

  it('treats a "Monitor of …" input as a monitor and nothing else as one', () => {
    expect(isMonitorLabel('Monitor of Built-in Audio Analog Stereo')).toBe(true);
    expect(isMonitorLabel('monitor of Speakers')).toBe(true);
    expect(isMonitorLabel('  MONITOR OF HDMI')).toBe(true);
    expect(isMonitorLabel('USB Microphone')).toBe(false);
    expect(isMonitorLabel('Monitor')).toBe(false);
    expect(isMonitorLabel('')).toBe(false);
  });

  it('asks the audio check to skip loopback only where PC audio is unavailable', () => {
    expect(pcAudioQuery('linux')).toBe('pc=0');
    expect(pcAudioQuery('freebsd')).toBe('pc=0');
    expect(pcAudioQuery('win32')).toBe('');
    expect(pcAudioQuery('darwin')).toBe('');
  });

  it('picks the meeting capture source from the same decision', () => {
    expect(defaultCaptureSource('linux')).toBe('unavailable');
    expect(defaultCaptureSource('freebsd')).toBe('unavailable');
    expect(defaultCaptureSource('win32')).toBe('loopback');
    expect(defaultCaptureSource('darwin')).toBe('loopback');
  });
});

function calledOs(
  platform: string,
  over: {
    list?: () => Promise<string[]>;
    loopback?: () => Promise<'granted' | 'rejected'>;
    level?: () => Promise<number | null>;
  } = {},
): PcAudioOs & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    platform: () => platform,
    listInputLabels: async () => {
      calls.push('list');
      return over.list ? over.list() : [];
    },
    requestLoopback: async () => {
      calls.push('loopback');
      return over.loopback ? over.loopback() : 'rejected';
    },
    monitorLevel: async () => {
      calls.push('level');
      return over.level ? over.level() : null;
    },
  };
}

describe('detectPcAudio', () => {
  it('does not touch devices on windows or mac', async () => {
    for (const platform of ['win32', 'darwin']) {
      const probe = calledOs(platform);
      expect(await detectPcAudio(probe)).toEqual({ mode: 'loopback', reason: 'loopback' });
      expect(probe.calls).toEqual([]);
    }
  });

  it('returns unavailable for an unknown system and does not probe it', async () => {
    const probe = calledOs('freebsd');
    expect(await detectPcAudio(probe)).toEqual({ mode: 'unavailable', reason: 'unsupported' });
    expect(probe.calls).toEqual([]);
  });

  it('on linux a rejected loopback and no monitor input is no device', async () => {
    const probe = calledOs('linux', { list: async () => ['USB Microphone'] });
    expect(await detectPcAudio(probe)).toEqual({ mode: 'unavailable', reason: 'no-device' });
    expect(probe.calls).toEqual(['loopback', 'list']);
  });

  it('on linux a permission denial stays unavailable', async () => {
    const denied = calledOs('linux', {
      loopback: async () => {
        throw new PcAudioOsError('permission-denied', 'portal');
      },
    });
    expect(await detectPcAudio(denied)).toEqual({ mode: 'unavailable', reason: 'permission-denied' });
    const dom = calledOs('linux', {
      list: async () => {
        throw new DOMException('denied', 'NotAllowedError');
      },
    });
    expect(await detectPcAudio(dom)).toEqual({ mode: 'unavailable', reason: 'permission-denied' });
    const os = calledOs('linux', {
      list: async () => {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    });
    expect(await detectPcAudio(os)).toEqual({ mode: 'unavailable', reason: 'permission-denied' });
  });

  it('on linux an error and a cancelled portal stay unavailable', async () => {
    const broken = calledOs('linux', {
      loopback: async () => {
        throw new Error('pipewire down');
      },
    });
    expect(await detectPcAudio(broken)).toEqual({ mode: 'unavailable', reason: 'error' });
    const cancelled = calledOs('linux', {
      loopback: async () => {
        throw new DOMException('The request was cancelled', 'AbortError');
      },
    });
    expect(await detectPcAudio(cancelled)).toEqual({ mode: 'unavailable', reason: 'cancelled' });
  });

  it('on linux a monitor that is silence is unavailable, and a loud one is still not used', async () => {
    const silent = calledOs('linux', {
      list: async () => ['Monitor of Speakers'],
      level: async () => 0,
    });
    expect(await detectPcAudio(silent)).toEqual({ mode: 'unavailable', reason: 'silent' });
    expect(silent.calls).toEqual(['loopback', 'list', 'level']);
    const loud = calledOs('linux', {
      list: async () => ['Monitor of Speakers'],
      loopback: async () => 'granted',
      level: async () => 1200,
    });
    expect(await detectPcAudio(loud)).toEqual({ mode: 'unavailable', reason: 'unsupported' });
  });
});
