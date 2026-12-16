import { describe, expect, it, vi } from 'vitest';
import { pcAudioMode, systemVersionOf } from '../../../src/shared/pc-audio';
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

  it('wires the host platform, chip and OS version into the same decision', () => {
    const mode = electronDisplayMedia(() => false, { devOrigin: null, rendererDir: '/tmp/renderer' }).audioMode?.();
    expect(mode).toBe(pcAudioMode(process.platform, systemVersionOf(process), process.arch));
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
