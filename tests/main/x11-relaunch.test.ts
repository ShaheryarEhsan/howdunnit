import { describe, expect, it } from 'vitest';
import { x11RelaunchPlan } from '../../src/main/x11-relaunch';

const argv = ['/usr/bin/howdunnit', '--some-flag'];

describe('x11RelaunchPlan', () => {
  it('relaunches a direct Linux launch on Wayland onto X11, once', () => {
    const plan = x11RelaunchPlan({
      platform: 'linux',
      packaged: true,
      e2e: false,
      argv,
      env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
    });
    expect(plan).toEqual({
      relaunch: true,
      args: ['--some-flag', '--ozone-platform=x11'],
    });
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv,
        env: { XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' },
      }).relaunch,
    ).toBe(true);
  });

  it('does not relaunch when X11 is already requested, the session is not Wayland, or there is no display', () => {
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv: [...argv, '--ozone-platform=x11'],
        env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      }).relaunch,
    ).toBe(false);
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv: [...argv, '--ozone-platform', 'x11'],
        env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      }).relaunch,
    ).toBe(false);
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv,
        env: { DISPLAY: ':0' },
      }).relaunch,
    ).toBe(false);
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv,
        env: { WAYLAND_DISPLAY: 'wayland-0' },
      }).relaunch,
    ).toBe(false);
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: false,
        argv,
        env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', HOWDUNNIT_X11_RELAUNCHED: '1' },
      }).relaunch,
    ).toBe(false);
  });

  it('relaunches the AppImage by its own path, and never relaunches an unpackaged app', () => {
    const image = x11RelaunchPlan({
      platform: 'linux',
      packaged: true,
      e2e: false,
      argv,
      env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', APPIMAGE: '/home/me/howdunnit.AppImage' },
    });
    expect(image.relaunch).toBe(true);
    expect(image.execPath).toBe('/home/me/howdunnit.AppImage');
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: false,
        e2e: false,
        argv,
        env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      }).relaunch,
    ).toBe(false);
  });

  it('stays off for an end-to-end run and for every system but Linux', () => {
    expect(
      x11RelaunchPlan({
        platform: 'linux',
        packaged: true,
        e2e: true,
        argv,
        env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      }).relaunch,
    ).toBe(false);
    for (const platform of ['win32', 'darwin']) {
      expect(
        x11RelaunchPlan({
          platform,
          packaged: true,
          e2e: false,
          argv,
          env: { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
        }).relaunch,
      ).toBe(false);
    }
  });
});
