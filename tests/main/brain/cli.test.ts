import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveTarget } from '../../../src/main/brain/cli-target';
import { defaultIndexPath, projectId } from '../../../src/main/brain/index/paths';
import { Store } from '../../../src/main/brain/index/store';
import { createFixtureProject } from '../../helpers/fixture-project';
import { ROOT } from '../../helpers/paths';
import { tempDir } from '../../helpers/temp';

describe('the CLI target', () => {
  it('"." and its full path name the same folder and the same index file as the app', () => {
    const dot = resolveTarget('.');
    const full = resolveTarget(resolve('.'));
    expect(dot).toEqual(full);
    expect(dot.dbPath).toBe(defaultIndexPath(resolve('.')));
    expect(dot.dbPath.endsWith(`${projectId(resolve('.'))}.db`)).toBe(true);
  });

  it('a trailing separator does not make another project', () => {
    expect(resolveTarget(`${resolve('.')}\\`).dbPath).toBe(resolveTarget('.').dbPath);
  });

  it('--db wins over the default file', () => {
    expect(resolveTarget('.', 'C:\\somewhere\\x.db').dbPath).toBe('C:\\somewhere\\x.db');
  });
});

interface BrainRun {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs the brain CLI against a temp Claude folder, never the real home directory. */
function runBrain(args: string[], claudeDir: string): BrainRun {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir };
  try {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'src/main/brain/cli.ts', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      env,
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const failed = err as { status?: number; stdout?: string; stderr?: string };
    return { status: failed.status ?? 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

describe('npm run brain -- index --no-claude-history', () => {
  it('prints coverage with no sessions', () => {
    const fx = createFixtureProject(tempDir('cli-no-hist-'));
    const db = join(fx.base, 'index.db');
    const result = runBrain(['index', fx.project, '--db', db, '--no-claude-history'], fx.claudeDir);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Claude Code history:/);
    expect(result.stdout).not.toMatch(/\d+ sessions?/);
    const store = new Store(db);
    try {
      expect(store.files.all('session')).toEqual([]);
      expect(store.docs.count('message')).toBe(0);
      expect(store.history.includedSessionIds()).toEqual([]);
    } finally {
      store.close();
    }
  }, 60_000);

  it('indexes the temp folder sessions when the flag is absent', () => {
    const fx = createFixtureProject(tempDir('cli-hist-on-'));
    const db = join(fx.base, 'index.db');
    const result = runBrain(['index', fx.project, '--db', db], fx.claudeDir);
    expect(result.status).toBe(0);
    const store = new Store(db);
    try {
      expect(store.files.all('session').length).toBe(fx.sessions);
    } finally {
      store.close();
    }
  }, 60_000);

  it('rejects --no-claude-history combined with --claude-dir', () => {
    const fx = createFixtureProject(tempDir('cli-hist-conflict-'));
    const db = join(fx.base, 'index.db');
    const result = runBrain(
      ['index', fx.project, '--db', db, '--no-claude-history', '--claude-dir', fx.claudeDir],
      fx.claudeDir,
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/Usage/);
    expect(existsSync(db)).toBe(false);
  }, 60_000);
});
