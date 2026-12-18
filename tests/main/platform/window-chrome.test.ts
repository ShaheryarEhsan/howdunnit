import { describe, expect, it } from 'vitest';
import {
  applyAlwaysOnTop,
  applyAppUserModelId,
  applyContentProtection,
  applyFocusable,
  applySkipTaskbar,
  applyVisibleOnAllWorkspaces,
} from '../../../src/main/platform/window-chrome';

interface ChromeCall {
  name: string;
  args: unknown[];
}

/** A window that records every platform call. Methods the table says are not used stay on the object so a call would show up. */
function chrome() {
  const calls: ChromeCall[] = [];
  const note =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
    };
  return {
    calls,
    win: {
      setContentProtection: note('setContentProtection'),
      setAlwaysOnTop: note('setAlwaysOnTop'),
      setVisibleOnAllWorkspaces: note('setVisibleOnAllWorkspaces'),
      setSkipTaskbar: note('setSkipTaskbar'),
      setFocusable: note('setFocusable'),
    },
  };
}

const names = (calls: ChromeCall[]): string[] => calls.map((c) => c.name);

describe('window chrome on win32', () => {
  it('calls the same Electron methods and arguments the bar uses today', () => {
    const hidden = chrome();
    applyContentProtection(hidden.win, 'win32', true);
    applyAlwaysOnTop(hidden.win, 'win32', 'screen-saver');
    expect(hidden.calls).toEqual([
      { name: 'setContentProtection', args: [true] },
      { name: 'setAlwaysOnTop', args: [true, 'screen-saver'] },
    ]);

    const shown = chrome();
    applyContentProtection(shown.win, 'win32', false);
    applyAlwaysOnTop(shown.win, 'win32', 'floating');
    applySkipTaskbar(shown.win, 'win32', true);
    applyFocusable(shown.win, 'win32', false);
    expect(shown.calls).toEqual([
      { name: 'setContentProtection', args: [false] },
      { name: 'setAlwaysOnTop', args: [true, 'floating'] },
      { name: 'setSkipTaskbar', args: [true] },
      { name: 'setFocusable', args: [false] },
    ]);
    expect(names(shown.calls)).not.toContain('setVisibleOnAllWorkspaces');
  });

  it('sets the Windows user model id and no other platform does', () => {
    const ids: string[] = [];
    const setId = (id: string): void => void ids.push(id);
    applyAppUserModelId('win32', setId, 'dev.howdunnit.app');
    expect(ids).toEqual(['dev.howdunnit.app']);
    for (const platform of ['darwin', 'linux', 'freebsd']) {
      ids.length = 0;
      applyAppUserModelId(platform, setId, 'dev.howdunnit.app');
      expect(ids, platform).toEqual([]);
    }
  });
});

describe('window chrome on darwin', () => {
  it('passes the always-on-top level and stays visible on a full-screen Space', () => {
    const bar = chrome();
    applyAlwaysOnTop(bar.win, 'darwin', 'screen-saver');
    applyAlwaysOnTop(bar.win, 'darwin', 'floating');
    applyVisibleOnAllWorkspaces(bar.win, 'darwin');
    expect(bar.calls).toEqual([
      { name: 'setAlwaysOnTop', args: [true, 'screen-saver'] },
      { name: 'setAlwaysOnTop', args: [true, 'floating'] },
      {
        name: 'setVisibleOnAllWorkspaces',
        args: [true, { visibleOnFullScreen: true, skipTransformProcessType: true }],
      },
    ]);
    const linux = chrome();
    applyVisibleOnAllWorkspaces(linux.win, 'linux');
    expect(names(linux.calls)).not.toContain('setVisibleOnAllWorkspaces');
    const windows = chrome();
    applyVisibleOnAllWorkspaces(windows.win, 'win32');
    expect(names(windows.calls)).not.toContain('setVisibleOnAllWorkspaces');
  });

  it('uses the macOS methods for capture, Dock and focus', () => {
    const bar = chrome();
    applyContentProtection(bar.win, 'darwin', true);
    applySkipTaskbar(bar.win, 'darwin', true);
    applyFocusable(bar.win, 'darwin', true);
    expect(bar.calls).toEqual([
      { name: 'setContentProtection', args: [true] },
      { name: 'setSkipTaskbar', args: [true] },
      { name: 'setFocusable', args: [true] },
    ]);
  });
});

describe('window chrome on linux', () => {
  it('skips capture and taskbar methods, passes no level, and still sets focusable', () => {
    const bar = chrome();
    applyContentProtection(bar.win, 'linux', true);
    applyAlwaysOnTop(bar.win, 'linux', 'screen-saver');
    applySkipTaskbar(bar.win, 'linux', true);
    applyFocusable(bar.win, 'linux', false);
    expect(bar.calls).toEqual([
      { name: 'setAlwaysOnTop', args: [true] },
      { name: 'setFocusable', args: [false] },
    ]);
  });

  it('does not call a missing capture or taskbar method, and a missing focusable method does not throw', () => {
    const touched: string[] = [];
    const win = new Proxy(
      {},
      {
        get(_target, prop) {
          if (typeof prop === 'string') touched.push(prop);
          return undefined;
        },
      },
    );
    expect(() => applyContentProtection(win, 'linux', true)).not.toThrow();
    expect(() => applySkipTaskbar(win, 'linux', true)).not.toThrow();
    expect(() => applyFocusable(win, 'linux', false)).not.toThrow();
    expect(touched).not.toContain('setContentProtection');
    expect(touched).not.toContain('setSkipTaskbar');
    expect(touched).toContain('setFocusable');
  });
});

describe('window chrome on an unknown platform', () => {
  it('uses the linux calls and does not throw', () => {
    const bar = chrome();
    applyContentProtection(bar.win, 'freebsd', true);
    applyAlwaysOnTop(bar.win, 'freebsd', 'floating');
    applySkipTaskbar(bar.win, 'freebsd', true);
    applyFocusable(bar.win, 'freebsd', false);
    applyAppUserModelId('freebsd', () => undefined, 'dev.howdunnit.app');
    expect(bar.calls).toEqual([
      { name: 'setAlwaysOnTop', args: [true] },
      { name: 'setFocusable', args: [false] },
    ]);
  });
});

describe('a platform call that throws', () => {
  const boom =
    (name: string) =>
    (..._args: unknown[]): void => {
      throw new Error(`${name} failed`);
    };

  it('does not escape to the caller', () => {
    const win = {
      setContentProtection: boom('setContentProtection'),
      setAlwaysOnTop: boom('setAlwaysOnTop'),
      setSkipTaskbar: boom('setSkipTaskbar'),
      setFocusable: boom('setFocusable'),
    };
    expect(() => applyContentProtection(win, 'win32', true)).toThrow(/setContentProtection failed/);
    expect(() => applyAlwaysOnTop(win, 'darwin', 'screen-saver')).not.toThrow();
    expect(() => applySkipTaskbar(win, 'win32', true)).not.toThrow();
    expect(() => applyFocusable(win, 'win32', false)).not.toThrow();
    expect(() => applyAppUserModelId('win32', boom('setAppUserModelId'), 'dev.howdunnit.app')).not.toThrow();
  });
});
