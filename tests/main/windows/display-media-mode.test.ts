import { describe, expect, it, vi } from 'vitest';
import {
  electronDisplayMedia,
  installDisplayMediaHandler,
  type DisplayMediaDeps,
} from '../../../src/main/windows/display-media';

const SCREEN = { id: 'screen:0:0', name: 'Screen 1' };
const OVERLAY = 5;

function setup(over: Partial<DisplayMediaDeps> = {}) {
  let handler!: (request: { frame?: { parent: unknown | null } | null }, cb: (s: unknown) => void) => void;
  const ses = { setDisplayMediaRequestHandler: vi.fn((h: typeof handler) => (handler = h)) };
  const deps: DisplayMediaDeps = {
    allowed: (id) => id === OVERLAY,
    trusted: () => true,
    ownerOf: () => OVERLAY,
    screen: async () => SCREEN,
    ...over,
  };
  installDisplayMediaHandler(ses as never, deps);
  const run = () => new Promise<unknown>((resolve) => handler({ frame: { parent: null } }, resolve));
  return { run, deps };
}

const host = process as NodeJS.Process & { getSystemVersion?: () => string };

/** Runs `fn` with a stand-in platform, chip and macOS version, then puts the process back. */
function withHost(platform: string, arch: string, version: string, fn: () => void): void {
  const previous = {
    platform: process.platform,
    arch: process.arch,
    getSystemVersion: host.getSystemVersion,
  };
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  Object.defineProperty(process, 'arch', { value: arch, configurable: true });
  host.getSystemVersion = () => version;
  try {
    fn();
  } finally {
    Object.defineProperty(process, 'platform', { value: previous.platform, configurable: true });
    Object.defineProperty(process, 'arch', { value: previous.arch, configurable: true });
    Object.defineProperty(host, 'getSystemVersion', {
      value: previous.getSystemVersion,
      configurable: true,
      writable: true,
    });
  }
}

describe('display media audio mode', () => {
  it('refuses without looking up the screen when system audio is unavailable', async () => {
    const screen = vi.fn(async () => SCREEN);
    const audioMode = vi.fn(() => 'unavailable' as const);
    const { run } = setup({ screen, audioMode });
    expect(await run()).toBeNull();
    expect(audioMode).toHaveBeenCalledOnce();
    expect(screen).not.toHaveBeenCalled();
  });

  it('refuses when the mode lookup throws', async () => {
    const screen = vi.fn(async () => SCREEN);
    const { run } = setup({
      screen,
      audioMode: () => {
        throw new Error('version');
      },
    });
    expect(await run()).toBeNull();
    expect(screen).not.toHaveBeenCalled();
  });

  it('refuses a mode other than loopback', async () => {
    const screen = vi.fn(async () => SCREEN);
    const { run } = setup({ screen, audioMode: () => 'something-else' as 'loopback' });
    expect(await run()).toBeNull();
    expect(screen).not.toHaveBeenCalled();
  });

  it('still grants the screen and loopback when the mode is loopback', async () => {
    const screen = vi.fn(async () => SCREEN);
    const { run } = setup({ screen, audioMode: () => 'loopback' });
    expect(await run()).toEqual({ video: SCREEN, audio: 'loopback' });
    expect(screen).toHaveBeenCalledOnce();
  });

  it('stays on loopback when no mode is given', async () => {
    const { run } = setup();
    expect(await run()).toEqual({ video: SCREEN, audio: 'loopback' });
  });

  it.each([
    ['darwin', 'arm64', '14.2.0', 'loopback'],
    ['darwin', 'arm64', '14.1.9', 'unavailable'],
    ['darwin', 'x64', '15.1.1', 'unavailable'],
    ['win32', 'x64', '10.0.22631', 'loopback'],
    ['win32', 'arm64', '', 'loopback'],
    ['linux', 'x64', '', 'unavailable'],
    ['linux', 'arm64', '6.8.0', 'unavailable'],
  ] as const)('host %s %s %s answers %s', (platform, arch, version, expected) => {
    withHost(platform, arch, version, () => {
      const mode = electronDisplayMedia(() => false, { devOrigin: null, rendererDir: '/tmp/renderer' }).audioMode?.();
      expect(mode).toBe(expected);
    });
  });

  it('does not ask for the mode or the screen when the frame is refused', async () => {
    const screen = vi.fn(async () => SCREEN);
    const audioMode = vi.fn(() => 'loopback' as const);
    const { run } = setup({ screen, audioMode, trusted: () => false });
    expect(await run()).toBeNull();
    expect(audioMode).not.toHaveBeenCalled();
    expect(screen).not.toHaveBeenCalled();
  });
});
