import { createHash } from 'node:crypto';
import { tempDir } from '../../../helpers/temp';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IGNORIT_FILE, readIgnorit } from '../../../../src/main/brain/index/ignorit';
import { encodeProjectPath } from '../../../../src/main/brain/index/paths';
import { Store } from '../../../../src/main/brain/index/store';
import { runIndexJob, type IndexJobMessage } from '../../../../src/main/brain/index-job';
import { toFtsQuery } from '../../../../src/main/brain/retrieve/query';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { commitsTouching } from '../../../helpers/commits-touching';
import { fakeGit, fakeGitOver, filesUnder } from '../../../helpers/fake-git';
import { rawSql } from '../../../helpers/raw-sql';

const BS = String.fromCharCode(92);
const NOTE_TEXT = 'DropPageMarker explains the private module.';
const NOTE_AT = 1_700_000_000_000;

interface Project {
  root: string;
  db: string;
  claude: string;
}

function project(): Project {
  const base = tempDir('ignorit-sync-');
  const root = join(base, 'proj');
  mkdirSync(join(root, 'src'), { recursive: true });
  const claude = join(base, 'claude');
  mkdirSync(claude, { recursive: true });
  return { root, db: join(base, 'index.db'), claude };
}

function writeRel(root: string, rel: string, text: string): void {
  const abs = join(root, ...rel.split('/'));
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, text);
}

/**
 * Calls `runIndexJob`, which is what reads `.ignorit`. A line error rejects with the job's message.
 * The `excludeGlobs` branch targets `syncProject` only: the job does not accept CLI `--exclude` globs, and that
 * branch is about those globs combined with the patterns read from the file.
 */
async function index(p: Project, excludeGlobs?: string[]) {
  if (excludeGlobs) {
    const fromFile = await readIgnorit(p.root);
    return syncProject({
      git: fakeGitOver(p.root),
      projectDir: p.root,
      dbPath: p.db,
      claudeDir: p.claude,
      excludeGlobs: [...fromFile, IGNORIT_FILE, ...excludeGlobs],
    });
  }
  const posted: IndexJobMessage[] = [];
  await runIndexJob({ projectDir: p.root, dbPath: p.db, claudeDir: p.claude, git: fakeGitOver(p.root) }, (m) =>
    posted.push(m),
  );
  const last = posted.at(-1);
  if (last?.type === 'error') throw new Error(last.message);
  if (last?.type !== 'done') throw new Error('index did not finish');
  const skipped: Record<string, number> = {};
  for (const row of last.summary.skipped) skipped[row.reason] = row.count;
  return { repo: { skipped, files: last.summary.codeFiles, problem: undefined } };
}

function withStore<T>(db: string, fn: (store: Store) => T): T {
  const store = new Store(db);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

function texts(db: string, q: string): string[] {
  return withStore(db, (s) => s.docs.search(toFtsQuery(q) ?? '""', 10).map((h) => h.text));
}

function rels(db: string): string[] {
  return withStore(db, (s) => s.fileTable.fileIndexRows().map((r) => r.rel)).sort();
}

function codeChunks(db: string, root: string): Array<{ rel: string; text: string }> {
  return withStore(db, (store) => {
    const rows = rawSql(store, "SELECT source, text FROM docs WHERE kind = 'code'").all() as Array<{
      source: string;
      text: string;
    }>;
    return rows.map((row) => ({
      rel: relative(root, row.source).split('\\').join('/'),
      text: row.text,
    }));
  });
}

function writeNote(db: string): void {
  withStore(db, (store) => {
    store.notes.put(
      {
        id: 'page-1',
        kind: 'feature',
        title: 'Private module',
        text: NOTE_TEXT,
        links: [{ path: 'src/drop.ts', start: 1, end: 1, section: '' }],
        related: [],
        history: [],
        status: 'written',
        model: 'test-model',
      },
      {
        now: NOTE_AT,
        vocabulary: 'private',
        sections: [{ section: 'lead', body: NOTE_TEXT }],
        snapshotOf: null,
      },
    );
  });
}

function noteSnapshot(db: string): unknown {
  return withStore(db, (store) => ({
    note: store.notes.get('page-1'),
    sections: store.notes.sectionsOfNote('page-1'),
  }));
}

function writeSession(p: Project, id: string, text: string): void {
  const dir = join(p.claude, 'projects', encodeProjectPath(p.root));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${id}.jsonl`),
    JSON.stringify({
      type: 'user',
      cwd: p.root,
      timestamp: '2026-10-01T10:00:00.000Z',
      uuid: id,
      message: { content: text },
    }),
  );
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('a project with no .ignorit', () => {
  it('indexes the code files', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    const coverage = await index(p);
    expect(coverage.repo.problem).toBeUndefined();
    expect(rels(p.db)).toEqual(expect.arrayContaining(['src/keep.ts', 'src/drop.ts']));
    expect(texts(p.db, 'KeepFnMarker').join()).toContain('KeepFnMarker');
    expect(texts(p.db, 'DropFnMarker').join()).toContain('DropFnMarker');
  });

  it('indexes a file whose name has a space', async () => {
    const p = project();
    writeRel(p.root, 'src/my file.ts', 'export function SpaceFnMarker() { return 1; }\n');
    await index(p);
    expect(rels(p.db)).toContain('src/my file.ts');
    expect(texts(p.db, 'SpaceFnMarker').join()).toContain('SpaceFnMarker');
  });

  it('does not invent an exclusion from a missing file', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    const coverage = await index(p);
    expect(coverage.repo.skipped['excluded-by-you'] ?? 0).toBe(0);
    expect(rels(p.db)).toContain('src/keep.ts');
  });
});

describe('root .ignorit exclusions', () => {
  it('leaves matching files out of the index and out of commit paths, without a .gitignore', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    writeRel(p.root, 'private/p.ts', 'export function PrivateFnMarker() { return 3; }\n');
    writeRel(p.root, '.ignorit', '# ListBodyMarker\nsrc/drop.ts\nprivate\n');
    expect(existsSync(join(p.root, '.gitignore'))).toBe(false);
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const nl = '\n';
    const git = fakeGit({
      files: () => filesUnder(p.root),
      commitLog: `${sha}\x1f2026-10-01T10:00:00+00:00\x1fRecord the public module\x1f\x1e`,
      fileLog: `\x1e${sha} ${nl}src/keep.ts${nl}src/drop.ts${nl}private/p.ts${nl}`,
    });
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ git, projectDir: p.root, dbPath: p.db, claudeDir: p.claude }, (m) => posted.push(m));
    const last = posted.at(-1);
    if (last?.type !== 'done') throw new Error('index did not finish');
    const coverage = {
      repo: {
        skipped: Object.fromEntries(last.summary.skipped.map((row) => [row.reason, row.count])),
      },
    };
    // The two named paths, and the root .ignorit itself, which is never indexed.
    expect(coverage.repo.skipped['excluded-by-you']).toBe(3);
    expect(rels(p.db)).toContain('src/keep.ts');
    expect(rels(p.db)).not.toContain('src/drop.ts');
    expect(rels(p.db)).not.toContain('private/p.ts');
    expect(rels(p.db)).not.toContain('.ignorit');
    expect(texts(p.db, 'ListBodyMarker')).toEqual([]);
    expect(texts(p.db, 'KeepFnMarker').join()).toContain('KeepFnMarker');
    expect(texts(p.db, 'DropFnMarker')).toEqual([]);
    expect(texts(p.db, 'PrivateFnMarker')).toEqual([]);
    expect(texts(p.db, 'Record').join()).toContain('Record the public module');
    const store = new Store(p.db);
    try {
      expect(commitsTouching(store, 'src/keep.ts', 5)).toHaveLength(1);
      expect(commitsTouching(store, 'src/drop.ts', 5)).toEqual([]);
      expect(commitsTouching(store, 'private/p.ts', 5)).toEqual([]);
      const rows = rawSql(store, 'SELECT path FROM commit_files ORDER BY path').all() as Array<{ path: string }>;
      expect(rows.map((row) => row.path)).toEqual(['src/keep.ts']);
    } finally {
      store.close();
    }
  });

  it('applies a backslash, a folder name and a different case, and ignores a nested file', async () => {
    const p = project();
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 1; }\n');
    writeRel(p.root, 'app/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/my file.ts', 'export function SpaceFnMarker() { return 1; }\n');
    writeRel(p.root, 'logs/out.ts', 'export function PloverOut() { return 1; }\n');
    writeRel(p.root, 'src2/keep.ts', 'export function Src2FnMarker() { return 1; }\n');
    writeRel(p.root, 'debug.log', 'export function PloverRoot() { return 1; }\n');
    writeRel(p.root, 'dir/debug.log', 'export function PloverNest() { return 1; }\n');
    writeRel(p.root, '.ignorit', ['SRC/DROP.TS', 'src/my file.ts', `logs${BS}`, 'src', '*.log'].join('\n'));
    writeRel(p.root, 'sub/.ignorit', 'app/keep.ts\n');
    await index(p);
    const names = rels(p.db);
    expect(names).toContain('app/keep.ts');
    expect(names).toContain('sub/.ignorit');
    expect(names).toContain('src2/keep.ts');
    expect(names).toContain('dir/debug.log');
    expect(names).not.toContain('src/drop.ts');
    expect(names).not.toContain('src/my file.ts');
    expect(names).not.toContain('logs/out.ts');
    expect(names).not.toContain('debug.log');
    expect(texts(p.db, 'KeepFnMarker').join()).toContain('KeepFnMarker');
    expect(texts(p.db, 'Src2FnMarker').join()).toContain('Src2FnMarker');
    expect(texts(p.db, 'DropFnMarker')).toEqual([]);
    expect(texts(p.db, 'SpaceFnMarker')).toEqual([]);
    const chunks = codeChunks(p.db, p.root);
    expect(chunks.some((chunk) => chunk.rel === 'logs/out.ts' || chunk.text.includes('PloverOut'))).toBe(false);
    expect(chunks.some((chunk) => chunk.rel === 'debug.log' || chunk.text.includes('PloverRoot'))).toBe(false);
    expect(chunks.some((chunk) => chunk.rel === 'dir/debug.log' && chunk.text.includes('PloverNest'))).toBe(true);
  });

  it('does not let a "!" exclude glob bring an excluded file back, and still re-includes a file .ignorit does not name', async () => {
    const p = project();
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'dist/bundle.min.js', 'function BundleUniqueMarker() { return 1; }\n');
    writeRel(p.root, '.ignorit', 'src/drop.ts\n');
    const coverage = await index(p, ['!src/**', '!dist/**']);
    expect(rels(p.db)).not.toContain('src/drop.ts');
    expect(texts(p.db, 'DropFnMarker')).toEqual([]);
    expect(texts(p.db, 'KeepFnMarker').join()).toContain('KeepFnMarker');
    expect(texts(p.db, 'BundleUniqueMarker').join()).toContain('BundleUniqueMarker');
    expect(coverage.repo.skipped['excluded-by-you']).toBe(2);
  });

  it('rejects a leading "!" before it writes, and leaves the earlier index, note and sessions as they were', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    writeSession(p, 'session-a', 'SessionAlphaMarker was indexed first');
    await index(p);
    writeNote(p.db);
    const noteBefore = noteSnapshot(p.db);
    const dbBefore = sha256(p.db);
    expect(texts(p.db, 'DropFnMarker').join()).toContain('DropFnMarker');
    expect(texts(p.db, 'SessionAlphaMarker').join()).toContain('SessionAlphaMarker');

    writeRel(p.root, '.ignorit', '# local\n!src/drop.ts\n');
    writeSession(p, 'session-b', 'SessionBetaMarker must stay out');
    const err = await index(p).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    const failure = err as Error;
    expect(failure.message).toContain('2');
    expect(failure.message).not.toContain('src/drop.ts');
    expect(failure.message).not.toContain(p.root);
    expect(sha256(p.db)).toBe(dbBefore);
    expect(noteSnapshot(p.db)).toEqual(noteBefore);
    expect(texts(p.db, 'DropFnMarker').join()).toContain('DropFnMarker');
    expect(texts(p.db, 'SessionAlphaMarker').join()).toContain('SessionAlphaMarker');
    expect(texts(p.db, 'SessionBetaMarker')).toEqual([]);
  });

  it('rejects an absolute path and a ".." segment before creating an index', async () => {
    const absolute = project();
    writeRel(absolute.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(absolute.root, '.ignorit', 'C:/secret\n');
    await expect(index(absolute)).rejects.toThrow(/1/);
    expect(existsSync(absolute.db)).toBe(false);

    const parent = project();
    writeRel(parent.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(parent.root, '.ignorit', 'src/keep.ts\n../outside\n');
    const err = await index(parent).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('2');
    expect((err as Error).message).not.toContain('outside');
    expect(existsSync(parent.db)).toBe(false);
  });

  it('excludes a file named by a double-star glob in a nested folder', async () => {
    const p = project();
    writeRel(p.root, 'debug.log', 'export function RootLogMarker() { return 1; }\n');
    writeRel(p.root, 'src/debug.log', 'export function NestedLogMarker() { return 1; }\n');
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, '.ignorit', '**/*.log\n');
    await index(p);
    expect(rels(p.db)).toContain('src/keep.ts');
    expect(rels(p.db)).not.toContain('debug.log');
    expect(rels(p.db)).not.toContain('src/debug.log');
    expect(texts(p.db, 'RootLogMarker')).toEqual([]);
    expect(texts(p.db, 'NestedLogMarker')).toEqual([]);
  });
});

describe('notes already built', () => {
  it('keeps the note when a later index drops the file the note names', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    await index(p);
    writeNote(p.db);
    const before = noteSnapshot(p.db);
    writeRel(p.root, '.ignorit', 'src/drop.ts\n');
    await index(p);
    expect(noteSnapshot(p.db)).toEqual(before);
    expect(rels(p.db)).not.toContain('src/drop.ts');
    expect(texts(p.db, 'DropFnMarker')).toEqual([]);
    expect(texts(p.db, 'KeepFnMarker').join()).toContain('KeepFnMarker');
    const found = withStore(p.db, (store) => store.notes.searchSections('DropPageMarker', 5).map((h) => h.noteId));
    expect(found).toContain('page-1');
  });

  it('keeps the same note when the exclusion is taken out and the file is indexed again', async () => {
    const p = project();
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    writeRel(p.root, '.ignorit', 'src/drop.ts\n');
    await index(p);
    expect(texts(p.db, 'DropFnMarker')).toEqual([]);
    writeNote(p.db);
    const before = noteSnapshot(p.db);
    writeRel(p.root, '.ignorit', '# nothing excluded\n');
    await index(p);
    expect(texts(p.db, 'DropFnMarker').join()).toContain('DropFnMarker');
    expect(noteSnapshot(p.db)).toEqual(before);
    expect(withStore(p.db, (store) => store.notes.get('page-1')?.status)).toBe('written');
    expect(withStore(p.db, (store) => store.notes.get('page-1')?.updatedAt)).toBe(NOTE_AT);
  });

  it('keeps the note when the new .ignorit is rejected', async () => {
    const p = project();
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    await index(p);
    writeNote(p.db);
    const before = noteSnapshot(p.db);
    writeRel(p.root, '.ignorit', '///secret\n');
    await expect(index(p)).rejects.toThrow(/1/);
    expect(noteSnapshot(p.db)).toEqual(before);
    expect(texts(p.db, 'DropFnMarker').join()).toContain('DropFnMarker');
  });
});

describe('runIndexJob with .ignorit', () => {
  it('posts a finished summary that does not count the excluded file', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, 'src/drop.ts', 'export function DropFnMarker() { return 2; }\n');
    writeRel(p.root, '.ignorit', 'src/drop.ts\n');
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ projectDir: p.root, dbPath: p.db, claudeDir: p.claude, git: fakeGitOver(p.root) }, (m) =>
      posted.push(m),
    );
    expect(posted.at(-1)).toMatchObject({ type: 'done' });
    const done = posted.at(-1);
    if (done?.type !== 'done') throw new Error('expected a finished index');
    expect(done.summary.problems).toEqual([]);
    expect(rels(p.db)).toContain('src/keep.ts');
    expect(rels(p.db)).not.toContain('src/drop.ts');
    expect(done.summary.codeFiles).toBe(rels(p.db).length);
  });

  it('posts a file-level failure with no line number and no folder path', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, '.ignorit', 'x'.repeat(64 * 1024 + 1));
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ projectDir: p.root, dbPath: p.db, claudeDir: p.claude, git: fakeGitOver(p.root) }, (m) =>
      posted.push(m),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'error' });
    const message = posted[0].type === 'error' ? posted[0].message : '';
    expect(message).not.toMatch(/line \d/);
    expect(message).not.toContain(p.root);
    expect(message).not.toBe('Indexing failed (ENOENT)');
    expect(existsSync(p.db)).toBe(false);
  });

  it('posts the line number of a leading "!" and neither the pattern nor the folder', async () => {
    const p = project();
    writeRel(p.root, 'src/keep.ts', 'export function KeepFnMarker() { return 1; }\n');
    writeRel(p.root, '.ignorit', '# local\n!src/drop.ts\n');
    const posted: IndexJobMessage[] = [];
    await runIndexJob({ projectDir: p.root, dbPath: p.db, claudeDir: p.claude, git: fakeGitOver(p.root) }, (m) =>
      posted.push(m),
    );
    expect(posted).toHaveLength(1);
    const message = posted[0].type === 'error' ? posted[0].message : '';
    expect(posted[0].type).toBe('error');
    expect(message).toContain('2');
    expect(message).not.toContain('src/drop.ts');
    expect(message).not.toContain(p.root);
    expect(message).not.toContain('Indexing failed');
  });
});
