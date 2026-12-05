import { tempDir } from '../../../helpers/temp';
import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncProject, type SyncOptions } from '../../../../src/main/brain/sync-project';
import { ClaudeCodeSource, type SourceFs } from '../../../../src/main/brain/index/sources/claude-code';
import { failingFs } from '../../../helpers/failing-fs';
import { createFixtureProject, type Fixture } from '../../../helpers/fixture-project';
import { fakeGit, filesUnder, type FakeGit } from '../../../helpers/fake-git';
import { rawSql } from '../../../helpers/raw-sql';
import { Store } from '../../../../src/main/brain/index/store';
import { encodeProjectPath } from '../../../../src/main/brain/index/paths';
import { toFtsQuery } from '../../../../src/main/brain/retrieve/query';
import { decisionRecord } from '../../../helpers/decision-mining';

type Sync = SyncOptions & { includeClaudeHistory?: boolean };

const sync = (o: Sync) => syncProject({ git: fakeGit(), ...o });

const nl = String.fromCharCode(10);
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

const dbOf = (fx: Fixture): string => join(fx.base, 'index.db');

/** A git that lists the working tree and, when asked, one commit that touched `src/queue.ts`. */
function gitWithCommit(project: string, commits = true): FakeGit {
  return fakeGit({
    files: () => filesUnder(project),
    commitLog: commits ? `${SHA}\x1f2026-10-01T10:00:00+00:00\x1fadd the queue\x1f\x1e` : '',
    fileLog: commits ? `\x1e${SHA} ${nl}src/queue.ts${nl}` : '',
  });
}

function writeMemory(fx: Fixture, text: string): void {
  const dir = join(fx.claudeDir, 'projects', encodeProjectPath(fx.project), 'memory');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'MEMORY.md'), text);
}

interface IndexView {
  sessions: string[];
  memoryFiles: string[];
  repo: string[];
  memoryNotes: string[];
  sessionIds: string[];
  exchangeRows: number;
  messageDocs: number;
  titleDocs: number;
  memoryDocs: number;
  codeDocs: number;
  commitDocs: number;
  commits: number;
  commitFiles: string[];
  decisionIds: string[];
}

function view(db: string): IndexView {
  const store = new Store(db);
  try {
    return {
      sessions: store.files
        .all('session')
        .map((r) => r.path)
        .sort(),
      memoryFiles: store.files
        .all('memory')
        .map((r) => r.path)
        .sort(),
      repo: store.files
        .all('repo')
        .map((r) => r.path)
        .sort(),
      memoryNotes: store.history
        .memoryNotes()
        .map((n) => n.name)
        .sort(),
      sessionIds: store.history.includedSessionIds(),
      exchangeRows: Number((rawSql(store, 'SELECT COUNT(*) AS n FROM exchanges').get() as { n: number }).n),
      messageDocs: store.docs.count('message'),
      titleDocs: store.docs.count('title'),
      memoryDocs: store.docs.count('memory'),
      codeDocs: store.docs.count('code'),
      commitDocs: store.docs.count('commit'),
      commits: store.docs.distinctLocators('commit'),
      commitFiles: store.docs
        .commitFileRows()
        .map((r) => r.path)
        .sort(),
      decisionIds: store.decisions
        .all()
        .map((d) => d.id)
        .sort(),
    };
  } finally {
    store.close();
  }
}

function texts(db: string, q: string): string[] {
  const store = new Store(db);
  try {
    return store.docs.search(toFtsQuery(q) ?? '""', 10).map((h) => h.text);
  } finally {
    store.close();
  }
}

/** Evidence refs that name an exchange or a memory note the index no longer holds. */
function missingHistoryCitations(db: string): string[] {
  const store = new Store(db);
  try {
    const missing: string[] = [];
    for (const d of store.decisions.all()) {
      for (const e of d.evidence) {
        if (
          e.ref.startsWith('exchange:') &&
          store.history.exchangeByLocator(e.ref.slice('exchange:'.length)) === undefined
        )
          missing.push(e.ref);
        if (
          e.ref.startsWith('memory:') &&
          store.docs.sourceOfLocator(e.ref.slice('memory:'.length), ['memory']) === undefined
        )
          missing.push(e.ref);
      }
    }
    return missing;
  } finally {
    store.close();
  }
}

describe('leaving Claude Code history out of a sync', () => {
  it('stored sessions survive an empty sources list', async () => {
    const fx = createFixtureProject(tempDir('hist-empty-sources-'));
    const db = dbOf(fx);
    const git = fakeGit();
    await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    const before = view(db);
    expect(before.sessions.length).toBeGreaterThan(0);
    expect(before.exchangeRows).toBeGreaterThan(0);
    await sync({ projectDir: fx.project, dbPath: db, sources: [], git });
    expect(view(db).sessions).toEqual(before.sessions);
    expect(view(db).exchangeRows).toBe(before.exchangeRows);
    expect(texts(db, 'Redis').length).toBeGreaterThan(0);
  });

  it('indexes code and commits and no sessions on a first sync with history off', async () => {
    const fx = createFixtureProject(tempDir('hist-first-'));
    const db = dbOf(fx);
    const c = await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: fx.claudeDir,
      git: gitWithCommit(fx.project),
      includeClaudeHistory: false,
    });
    expect(c.sessions).toMatchObject({ included: 0, keptFromDeleted: 0, subagentRuns: 0 });
    expect(c.memoryFiles).toBe(0);
    expect(c.historyProblem).toBeUndefined();
    expect(c.repo.files).toBe(fx.codeFiles);
    expect(c.commits).toBe(1);
    const idx = view(db);
    expect(idx.sessions).toEqual([]);
    expect(idx.memoryFiles).toEqual([]);
    expect(idx.exchangeRows).toBe(0);
    expect(idx.messageDocs).toBe(0);
    expect(idx.titleDocs).toBe(0);
    expect(idx.memoryDocs).toBe(0);
    expect(idx.commits).toBe(1);
    expect(idx.commitFiles).toContain('src/queue.ts');
    expect(texts(db, 'claimJobs').length).toBeGreaterThan(0);
    expect(texts(db, 'Redis')).toEqual([]);
  });

  it('removes stored sessions, exchanges and memory notes when history is turned off', async () => {
    const fx = createFixtureProject(tempDir('hist-remove-'));
    writeMemory(fx, 'zzzzmemorymarker kept from the Claude folder\n');
    const db = dbOf(fx);
    const git = gitWithCommit(fx.project);
    const base = { projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git };
    await sync(base);
    const before = view(db);
    expect(before.sessions.length).toBeGreaterThan(0);
    expect(before.exchangeRows).toBeGreaterThan(0);
    expect(before.memoryNotes).toEqual(['MEMORY.md']);
    expect(before.memoryDocs).toBeGreaterThan(0);
    expect(before.messageDocs).toBeGreaterThan(0);
    expect(before.commits).toBe(1);
    expect(texts(db, 'zzzzmemorymarker').length).toBeGreaterThan(0);
    const c = await sync({ ...base, includeClaudeHistory: false });
    expect(c.sessions.included).toBe(0);
    expect(c.memoryFiles).toBe(0);
    expect(c.historyProblem).toBeUndefined();
    expect(c.repo.files).toBe(fx.codeFiles);
    expect(c.commits).toBe(1);
    const after = view(db);
    expect(after.sessions).toEqual([]);
    expect(after.memoryFiles).toEqual([]);
    expect(after.memoryNotes).toEqual([]);
    expect(after.exchangeRows).toBe(0);
    expect(after.messageDocs).toBe(0);
    expect(after.titleDocs).toBe(0);
    expect(after.memoryDocs).toBe(0);
    expect(after.repo).toEqual(before.repo);
    expect(after.codeDocs).toBe(before.codeDocs);
    expect(after.commits).toBe(before.commits);
    expect(after.commitDocs).toBe(before.commitDocs);
    expect(after.commitFiles).toEqual(before.commitFiles);
    expect(texts(db, 'Redis')).toEqual([]);
    expect(texts(db, 'zzzzmemorymarker')).toEqual([]);
    expect(texts(db, 'claimJobs').length).toBeGreaterThan(0);
  });

  it('indexes the sessions again when history is turned back on', async () => {
    const fx = createFixtureProject(tempDir('hist-restore-'));
    const db = dbOf(fx);
    const git = fakeGit();
    const base = { projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git };
    await sync({ ...base, includeClaudeHistory: false });
    expect(view(db).sessions).toEqual([]);
    const c = await sync(base);
    expect(c.sessions.included).toBe(fx.sessions);
    expect(c.historyProblem).toBeUndefined();
    expect(view(db).exchangeRows).toBeGreaterThan(0);
    expect(texts(db, 'Redis').length).toBeGreaterThan(0);
  });

  it('reports no history problem and drops stored sessions when the Claude folder is missing', async () => {
    const fx = createFixtureProject(tempDir('hist-missing-'));
    const db = dbOf(fx);
    const git = fakeGit();
    await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    expect(view(db).sessions.length).toBeGreaterThan(0);
    const c = await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: join(fx.base, 'no-such-claude'),
      git,
      includeClaudeHistory: false,
    });
    expect(c.historyProblem).toBeUndefined();
    expect(c.sessions.included).toBe(0);
    expect(view(db).sessions).toEqual([]);
    expect(view(db).exchangeRows).toBe(0);
  });

  it('reports no history problem and drops stored sessions when the Claude folder cannot be read', async () => {
    const fx = createFixtureProject(tempDir('hist-unreadable-'));
    const db = dbOf(fx);
    const git = fakeGit();
    await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    expect(view(db).sessions.length).toBeGreaterThan(0);
    const bad = join(fx.base, 'bad-claude');
    mkdirSync(bad);
    writeFileSync(join(bad, 'projects'), 'not a directory');
    const c = await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: bad,
      git,
      includeClaudeHistory: false,
    });
    expect(c.historyProblem).toBeUndefined();
    expect(c.sessions.included).toBe(0);
    expect(view(db).sessions).toEqual([]);
  });

  it('does not call the history source when history is off', async () => {
    const fx = createFixtureProject(tempDir('hist-unopened-'));
    const db = dbOf(fx);
    const git = fakeGit();
    await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    expect(view(db).sessions.length).toBeGreaterThan(0);
    let reads = 0;
    const inner = failingFs({ [join(fx.claudeDir, 'projects')]: 'EACCES' });
    const counting: SourceFs = {
      readdir: ((p: unknown, o?: unknown) => {
        reads += 1;
        return inner.readdir(p as string, o as never);
      }) as SourceFs['readdir'],
      stat: ((p: unknown) => {
        reads += 1;
        return inner.stat(p as string);
      }) as SourceFs['stat'],
    };
    const c = await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: fx.claudeDir,
      git,
      sources: [new ClaudeCodeSource(fx.claudeDir, counting)],
      includeClaudeHistory: false,
    });
    expect(reads).toBe(0);
    expect(c.historyProblem).toBeUndefined();
    expect(view(db).sessions).toEqual([]);
    expect(view(db).exchangeRows).toBe(0);
  });

  it('removes a session that belongs to a retired worktree', async () => {
    const fx = createFixtureProject(tempDir('hist-retired-'));
    const db = dbOf(fx);
    const wt = join(fx.base, 'retired-wt');
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, '.git'), 'gitdir: ../project/.git/worktrees/retired\n');
    const history = join(fx.claudeDir, 'projects', encodeProjectPath(wt));
    mkdirSync(history, { recursive: true });
    writeFileSync(
      join(history, 'wt-session.jsonl'),
      JSON.stringify({
        type: 'user',
        cwd: wt,
        timestamp: '2026-10-03T10:00:00Z',
        uuid: 'wt-1',
        message: { content: 'retiredworktreemarker about the old checkout' },
      }),
    );
    let listed = `worktree ${fx.project}${nl}${nl}worktree ${wt}${nl}`;
    const git = fakeGit({ files: () => filesUnder(fx.project), worktrees: () => listed });
    const base = { projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git };
    await sync(base);
    expect(texts(db, 'retiredworktreemarker').length).toBeGreaterThan(0);
    listed = `worktree ${fx.project}${nl}`;
    const kept = await sync(base);
    expect(kept.sessions.included).toBeGreaterThan(0);
    expect(texts(db, 'retiredworktreemarker').length).toBeGreaterThan(0);
    const c = await sync({ ...base, includeClaudeHistory: false });
    expect(c.sessions.included).toBe(0);
    expect(c.historyProblem).toBeUndefined();
    expect(view(db).sessions).toEqual([]);
    expect(texts(db, 'retiredworktreemarker')).toEqual([]);
    expect(texts(db, 'claimJobs').length).toBeGreaterThan(0);
  });

  it('changes nothing on a second sync with history off', async () => {
    const fx = createFixtureProject(tempDir('hist-twice-'));
    writeMemory(fx, 'zzzzmemorymarker kept from the Claude folder\n');
    const db = dbOf(fx);
    const git = gitWithCommit(fx.project);
    const base = { projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git };
    await sync(base);
    const first = await sync({ ...base, includeClaudeHistory: false });
    const snap = view(db);
    expect(snap.sessions).toEqual([]);
    expect(snap.exchangeRows).toBe(0);
    expect(snap.memoryDocs).toBe(0);
    const second = await sync({ ...base, includeClaudeHistory: false });
    expect({ ...second, tookMs: first.tookMs }).toEqual(first);
    expect(view(db)).toEqual(snap);
  });

  it('indexes code when the project has no sessions', async () => {
    const fx = createFixtureProject(tempDir('hist-none-'));
    const empty = join(fx.base, 'empty-claude');
    mkdirSync(join(empty, 'projects'), { recursive: true });
    const c = await sync({
      projectDir: fx.project,
      dbPath: dbOf(fx),
      claudeDir: empty,
      includeClaudeHistory: false,
    });
    expect(c.sessions.included).toBe(0);
    expect(c.memoryFiles).toBe(0);
    expect(c.historyProblem).toBeUndefined();
    expect(c.repo.files).toBe(fx.codeFiles);
    expect(view(dbOf(fx)).sessions).toEqual([]);
  });

  it('keeps stored sessions and reads a new one when the option is absent', async () => {
    const fx = createFixtureProject(tempDir('hist-absent-'));
    const db = dbOf(fx);
    const dir = join(fx.claudeDir, 'projects', encodeProjectPath(fx.project));
    const names = readdirSync(dir)
      .filter((n) => n.endsWith('.jsonl'))
      .sort();
    expect(names.length).toBe(fx.sessions);
    const held = names[1];
    const aside = join(fx.base, held);
    renameSync(join(dir, held), aside);
    const git = fakeGit();
    const first = await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    expect(first.sessions.included).toBe(1);
    const kept = view(db).sessions;
    renameSync(aside, join(dir, held));
    const second = await sync({ projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git });
    expect(second.sessions.included).toBe(fx.sessions);
    const after = view(db).sessions;
    expect(after.length).toBe(fx.sessions);
    for (const path of kept) expect(after).toContain(path);
  });

  it('reads sessions when history is explicitly on', async () => {
    const fx = createFixtureProject(tempDir('hist-on-'));
    const c = await sync({
      projectDir: fx.project,
      dbPath: dbOf(fx),
      claudeDir: fx.claudeDir,
      includeClaudeHistory: true,
    });
    expect(c.sessions.included).toBe(fx.sessions);
    expect(c.historyAvailable).toBe(true);
    expect(view(dbOf(fx)).exchangeRows).toBeGreaterThan(0);
  });

  it('keeps earlier commits when git returns none and history is off', async () => {
    const fx = createFixtureProject(tempDir('hist-git-fail-'));
    const db = dbOf(fx);
    await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: fx.claudeDir,
      git: gitWithCommit(fx.project, true),
    });
    const before = view(db);
    expect(before.commits).toBe(1);
    expect(before.commitFiles).toContain('src/queue.ts');
    expect(before.sessions.length).toBeGreaterThan(0);
    const c = await sync({
      projectDir: fx.project,
      dbPath: db,
      claudeDir: fx.claudeDir,
      git: gitWithCommit(fx.project, false),
      includeClaudeHistory: false,
    });
    expect(c.historyProblem).toBeUndefined();
    expect(c.commits).toBe(1);
    const after = view(db);
    expect(after.sessions).toEqual([]);
    expect(after.exchangeRows).toBe(0);
    expect(after.commits).toBe(before.commits);
    expect(after.commitDocs).toBe(before.commitDocs);
    expect(after.commitFiles).toEqual(before.commitFiles);
    expect(after.repo).toEqual(before.repo);
    expect(after.codeDocs).toBe(before.codeDocs);
  });

  it('drops a decision record that cites only a removed session', async () => {
    const fx = createFixtureProject(tempDir('hist-decision-'));
    const db = dbOf(fx);
    const git = gitWithCommit(fx.project);
    const base = { projectDir: fx.project, dbPath: db, claudeDir: fx.claudeDir, git };
    await sync(base);
    const store = new Store(db);
    let ref: string;
    try {
      const sessionId = store.history.includedSessionIds()[0];
      const ex = sessionId ? store.history.exchangesOf(sessionId)[0] : undefined;
      if (!sessionId || !ex) throw new Error('fixture produced no exchange');
      ref = `exchange:${ex.userLocator}`;
      const quote = ex.userText.slice(0, 80);
      const d = decisionRecord({
        id: 'from-session',
        episode: `disc:${sessionId}:0`,
        title: 'SessionOnlyChoiceMarker',
        anchors: [],
        evidence: [{ ref, quote }],
      });
      store.decisions.putDecisions({ id: d.episode, hash: 'h-from-session' }, [d]);
      expect(store.decisions.get('from-session')?.evidence).toEqual([{ ref, quote }]);
    } finally {
      store.close();
    }
    const c = await sync({ ...base, includeClaudeHistory: false });
    expect(c.historyProblem).toBeUndefined();
    expect(c.commits).toBe(1);
    const after = new Store(db);
    try {
      expect(after.files.all('session')).toEqual([]);
      expect(after.history.exchangeByLocator(ref.slice('exchange:'.length))).toBeUndefined();
      expect(after.decisions.get('from-session')).toBeUndefined();
      expect(after.docs.docsOf('decisions').some((d) => d.text.includes('SessionOnlyChoiceMarker'))).toBe(false);
    } finally {
      after.close();
    }
    expect(missingHistoryCitations(db)).toEqual([]);
    expect(view(db).commits).toBe(1);
  });
});
