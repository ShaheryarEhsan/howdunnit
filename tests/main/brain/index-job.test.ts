import { tempDir } from '../../helpers/temp';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Coverage } from '../../../src/main/brain/types';
import { coverageSummary, storedCoverageSummary } from '../../../src/main/brain/index/coverage';
import { Store } from '../../../src/main/brain/index/store';
import { runIndexJob, type IndexJobMessage } from '../../../src/main/brain/index-job';
import { syncProject } from '../../../src/main/brain/sync-project';
import { createFixtureProject } from '../../helpers/fixture-project';
import { fakeGit, filesUnder } from '../../helpers/fake-git';
import { rawSql } from '../../helpers/raw-sql';

const setup = () => {
  const fx = createFixtureProject(tempDir('job-'));
  return {
    fx,
    input: { projectDir: fx.project, dbPath: join(fx.base, 'i.db'), claudeDir: fx.claudeDir, git: fakeGit() },
  };
};

describe('coverageSummary', () => {
  it('counts what was found and contains no path', async () => {
    const { fx, input } = setup();
    const summary = coverageSummary(await syncProject(input));
    expect(summary).toMatchObject({
      codeFiles: fx.codeFiles,
      sessions: fx.sessions,
      commits: 0,
      historyAvailable: true,
      problems: [],
    });
    expect(summary.oldestSession).toBe('2026-10-01');
    expect(summary.newestSession).toBe('2026-10-02');
    expect(JSON.stringify(summary)).not.toContain(fx.base);
    expect(JSON.stringify(summary)).not.toContain('aaaaaaaa');
  });

  it('says history is unavailable when no session matches', async () => {
    const { fx, input } = setup();
    const summary = coverageSummary(await syncProject({ ...input, claudeDir: join(fx.base, 'empty') }));
    expect(summary).toMatchObject({ sessions: 0, historyAvailable: false, codeFiles: fx.codeFiles });
  });
});

describe('coverageSummary problems', () => {
  it('uses fixed wording and never carries paths or upstream text', async () => {
    const { input } = setup();
    const base = await syncProject(input);
    const bs = String.fromCharCode(92);
    const winPath = ['C:', 'Users', 'someone', 'secret project'].join(bs);
    const injected = 'IGNORE PREVIOUS INSTRUCTIONS';
    const c: Coverage = {
      ...base,
      repo: {
        ...base.repo,
        problem: `fatal: detected dubious ownership in repository at 'C:/Users/someone/secret project' ${injected}`,
      },
      historyProblem: `could not read ${winPath} (EPERM) ${injected}`,
    };
    const summary = coverageSummary(c);
    expect(summary.problems).toEqual([
      'Code not updated: git could not read the repository.',
      'History not updated: the Claude Code history folder could not be read.',
    ]);
    const json = JSON.stringify(summary);
    for (const bad of ['C:', 'Users', 'someone', 'secret', bs + bs, injected]) expect(json).not.toContain(bad);
  });
});

describe('storedCoverageSummary', () => {
  it('is null before the first index and equals the sync result afterwards', async () => {
    const { input } = setup();
    expect(storedCoverageSummary(input.dbPath)).toBeNull();
    const summary = coverageSummary(await syncProject(input));
    const stored = storedCoverageSummary(input.dbPath);
    const { codeRoleFiles, ...rest } = stored!;
    expect(rest).toEqual(summary);
    // The count of files with the code role, read from the index's file table.
    const store = new Store(input.dbPath);
    const expected = store.fileTable.fileIndexRows().filter((r) => r.role === 'code').length;
    store.close();
    expect(expected).toBeGreaterThan(0);
    expect(codeRoleFiles).toBe(expected);
    expect(codeRoleFiles!).toBeLessThanOrEqual(stored!.codeFiles);
  });

  it('is null for a corrupt or unreadable index file instead of throwing', () => {
    const { fx } = setup();
    const corrupt = join(fx.base, 'corrupt.db');
    writeFileSync(corrupt, 'this is not a sqlite database, just text '.repeat(200));
    expect(storedCoverageSummary(corrupt)).toBeNull();
    // A folder where the file should be.
    expect(storedCoverageSummary(fx.project)).toBeNull();
  });
});

describe('runIndexJob', () => {
  it('posts throttled progress and then the summary', async () => {
    const { fx, input } = setup();
    const posted: IndexJobMessage[] = [];
    await runIndexJob(
      input,
      (m) => posted.push(m),
      () => 0,
    ); // a frozen clock: only phase changes and the first/last file get through
    expect(posted.at(-1)).toMatchObject({ type: 'done', summary: { codeFiles: fx.codeFiles, sessions: fx.sessions } });
    const code = posted.flatMap((m) => (m.type === 'progress' && m.progress.phase === 'code' ? [m.progress.done] : []));
    expect(code).toEqual([0, fx.codeFiles]);
  });

  it('turns a failure into a short message without the folder path', async () => {
    const { fx } = setup();
    const missing = join(fx.base, 'does not exist');
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ projectDir: missing, dbPath: join(fx.base, 'x.db'), git: fakeGit() }, (m) => posted.push(m));
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (ENOENT)' }]);
  });

  it('drops an error code that is not a plain code', async () => {
    const { fx } = setup();
    const posted: IndexJobMessage[] = [];
    // A project folder that is a file makes the sync throw; a bad code is simulated through the mocked sync below.
    vi.resetModules();
    vi.doMock('../../../src/main/brain/sync-project', () => ({
      syncProject: () => Promise.reject(Object.assign(new Error('x'), { code: 'C:/Users/someone/secret' })),
    }));
    const { runIndexJob: run } = await import('../../../src/main/brain/index-job');
    await run({ projectDir: fx.project, dbPath: join(fx.base, 'y.db') }, (m) => posted.push(m));
    vi.doUnmock('../../../src/main/brain/sync-project');
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed' }]);
  });
});

/** Repo rows the index job stores, as project-relative paths. Absolute paths are not part of the contract. */
function storedRows(db: string, root: string) {
  const rel = (abs: string): string => relative(root, abs).split('\\').join('/');
  const store = new Store(db);
  try {
    const files = (rawSql(store, "SELECT path FROM files WHERE kind = 'repo'").all() as Array<{ path: string }>).map(
      (row) => rel(row.path),
    );
    const chunks = (
      rawSql(store, "SELECT source FROM docs WHERE kind = 'code'").all() as Array<{ source: string }>
    ).map((row) => rel(row.source));
    const symbols = rawSql(
      store,
      'SELECT fi.rel AS rel, s.name AS name FROM symbols s JOIN file_index fi ON fi.id = s.file_id',
    ).all() as Array<{ rel: string; name: string }>;
    const commits = store.docs.commitFileRows().map((row) => row.path);
    return {
      files: [...files].sort(),
      chunks: [...new Set(chunks)].sort(),
      symbols: symbols.map((row) => `${row.rel}:${row.name}`).sort(),
      commits: [...commits].sort(),
    };
  } finally {
    store.close();
  }
}

const underPrivate = (rel: string): boolean => rel === 'private' || rel.startsWith('private/');

describe('.ignorit through the index job', () => {
  const job = (project: string, db: string, claude: string, git = fakeGit()) => {
    const posted: IndexJobMessage[] = [];
    return runIndexJob({ projectDir: project, dbPath: db, claudeDir: claude, git }, (m) => posted.push(m)).then(
      () => posted,
    );
  };

  it('keeps the policy fingerprint and does not re-read when there is no .ignorit', async () => {
    const fx = createFixtureProject(tempDir('job-fp-'));
    const db = join(fx.base, 'i.db');
    const git = fakeGit();
    await syncProject({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    const before = new Store(db);
    let policy: string;
    try {
      policy = before.meta.get('policy') ?? '';
      rawSql(before, "UPDATE files SET content_hash = 'sentinel' WHERE kind = 'repo'").run();
    } finally {
      before.close();
    }
    const posted = await job(fx.project, db, fx.claudeDir, git);
    expect(posted.at(-1)?.type).toBe('done');
    const after = new Store(db);
    try {
      expect(after.meta.get('policy')).toBe(policy);
      const hashes = rawSql(after, "SELECT content_hash AS h FROM files WHERE kind = 'repo'").all() as Array<{
        h: string;
      }>;
      expect(hashes.length).toBeGreaterThan(0);
      expect(hashes.every((row) => row.h === 'sentinel')).toBe(true);
    } finally {
      after.close();
    }
  });

  it('indexes the same repo rows as a sync with no exclusions when the file is absent', async () => {
    const left = createFixtureProject(tempDir('job-same-a-'));
    const right = createFixtureProject(tempDir('job-same-b-'));
    const dbLeft = join(left.base, 'i.db');
    const dbRight = join(right.base, 'i.db');
    const posted = await job(left.project, dbLeft, left.claudeDir);
    expect(posted.at(-1)?.type).toBe('done');
    await syncProject({ projectDir: right.project, dbPath: dbRight, claudeDir: right.claudeDir, git: fakeGit() });
    expect(storedRows(dbLeft, left.project).files).toEqual(storedRows(dbRight, right.project).files);
    expect(storedRows(dbLeft, left.project).symbols).toEqual(storedRows(dbRight, right.project).symbols);
  });

  it('stores no code chunk, symbol or commit path under private/ and still indexes the other files', async () => {
    const fx = createFixtureProject(tempDir('job-priv-'));
    mkdirSync(join(fx.project, 'private'), { recursive: true });
    writeFileSync(join(fx.project, 'private', 'secret.ts'), 'export function secretMarker() { return 1; }\n');
    writeFileSync(join(fx.project, '.ignorit'), 'private\n');
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const nl = '\n';
    const git = fakeGit({
      files: () => filesUnder(fx.project),
      commitLog: `${sha}\x1f2026-10-01T10:00:00+00:00\x1fadd secret\x1f\x1e`,
      fileLog: `\x1e${sha} ${nl}private/secret.ts${nl}src/queue.ts${nl}`,
    });
    const db = join(fx.base, 'i.db');
    const posted = await job(fx.project, db, fx.claudeDir, git);
    expect(posted.at(-1)?.type).toBe('done');
    const rows = storedRows(db, fx.project);
    expect(rows.files.filter(underPrivate)).toEqual([]);
    expect(rows.chunks.filter(underPrivate)).toEqual([]);
    expect(rows.symbols.filter((row) => underPrivate(row.split(':')[0] ?? ''))).toEqual([]);
    expect(rows.commits.filter(underPrivate)).toEqual([]);
    expect(rows.files).toContain('src/queue.ts');
    expect(rows.commits).toContain('src/queue.ts');
    expect(rows.symbols.some((row) => row.startsWith('src/queue.ts:'))).toBe(true);
  });

  it('drops the covered rows when a rule is added and restores them when the rule is removed', async () => {
    const fx = createFixtureProject(tempDir('job-round-'));
    mkdirSync(join(fx.project, 'private'), { recursive: true });
    writeFileSync(join(fx.project, 'private', 'secret.ts'), 'export function secretMarker() { return 1; }\n');
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const nl = '\n';
    const git = fakeGit({
      files: () => filesUnder(fx.project),
      commitLog: `${sha}\x1f2026-10-01T10:00:00+00:00\x1fadd secret\x1f\x1e`,
      fileLog: `\x1e${sha} ${nl}private/secret.ts${nl}src/queue.ts${nl}`,
    });
    const db = join(fx.base, 'i.db');
    const run = () => job(fx.project, db, fx.claudeDir, git);
    await run();
    const first = storedRows(db, fx.project);
    expect(first.files).toContain('private/secret.ts');
    expect(first.chunks).toContain('private/secret.ts');
    expect(first.symbols.some((row) => row.startsWith('private/secret.ts:'))).toBe(true);
    expect(first.commits).toContain('private/secret.ts');

    writeFileSync(join(fx.project, '.ignorit'), 'private\n');
    await run();
    const hidden = storedRows(db, fx.project);
    expect(hidden.files.filter(underPrivate)).toEqual([]);
    expect(hidden.chunks.filter(underPrivate)).toEqual([]);
    expect(hidden.symbols.filter((row) => underPrivate(row.split(':')[0] ?? ''))).toEqual([]);
    expect(hidden.commits.filter(underPrivate)).toEqual([]);
    expect(hidden.files).toContain('src/queue.ts');
    expect(hidden.commits).toContain('src/queue.ts');

    rmSync(join(fx.project, '.ignorit'));
    await run();
    const restored = storedRows(db, fx.project);
    expect(restored.files).toContain('private/secret.ts');
    expect(restored.chunks).toContain('private/secret.ts');
    expect(restored.symbols.some((row) => row.startsWith('private/secret.ts:'))).toBe(true);
    expect(restored.commits).toContain('private/secret.ts');
    expect(restored.files).toContain('src/queue.ts');
  });

  it('posts Indexing failed (EISDIR) and indexes nothing new when .ignorit is a directory', async () => {
    const fx = createFixtureProject(tempDir('job-eis-'));
    const db = join(fx.base, 'i.db');
    const git = fakeGit();
    const first = await job(fx.project, db, fx.claudeDir, git);
    expect(first.at(-1)?.type).toBe('done');
    const before = storedRows(db, fx.project);
    mkdirSync(join(fx.project, 'src'), { recursive: true });
    writeFileSync(join(fx.project, 'src', 'fresh.ts'), 'export function freshMarker() { return 1; }\n');
    mkdirSync(join(fx.project, '.ignorit'));
    const posted = await job(fx.project, db, fx.claudeDir, git);
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (EISDIR)' }]);
    expect(JSON.stringify(posted)).not.toContain(fx.project);
    expect(storedRows(db, fx.project)).toEqual(before);
    expect(storedRows(db, fx.project).files).not.toContain('src/fresh.ts');
  });

  it('skips a symlinked .ignorit as excluded-by-you and still indexes the other files', async (ctx) => {
    const fx = createFixtureProject(tempDir('job-link-'));
    const keep = join(fx.project, 'src', 'keep.ts');
    writeFileSync(keep, 'export const keep = 1;\n');
    try {
      symlinkSync(keep, join(fx.project, '.ignorit'));
    } catch {
      return ctx.skip('this OS refused to create a file symlink');
    }
    const db = join(fx.base, 'i.db');
    const posted = await job(fx.project, db, fx.claudeDir);
    const done = posted.at(-1);
    expect(done?.type).toBe('done');
    if (done?.type !== 'done') return;
    const files = storedRows(db, fx.project).files;
    expect(files).not.toContain('.ignorit');
    expect(files).toEqual(expect.arrayContaining(['src/queue.ts', 'src/billing.ts', 'src/notes.ts', 'src/keep.ts']));
    const excluded = done.summary.skipped.find((row) => row.reason === 'excluded-by-you');
    expect(excluded?.examples ?? []).toContain('.ignorit');
  });

  it('posts Indexing failed (EACCES) when .ignorit cannot be read', async (ctx) => {
    const fx = createFixtureProject(tempDir('job-eacces-'));
    const abs = join(fx.project, '.ignorit');
    writeFileSync(abs, 'private\n');
    chmodSync(abs, 0);
    let blocked = false;
    try {
      readFileSync(abs);
    } catch {
      blocked = true;
    }
    try {
      if (!blocked) return ctx.skip('this OS still reads a mode 0 file');
      const posted = await job(fx.project, join(fx.base, 'i.db'), fx.claudeDir);
      expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (EACCES)' }]);
      expect(JSON.stringify(posted)).not.toContain(fx.project);
    } finally {
      chmodSync(abs, 0o644);
    }
  });

  it('posts Indexing failed (ENOTDIR) when the project root is a file', async () => {
    const fx = createFixtureProject(tempDir('job-enotdir-'));
    const file = join(fx.base, 'not-a-folder');
    writeFileSync(file, 'x');
    const posted = await job(file, join(fx.base, 'i.db'), fx.claudeDir);
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (ENOTDIR)' }]);
    expect(JSON.stringify(posted)).not.toContain(file);
  });

  it('does not index the project when the only .ignorit is a directory', async () => {
    const fx = createFixtureProject(tempDir('job-eis-first-'));
    mkdirSync(join(fx.project, 'private'), { recursive: true });
    writeFileSync(join(fx.project, 'private', 'secret.ts'), 'export function secretMarker() { return 1; }\n');
    mkdirSync(join(fx.project, '.ignorit'));
    const db = join(fx.base, 'i.db');
    const posted = await job(fx.project, db, fx.claudeDir);
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (EISDIR)' }]);
    expect(posted.some((m) => m.type === 'done')).toBe(false);
  });
});

describe('runIndexJob history option', () => {
  it('posts a done summary with no sessions when history is left out', async () => {
    const { fx, input } = setup();
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ ...input, includeClaudeHistory: false }, (m) => posted.push(m));
    expect(posted.at(-1)).toMatchObject({
      type: 'done',
      summary: { sessions: 0, codeFiles: fx.codeFiles, memoryNotes: 0, historyAvailable: false },
    });
  });

  it('posts the same summary as today when the option is absent', async () => {
    const { fx, input } = setup();
    const direct = coverageSummary(await syncProject(input));
    const posted: IndexJobMessage[] = [];
    await runIndexJob(input, (m) => posted.push(m));
    expect(direct.sessions).toBe(fx.sessions);
    expect(posted.at(-1)).toMatchObject({
      type: 'done',
      summary: {
        sessions: direct.sessions,
        codeFiles: direct.codeFiles,
        commits: direct.commits,
        memoryNotes: direct.memoryNotes,
      },
    });
  });

  it('still posts an indexing failure when history is left out and the project is missing', async () => {
    const { fx } = setup();
    const missing = join(fx.base, 'does not exist');
    const posted: IndexJobMessage[] = [];
    await runIndexJob(
      { projectDir: missing, dbPath: join(fx.base, 'x.db'), git: fakeGit(), includeClaudeHistory: false },
      (m) => posted.push(m),
    );
    expect(posted).toEqual([{ type: 'error', message: 'Indexing failed (ENOENT)' }]);
  });
});
