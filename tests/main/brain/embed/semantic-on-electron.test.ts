import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, fromRoot } from '../../../helpers/paths';

const electronPath = createRequire(import.meta.url)('electron') as string;
const script = fromRoot('tests', 'main', 'brain', 'embed', 'semantic-on-electron.cjs');

describe('semantic search under Electron', () => {
  it.skipIf(process.platform !== 'linux' || process.arch !== 'x64')(
    'loads the embedder so semantic search is on',
    () => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      env.HOWDUNNIT_MODEL_DIR = join(ROOT, 'resources', 'models', 'snowflake-arctic-embed-s');
      const out = execFileSync('xvfb-run', ['-a', electronPath, '--no-sandbox', '--disable-gpu', script], {
        cwd: ROOT,
        env,
        encoding: 'utf8',
        timeout: 60_000,
      });
      expect(out).toContain('semantic-search:on');
      expect(out).not.toContain('semantic-search:off');
    },
    90_000,
  );
});
