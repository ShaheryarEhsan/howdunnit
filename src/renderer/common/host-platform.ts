import { hostPlatformOf, type HostPlatform } from '../../shared/platform';

interface HostBridge {
  howdunnit?: { hostPlatform?: () => string };
}

/**
 * The platform the preload reported. A page drawn with no bridge (the unit tests of the Windows screens) keeps
 * Windows: those tests lock that screen, and a missing report must not be taken as a guess.
 */
export function rendererPlatform(): HostPlatform {
  const read = (globalThis as { window?: HostBridge }).window?.howdunnit?.hostPlatform;
  if (typeof read !== 'function') return 'win32';
  return hostPlatformOf(read());
}
