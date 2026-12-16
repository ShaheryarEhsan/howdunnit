/** A system this app names. Anything else is treated as Linux: the row that calls no macOS-and-Windows-only method. */
export type HostPlatform = 'win32' | 'darwin' | 'linux';

/**
 * What hiding the meeting bar from a screen share can promise.
 * `supported` is Windows capture exclusion. `partial` is the macOS flag, which ScreenCaptureKit apps can ignore.
 * `unavailable` is Linux: the call is not offered and is not made.
 */
export type ScreenShareHiding = 'supported' | 'partial' | 'unavailable';

export function hostPlatformOf(platform: string): HostPlatform {
  if (platform === 'win32' || platform === 'darwin' || platform === 'linux') return platform;
  return 'linux';
}

export function screenShareHiding(platform: string): ScreenShareHiding {
  switch (hostPlatformOf(platform)) {
    case 'win32':
      return 'supported';
    case 'darwin':
      return 'partial';
    case 'linux':
      return 'unavailable';
  }
}

/**
 * The value the bar is actually given. On a system where hiding is unavailable, a stored `true` becomes `false`
 * and `tell` is set so the person is not left thinking the bar was hidden.
 */
export function screenShareForBar(
  platform: string,
  requested: boolean,
): { hideFromScreenShare: boolean; tell: boolean } {
  if (screenShareHiding(platform) === 'unavailable') {
    return { hideFromScreenShare: false, tell: requested };
  }
  return { hideFromScreenShare: requested, tell: false };
}

/** A stored accelerator in the words of `platform`. An omitted platform keeps the Windows words. */
export function prettyAccelerator(a: string, platform: string = 'win32'): string {
  const host = hostPlatformOf(platform);
  return a
    .split('+')
    .map((token) => modifierWord(token, host))
    .join('+');
}

function modifierWord(token: string, host: HostPlatform): string {
  if (token === 'CommandOrControl') return host === 'darwin' ? 'Cmd' : 'Ctrl';
  if (token === 'Alt' && host === 'darwin') return 'Option';
  if (host === 'linux' && (token === 'Meta' || token === 'Super')) return 'Super';
  return token;
}
