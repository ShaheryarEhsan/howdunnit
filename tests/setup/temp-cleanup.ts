import { afterAll } from 'vitest';
import { tempDir, removeTempDirs } from '../helpers/temp';

// Redirect APPDATA to a fresh empty folder so Vitest never reads the developer's real
// Cursor database or app data. Cursor-specific tests pass their own fixture directory.
process.env.APPDATA = tempDir('hdn-appdata-');

afterAll(removeTempDirs);
