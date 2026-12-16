import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

interface Recorded {
  name: string;
  args: unknown[];
}

const h = vi.hoisted(() => {
  const state = {
    calls: [] as Recorded[],
    throwProtection: false,
    throwFocus: false,
  };
  function makeWin() {
    const note =
      (name: string) =>
      (...args: unknown[]) => {
        state.calls.push({ name, args });
        if (name === 'setContentProtection' && state.throwProtection) throw new Error('setContentProtection failed');
        if (name === 'setFocusable' && state.throwFocus) throw new Error('setFocusable failed');
      };
    return {
      once: () => undefined,
      on: () => undefined,
      webContents: { on: () => undefined },
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      getPosition: () => [0, 0],
      setBounds: note('setBounds'),
      setContentProtection: note('setContentProtection'),
      setAlwaysOnTop: note('setAlwaysOnTop'),
      setSkipTaskbar: note('setSkipTaskbar'),
      setFocusable: note('setFocusable'),
      showInactive: note('showInactive'),
      focus: note('focus'),
      blur: note('blur'),
    };
  }
  return { state, makeWin };
});

vi.mock('../../../src/main/services/config/settings', () => ({
  settings: () => ({ get: () => ({ appearance: { theme: 'dark' }, overlay: { opacity: 1, fontSize: 13 } }) }),
}));

vi.mock('../../../src/main/windows/secure-window', () => ({
  createSecureWindow: (_page: string, _options: unknown, beforeLoad: (w: ReturnType<typeof h.makeWin>) => void) => {
    const win = h.makeWin();
    beforeLoad(win);
    return win;
  },
}));

const screen = {
  getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 720 } }),
  on: () => undefined,
  removeListener: () => undefined,
};
const WORK = { x: 0, y: 0, width: 1024, height: 720 };

import type * as OverlayModule from '../../../src/main/windows/overlay';

let overlay: typeof OverlayModule;

function usePlatform(platform: string): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

async function load(): Promise<void> {
  vi.resetModules();
  overlay = await import('../../../src/main/windows/overlay');
}

beforeEach(() => {
  h.state.calls.length = 0;
  h.state.throwProtection = false;
  h.state.throwFocus = false;
});

afterEach(() => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
});

const named = (name: string): Recorded[] => h.state.calls.filter((c) => c.name === name);

describe('overlay platform calls', () => {
  it('on win32 creates the bar with content protection and the screen-saver level', async () => {
    usePlatform('win32');
    await load();
    overlay.createOverlay({}, WORK, screen, { hideFromScreenShare: true });
    expect(named('setContentProtection')).toEqual([{ name: 'setContentProtection', args: [true] }]);
    expect(named('setAlwaysOnTop')).toEqual([{ name: 'setAlwaysOnTop', args: [true, 'screen-saver'] }]);
  });

  it('on linux skips capture and the taskbar, passes no level, and still clears focus while listening', async () => {
    usePlatform('linux');
    await load();
    overlay.createOverlay({}, WORK, screen, { hideFromScreenShare: true });
    overlay.setOverlayListening(true);
    expect(named('setContentProtection')).toEqual([]);
    expect(named('setSkipTaskbar')).toEqual([]);
    expect(named('setFocusable')).toEqual([{ name: 'setFocusable', args: [false] }]);
    expect(named('setAlwaysOnTop')).toEqual([{ name: 'setAlwaysOnTop', args: [true] }]);
  });

  it('a throwing setContentProtection does not stop the bar being created', async () => {
    usePlatform('win32');
    h.state.throwProtection = true;
    await load();
    expect(() => overlay.createOverlay({}, WORK, screen, { hideFromScreenShare: true })).not.toThrow();
  });

  it('a throwing setFocusable does not escape from a listening change', async () => {
    usePlatform('win32');
    await load();
    overlay.createOverlay({}, WORK, screen, { hideFromScreenShare: false });
    h.state.throwFocus = true;
    expect(() => overlay.setOverlayListening(true)).not.toThrow();
  });
});
