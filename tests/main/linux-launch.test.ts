import { describe, expect, it } from 'vitest';
import { linuxPasswordStore } from '../../src/main/linux-launch';

describe('linuxPasswordStore', () => {
  it('asks for the gnome keyring in a packaged session that is not KDE', () => {
    expect(linuxPasswordStore({ platform: 'linux', packaged: true, env: { XDG_CURRENT_DESKTOP: 'sway' } })).toBe(
      'gnome-libsecret',
    );
    expect(linuxPasswordStore({ platform: 'linux', packaged: true, env: {} })).toBe('gnome-libsecret');
    expect(linuxPasswordStore({ platform: 'linux', packaged: true, env: { XDG_CURRENT_DESKTOP: 'KDE' } })).toBeNull();
    expect(linuxPasswordStore({ platform: 'linux', packaged: true, env: { KDE_FULL_SESSION: 'true' } })).toBeNull();
  });

  it('an unpackaged launch asks only when the test variable names the store', () => {
    expect(
      linuxPasswordStore({
        platform: 'linux',
        packaged: false,
        env: { HOWDUNNIT_PASSWORD_STORE: 'gnome-libsecret' },
      }),
    ).toBe('gnome-libsecret');
    expect(linuxPasswordStore({ platform: 'linux', packaged: false, env: { XDG_CURRENT_DESKTOP: 'sway' } })).toBeNull();
    expect(linuxPasswordStore({ platform: 'win32', packaged: true, env: {} })).toBeNull();
  });
});
