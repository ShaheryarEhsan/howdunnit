/**
 * Which password store Chromium should use on Linux.
 * A packaged app outside KDE asks for the gnome keyring. An unpackaged launch does that only when a test
 * set HOWDUNNIT_PASSWORD_STORE, so `npm run dev` is unchanged and the end-to-end job can name the store.
 */
export function linuxPasswordStore(input: {
  platform: string;
  packaged: boolean;
  env: NodeJS.ProcessEnv;
}): 'gnome-libsecret' | null {
  if (input.platform !== 'linux') return null;
  if (!input.packaged) {
    return input.env.HOWDUNNIT_PASSWORD_STORE === 'gnome-libsecret' ? 'gnome-libsecret' : null;
  }
  const desktop = input.env.XDG_CURRENT_DESKTOP ?? '';
  if (/kde/i.test(desktop) || input.env.KDE_FULL_SESSION === 'true') return null;
  return 'gnome-libsecret';
}
