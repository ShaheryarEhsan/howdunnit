import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { CursorSource } from '../../../../../src/main/brain/index/sources/cursor';
import type { SessionFile } from '../../../../../src/main/brain/index/sources/types';
import { writeCursorHome } from '../../../../helpers/cursor-db';
import { tempDir } from '../../../../helpers/temp';

const PROJ = 'C:\\proj';
const PROJ_URI = 'file:///c%3A/proj';

function ids(files: SessionFile[]): string[] {
  return files.map((f) => f.sessionId).sort();
}

function file(files: SessionFile[], id: string): SessionFile {
  const found = files.find((f) => f.sessionId === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

describe('CursorSource.discover', () => {
  it('maps composerHeaders workspaceId through workspace.json and keeps only that project', async () => {
    const user = tempDir('cursor-headers-');
    const home = writeCursorHome(user, {
      headers: [
        {
          composerId: 'proj-chat',
          workspaceId: 'w-proj',
          lastUpdatedAt: 10,
          value: JSON.stringify({ fullConversationHeadersOnly: [{}, {}, {}] }),
        },
        { composerId: 'nested-chat', workspaceId: 'w-nested', lastUpdatedAt: 11 },
        { composerId: 'other-chat', workspaceId: 'w-other', lastUpdatedAt: 12 },
      ],
      workspaces: [
        { id: 'w-proj', json: { folder: PROJ_URI } },
        { id: 'w-nested', json: { folder: 'file:///c%3A/proj/pkg' } },
        { id: 'w-other', json: { folder: 'file:///c%3A/other' } },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['nested-chat', 'proj-chat']);
    expect(found.unreadable).toEqual([]);
    const proj = file(found.files, 'proj-chat');
    expect(proj).toMatchObject({
      sessionId: 'proj-chat',
      path: join(home.dbPath, 'proj-chat'),
      inProjectDir: true,
      size: 0,
    });
    expect(file(found.files, 'nested-chat').inProjectDir).toBe(false);
  });

  it('does not return a chat for a sibling of the root', async () => {
    const user = tempDir('cursor-sibling-');
    writeCursorHome(user, {
      headers: [{ composerId: 'proj-chat', workspaceId: 'w-proj' }],
      workspaces: [{ id: 'w-proj', json: { folder: PROJ_URI } }],
    });
    const found = await new CursorSource(user).discover(['C:\\proj2']);
    expect(found).toEqual({ files: [], unreadable: [] });
  });

  it('maps composerData workspaceIdentifier.id through workspace.json', async () => {
    const user = tempDir('cursor-by-id-');
    const home = writeCursorHome(user, {
      headersTable: false,
      data: [
        { composerId: 'by-id', workspaceId: 'w-proj', headers: 3 },
        { composerId: 'by-id-other', workspaceId: 'w-other', headers: 1 },
      ],
      workspaces: [
        { id: 'w-proj', json: { folder: PROJ_URI } },
        { id: 'w-other', json: { folder: 'file:///c%3A/other' } },
      ],
    });
    const src = new CursorSource(user);
    expect(await src.readProblem()).toBeUndefined();
    const found = await src.discover([PROJ]);
    expect(ids(found.files)).toEqual(['by-id']);
    expect(file(found.files, 'by-id')).toMatchObject({
      path: join(home.dbPath, 'by-id'),
      inProjectDir: true,
      size: 3,
    });
  });

  it('maps composerData workspaceIdentifier.uri.fsPath with a lower-case drive letter', async () => {
    const user = tempDir('cursor-fs-');
    const home = writeCursorHome(user, {
      headersTable: false,
      data: [
        { composerId: 'by-path', fsPath: 'c:\\proj', headers: 4 },
        { composerId: 'by-path-other', fsPath: 'c:\\other', headers: 1 },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['by-path']);
    expect(file(found.files, 'by-path')).toMatchObject({
      path: join(home.dbPath, 'by-path'),
      inProjectDir: true,
      size: 4,
    });
  });

  it('returns a chat found by more than one mapping once', async () => {
    const user = tempDir('cursor-once-');
    const home = writeCursorHome(user, {
      headers: [{ composerId: 'same', workspaceId: 'w', lastUpdatedAt: 9 }],
      data: [{ composerId: 'same', workspaceId: 'w', fsPath: 'c:\\proj', headers: 6, lastUpdatedAt: 8 }],
      workspaces: [
        {
          id: 'w',
          json: { folder: PROJ_URI },
          allComposers: [{ composerId: 'same', lastUpdatedAt: 1, fullConversationHeadersOnly: [{}] }],
        },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(found.files).toHaveLength(1);
    expect(file(found.files, 'same')).toMatchObject({ path: join(home.dbPath, 'same'), size: 6 });
  });

  it('includes a legacy allComposers id the global index does not have, and does not repeat one it does', async () => {
    const user = tempDir('cursor-legacy-');
    writeCursorHome(user, {
      headers: [{ composerId: 'global-1', workspaceId: 'w', lastUpdatedAt: 7 }],
      workspaces: [
        {
          id: 'w',
          json: { folder: PROJ_URI },
          allComposers: [
            { composerId: 'global-1', lastUpdatedAt: 1 },
            { composerId: 'legacy-1', lastUpdatedAt: 15, fullConversationHeadersOnly: [{}, {}, {}, {}] },
          ],
        },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['global-1', 'legacy-1']);
    expect(file(found.files, 'legacy-1')).toMatchObject({ inProjectDir: true, size: 4, mtimeMs: 15 });
  });

  it('drops a chat with no folder', async () => {
    const user = tempDir('cursor-nofolder-');
    writeCursorHome(user, {
      headers: [
        { composerId: 'kept', workspaceId: 'w-proj' },
        { composerId: 'empty-window', workspaceId: 'empty' },
        { composerId: 'numeric', workspaceId: 1775744516184 },
        { composerId: 'unknown', workspaceId: 'missing' },
        { composerId: 'climbs', workspaceId: '..' },
      ],
      data: [{ composerId: 'no-info', createdAt: 1 }],
      workspaces: [
        { id: 'w-proj', json: { folder: PROJ_URI } },
        { id: 'empty', json: {} },
        { id: '1775744516184', json: { folder: PROJ_URI } },
      ],
    });
    writeFileSync(join(user, 'workspace.json'), JSON.stringify({ folder: PROJ_URI }));
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['kept']);
    expect(found.unreadable).toEqual([]);
  });

  it('skips a multi-root workspace and a vscode-remote folder without calling them unreadable', async () => {
    const user = tempDir('cursor-skip-');
    writeCursorHome(user, {
      headers: [
        { composerId: 'kept', workspaceId: 'w-proj' },
        { composerId: 'multi', workspaceId: 'w-multi' },
        { composerId: 'remote', workspaceId: 'w-remote' },
      ],
      workspaces: [
        { id: 'w-proj', json: { folder: PROJ_URI } },
        { id: 'w-multi', json: { workspace: 'file:///c%3A/proj/app.code-workspace' } },
        { id: 'w-remote', json: { folder: 'vscode-remote://ssh-remote%2Bhost/home/proj' } },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['kept']);
    expect(found.unreadable).toEqual([]);
  });

  it('uses table lastUpdatedAt, then composerData lastUpdatedAt, then createdAt', async () => {
    const user = tempDir('cursor-mtime-');
    writeCursorHome(user, {
      headers: [
        { composerId: 'table-last', workspaceId: 'w', lastUpdatedAt: 500, createdAt: 1 },
        { composerId: 'data-last', workspaceId: 'w', createdAt: 10 },
        { composerId: 'table-created', workspaceId: 'w', createdAt: 30 },
      ],
      data: [
        { composerId: 'table-last', lastUpdatedAt: 100, createdAt: 1 },
        { composerId: 'data-last', lastUpdatedAt: 20, createdAt: 2 },
        { composerId: 'table-created', createdAt: 5 },
        { composerId: 'data-created', fsPath: 'c:\\proj', createdAt: 40 },
      ],
      workspaces: [{ id: 'w', json: { folder: PROJ_URI } }],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(file(found.files, 'table-last').mtimeMs).toBe(500);
    expect(file(found.files, 'data-last').mtimeMs).toBe(20);
    expect(file(found.files, 'table-created').mtimeMs).toBe(30);
    expect(file(found.files, 'data-created').mtimeMs).toBe(40);
  });

  it('reads only the composerHeaders table and the composerData key range', async () => {
    const user = tempDir('cursor-scan-');
    writeCursorHome(user, {
      headers: [{ composerId: 'proj-chat', workspaceId: 'w', value: 'x'.repeat(50_000) }],
      data: [{ composerId: 'proj-chat', workspaceId: 'w', headers: 1 }],
      extraKv: [
        { key: 'agentKv:pad', value: 'x'.repeat(100_000) },
        { key: 'bubbleId:proj-chat:b', value: 'message text' },
        { key: 'checkpointId:proj-chat:c', value: 'diff' },
      ],
      workspaces: [{ id: 'w', json: { folder: PROJ_URI } }],
    });
    const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare');
    const exec = vi.spyOn(DatabaseSync.prototype, 'exec');
    try {
      const found = await new CursorSource(user).discover([PROJ]);
      expect(ids(found.files)).toEqual(['proj-chat']);
      const queries = [...prepare.mock.calls, ...exec.mock.calls].map((call) => String(call[0]));
      const text = queries.join('\n');
      expect(text).not.toMatch(/agentKv|bubbleId|checkpointId/);
      expect(text).not.toMatch(/select\s+\*/i);
      const kv = queries.filter((q) => q.includes('cursorDiskKV'));
      expect(kv.length).toBeGreaterThan(0);
      for (const q of kv) {
        expect(q).toContain('composerData:');
        expect(q).toContain('composerData;');
      }
      const headers = queries.filter((q) => q.includes('composerHeaders'));
      expect(headers.length).toBeGreaterThan(0);
      for (const q of headers) expect(q).not.toMatch(/\bvalue\b/i);
    } finally {
      prepare.mockRestore();
      exec.mockRestore();
    }
  });

  it('lists a workspace folder it cannot read and still returns the others', async () => {
    const user = tempDir('cursor-unreadable-');
    writeCursorHome(user, {
      headers: [
        { composerId: 'good', workspaceId: 'good' },
        { composerId: 'hidden', workspaceId: 'bad' },
      ],
      workspaces: [{ id: 'good', json: { folder: PROJ_URI } }],
    });
    mkdirSync(join(user, 'workspaceStorage', 'bad', 'workspace.json'), { recursive: true });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['good']);
    expect(found.unreadable).toEqual([join(user, 'workspaceStorage', 'bad')]);
  });

  it('skips a composerData value that is not JSON and still returns the rest', async () => {
    const user = tempDir('cursor-badjson-');
    writeCursorHome(user, {
      headersTable: false,
      data: [
        { composerId: 'broken', raw: 'not-json' },
        { composerId: 'kept', fsPath: 'c:\\proj', headers: 1 },
      ],
    });
    const found = await new CursorSource(user).discover([PROJ]);
    expect(ids(found.files)).toEqual(['kept']);
  });

  it('does not change the database bytes or mtime', async () => {
    const user = tempDir('cursor-ro-');
    const home = writeCursorHome(user, {
      headers: [{ composerId: 'proj-chat', workspaceId: 'w', lastUpdatedAt: 3 }],
      data: [{ composerId: 'proj-chat', workspaceId: 'w', headers: 1 }],
      workspaces: [
        { id: 'w', json: { folder: PROJ_URI }, allComposers: [{ composerId: 'legacy-1', lastUpdatedAt: 4 }] },
      ],
    });
    const before = readFileSync(home.dbPath);
    const mtime = statSync(home.dbPath).mtimeMs;
    const src = new CursorSource(user);
    await src.readProblem();
    await src.discover([PROJ]);
    expect(readFileSync(home.dbPath).equals(before)).toBe(true);
    expect(statSync(home.dbPath).mtimeMs).toBe(mtime);
    expect(existsSync(`${home.dbPath}-wal`)).toBe(false);
    expect(existsSync(`${home.dbPath}-shm`)).toBe(false);
  });
});

describe('CursorSource.readProblem', () => {
  it('is undefined when the Cursor folder is missing, and discover is empty', async () => {
    const src = new CursorSource(join(tempDir('cursor-miss-'), 'absent'));
    expect(await src.readProblem()).toBeUndefined();
    expect(await src.discover([PROJ])).toEqual({ files: [], unreadable: [] });
  });

  it('is undefined when the database file is missing, and does not create it', async () => {
    const user = tempDir('cursor-nodb-');
    const src = new CursorSource(user);
    expect(await src.readProblem()).toBeUndefined();
    expect(existsSync(join(user, 'globalStorage', 'state.vscdb'))).toBe(false);
    expect(await src.discover([PROJ])).toEqual({ files: [], unreadable: [] });
  });

  it('names a corrupt database without a path beyond the folder, and does not throw', async () => {
    const user = tempDir('cursor-corrupt-');
    const dbPath = join(user, 'globalStorage', 'state.vscdb');
    mkdirSync(join(user, 'globalStorage'), { recursive: true });
    writeFileSync(dbPath, 'not a database');
    const src = new CursorSource(user);
    const problem = await src.readProblem();
    expect(problem).toEqual(expect.any(String));
    expect(problem).not.toBe('');
    expect(problem).not.toContain(dbPath);
    expect(problem).not.toContain('state.vscdb');
    await expect(src.discover([PROJ])).resolves.toEqual({ files: [], unreadable: [] });
  });

  it('names a locked database without a path beyond the folder, and does not throw', async () => {
    const user = tempDir('cursor-lock-');
    const dbPath = join(user, 'globalStorage', 'state.vscdb');
    mkdirSync(join(user, 'globalStorage'), { recursive: true });
    const holder = new DatabaseSync(dbPath);
    holder.exec('PRAGMA journal_mode=DELETE');
    holder.exec('CREATE TABLE composerHeaders (composerId TEXT, workspaceId, createdAt, lastUpdatedAt)');
    holder.exec('BEGIN EXCLUSIVE');
    try {
      const src = new CursorSource(user);
      const problem = await src.readProblem();
      expect(problem).toEqual(expect.any(String));
      expect(problem).not.toBe('');
      expect(problem).not.toContain(dbPath);
      expect(problem).not.toContain('state.vscdb');
      await expect(src.discover([PROJ])).resolves.toEqual({ files: [], unreadable: [] });
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
  });

  it('names a database with neither composerHeaders nor composerData rows', async () => {
    const user = tempDir('cursor-empty-schema-');
    writeCursorHome(user, { headersTable: false, kvTable: false });
    const problem = await new CursorSource(user).readProblem();
    expect(problem).toEqual(expect.any(String));
    expect(problem).not.toBe('');
    expect(problem).not.toContain('state.vscdb');
    await expect(new CursorSource(user).discover([PROJ])).resolves.toEqual({ files: [], unreadable: [] });
  });

  it('is undefined when composerHeaders exists and is empty', async () => {
    const user = tempDir('cursor-empty-headers-');
    writeCursorHome(user, { headers: [], kvTable: false });
    const src = new CursorSource(user);
    expect(await src.readProblem()).toBeUndefined();
    expect(await src.discover([PROJ])).toEqual({ files: [], unreadable: [] });
  });

  it('names a database that has only agentKv rows and no composer index', async () => {
    const user = tempDir('cursor-agentkv-');
    const home = writeCursorHome(user, {
      headersTable: false,
      extraKv: [{ key: 'agentKv:pad', value: 'x'.repeat(1000) }],
    });
    const problem = await new CursorSource(user).readProblem();
    expect(problem).toEqual(expect.any(String));
    expect(problem).not.toContain(home.dbPath);
  });
});

describe('CursorSource surface', () => {
  it('owns a discovered chat and nothing outside the Cursor user folder', async () => {
    const user = tempDir('cursor-owns-');
    const home = writeCursorHome(user, {
      headers: [{ composerId: 'proj-chat', workspaceId: 'w' }],
      workspaces: [{ id: 'w', json: { folder: PROJ_URI } }],
    });
    const src = new CursorSource(user);
    const found = await src.discover([PROJ]);
    expect(src.owns(file(found.files, 'proj-chat').path)).toBe(true);
    expect(src.owns(home.dbPath)).toBe(true);
    expect(src.owns(join(tempDir('cursor-other-'), 'state.vscdb', 'proj-chat'))).toBe(false);
  });

  it('has no memory folders', async () => {
    const src = new CursorSource(tempDir('cursor-mem-'));
    expect(await src.memoryDirs([PROJ])).toEqual([]);
  });

  it('does not parse yet', async () => {
    const src = new CursorSource(tempDir('cursor-parse-'));
    const session: SessionFile = { path: 'x', sessionId: 'x', inProjectDir: false, size: 0, mtimeMs: 0 };
    await expect(src.parse(session, [PROJ])).rejects.toThrow(/not yet/);
    expect(() =>
      src.restrictStored({ kind: 'message', source: 'x', locator: 'x', ts: 0, text: 'hi' }, PROJ, [PROJ], {}),
    ).toThrow(/not yet/);
  });
});
