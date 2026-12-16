import { afterAll, beforeAll, expect } from 'vitest';
import { tempDir, removeTempDirs } from '../helpers/temp';

// overlay-window.test.ts locks the Windows call sequence and does not pass a platform.
// It runs as win32 on every system so that sequence stays the one the file asserts.
// Linux and macOS calls are specified in tests/main/platform and tests/main/windows/overlay-platform.test.ts.
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeAll(() => {
  const path = `${expect.getState().testPath ?? ''}\n${new Error().stack ?? ''}`;
  if (!path.includes('overlay-window.test.ts')) return;
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
});

// Redirect app data and XDG config at fresh empty folders so Vitest never reads the
// developer's real Cursor database. HOME is set too: os.homedir() follows it on POSIX.
// On Windows, os.homedir() uses USERPROFILE, so HOME does not redirect it.
// Cursor-specific tests pass their own fixture directory.
process.env.APPDATA = tempDir('hdn-appdata-');
process.env.HOME = tempDir('hdn-home-');
process.env.XDG_CONFIG_HOME = tempDir('hdn-xdg-');

afterAll(() => {
  if (realPlatform) Object.defineProperty(process, 'platform', realPlatform);
  removeTempDirs();
});
