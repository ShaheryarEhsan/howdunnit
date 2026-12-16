import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMX_GUARD_MISSING } from '../../../../src/main/brain/embed/deny-amx';
import { ROOT, fromRoot } from '../../../helpers/paths';

const electronPath = createRequire(import.meta.url)('electron') as string;
const script = fromRoot('tests', 'main', 'brain', 'embed', 'semantic-on-electron.cjs');

function electronOutput(cwd: string): string {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOWDUNNIT_MODEL_DIR = join(ROOT, 'resources', 'models', 'snowflake-arctic-embed-s');
  const result = spawnSync('xvfb-run', ['-a', electronPath, '--no-sandbox', '--disable-gpu', script], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

function expectGuardInstalled(output: string): void {
  expect(output).toContain('semantic-search:on');
  expect(output).not.toContain('semantic-search:off');
  expect(output).not.toContain(AMX_GUARD_MISSING);
  expect(output).toMatch(/Seccomp:\s*2/);
  expect(output).toContain('repeats-identical:yes');
}

describe('semantic search under Electron', () => {
  it.skipIf(process.platform !== 'linux' || process.arch !== 'x64')(
    'loads the embedder so semantic search is on',
    () => {
      expectGuardInstalled(electronOutput(ROOT));
    },
    90_000,
  );

  it.skipIf(process.platform !== 'linux' || process.arch !== 'x64')(
    'installs the guard when the working directory is outside the repo',
    () => {
      expectGuardInstalled(electronOutput('/tmp'));
    },
    90_000,
  );
});
