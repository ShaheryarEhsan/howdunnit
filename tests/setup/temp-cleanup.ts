import { afterAll } from 'vitest';
import { tempDir, removeTempDirs } from '../helpers/temp';

// Redirect app data, home and XDG config at fresh empty folders so Vitest never reads the
// developer's real Cursor database. Cursor-specific tests pass their own fixture directory.
process.env.APPDATA = tempDir('hdn-appdata-');
process.env.HOME = tempDir('hdn-home-');
process.env.XDG_CONFIG_HOME = tempDir('hdn-xdg-');

afterAll(removeTempDirs);
