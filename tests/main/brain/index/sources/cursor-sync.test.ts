import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { isInside } from '../../../../../src/main/brain/index/paths';
import { Store } from '../../../../../src/main/brain/index/store';
import { CursorSource } from '../../../../../src/main/brain/index/sources/cursor';
import type { HistorySource, ParsedSession, SessionFile } from '../../../../../src/main/brain/index/sources/types';
import { syncProject } from '../../../../../src/main/brain/sync-project';
import { cursorProject, writeCursorHome } from '../../../../helpers/cursor-db';
import { fakeGit } from '../../../../helpers/fake-git';

const T1 = '2026-03-01T12:00:00.000Z';
const T2 = '2026-03-01T12:00:05.000Z';

/**
 * Real Cursor discovery and parse. On a host whose temp folder is not a drive path, discover is aimed at the
 * drive-letter folder the fixture records, and a folder inside that root is reported as the temp project so sync
 * can classify it. An empty cwd list is left empty.
 */
class CursorForSync implements HistorySource {
  readonly id = 'cursor';
  readonly real: CursorSource;
  parses = 0;
  beforeParse?: () => void;
  constructor(
    userDir: string,
    private readonly project: string,
    private readonly cursorFolder: string,
    private readonly samePath: boolean,
  ) {
    this.real = new CursorSource(userDir);
  }
  discover = (roots: string[]) => this.real.discover(this.samePath ? roots : [this.cursorFolder]);
  parse = async (file: SessionFile, roots: string[], opts?: { sharedNames?: string[] }): Promise<ParsedSession> => {
    this.parses += 1;
    this.beforeParse?.();
    const parsed = await this.real.parse(file, this.samePath ? roots : [this.cursorFolder], opts);
    if (this.samePath || parsed.cwds.length === 0) return parsed;
    return {
      ...parsed,
      cwds: parsed.cwds.map((cwd) => (isInside(cwd, this.cursorFolder) ? this.project : cwd)),
    };
  };
  memoryDirs = async () => [];
  readProblem = () => this.real.readProblem();
  owns = (path: string) => this.real.owns(path);
  restrictStored = (
    ...args: Parameters<HistorySource['restrictStored']>
  ): ReturnType<HistorySource['restrictStored']> => this.real.restrictStored(...args);
}

function home(userDir: string, folderUri: string, opts: { last?: number; text?: string; name?: string } = {}) {
  const id = 'chat-1';
  return writeCursorHome(userDir, {
    headers: [{ composerId: id, workspaceId: 'w', lastUpdatedAt: opts.last ?? 100 }],
    data: [
      {
        composerId: id,
        raw: JSON.stringify({
          name: opts.name ?? 'Queue design',
          createdAt: 50,
          workspaceIdentifier: { id: 'w' },
          fullConversationHeadersOnly: [
            { bubbleId: 'u1', type: 1 },
            { bubbleId: 'a1', type: 2 },
          ],
        }),
      },
    ],
    extraKv: [
      {
        key: `bubbleId:${id}:u1`,
        value: JSON.stringify({
          _v: 3,
          type: 1,
          text: opts.text ?? 'Why do we use SKIP LOCKED for the queue?',
          createdAt: T1,
        }),
      },
      {
        key: `bubbleId:${id}:a1`,
        value: JSON.stringify({ _v: 3, type: 2, text: 'Because workers share Postgres.', createdAt: T2 }),
      },
    ],
    workspaces: [{ id: 'w', json: { folder: folderUri } }],
  });
}

function open(userDir: string, project: CursorProject) {
  return new CursorForSync(userDir, project.project, project.cursorFolder, project.samePath);
}

type CursorProject = ReturnType<typeof cursorProject>;

const sync = (project: CursorProject, src: HistorySource, extra: Record<string, unknown> = {}) =>
  syncProject({ git: fakeGit(), projectDir: project.project, dbPath: project.indexPath, sources: [src], ...extra });

function peek<T>(indexPath: string, read: (store: Store) => T): T {
  const store = new Store(indexPath);
  try {
    return read(store);
  } finally {
    store.close();
  }
}

describe('Cursor chats through syncProject', () => {
  it('stores the message and title documents under the database path, dated from the bubbles', async () => {
    const project = cursorProject('cursor-sync-docs-');
    const built = home(project.userDir, project.folderUri);
    const src = open(project.userDir, project);
    const coverage = await sync(project, src);
    expect(coverage.sessions.included).toBe(1);
    expect(coverage.sessions.oldest).toBe(new Date(T1).toISOString());
    expect(coverage.sessions.newest).toBe(new Date(T2).toISOString());
    const path = join(built.dbPath, 'chat-1');
    peek(project.indexPath, (store) => {
      const texts = store.docs.docsOf(path).map((doc) => doc.text);
      expect(texts).toContain('User: Why do we use SKIP LOCKED for the queue?');
      expect(store.docs.sessionTitle(path)).toBe('Queue design');
      expect(store.docs.docsOf(path).find((doc) => doc.kind === 'message')?.ts).toBe(Date.parse(T1));
    });
  });

  it('stores the exchanges in order with composerId#bubbleId locators', async () => {
    const project = cursorProject('cursor-sync-ex-');
    const built = home(project.userDir, project.folderUri);
    await sync(project, open(project.userDir, project));
    const path = join(built.dbPath, 'chat-1');
    peek(project.indexPath, (store) => {
      const rows = store.history.exchangesOfSource(path);
      expect(rows).toHaveLength(1);
      expect(rows[0].userLocator).toBe('chat-1#u1');
      expect(rows[0].replyLocator).toBe('chat-1#a1');
      expect(rows[0].userText).toContain('SKIP LOCKED');
    });
  });

  it('redacts a secret in a stored exchange as well as in stored documents', async () => {
    const secret = ['sk-', 'b'.repeat(24)].join('');
    const project = cursorProject('cursor-sync-secret-');
    const built = home(project.userDir, project.folderUri, { text: `use ${secret} for the call` });
    await sync(project, open(project.userDir, project));
    peek(project.indexPath, (store) => {
      const path = join(built.dbPath, 'chat-1');
      const docs = store.docs
        .docsOf(path)
        .map((doc) => doc.text)
        .join('\n');
      const row = store.history.exchangesOfSource(path)[0];
      expect(docs).not.toContain(secret);
      expect(docs).toContain('[REDACTED:api-key]');
      expect(row.userText).not.toContain(secret);
      expect(row.userText).toContain('[REDACTED:api-key]');
    });
  });

  it('keeps stored documents when the database disappears while a chat is parsed', async () => {
    const project = cursorProject('cursor-sync-vanish-');
    const built = home(project.userDir, project.folderUri, { last: 100 });
    const src = open(project.userDir, project);
    await sync(project, src);
    const db = new DatabaseSync(built.dbPath);
    db.prepare('UPDATE composerHeaders SET lastUpdatedAt = 999').run();
    db.close();
    src.beforeParse = () => rmSync(built.dbPath);
    let thrown: unknown;
    try {
      await sync(project, src);
    } catch (err) {
      thrown = err;
    }
    const left = peek(project.indexPath, (store) => store.docs.docsOf(join(built.dbPath, 'chat-1')).length);
    expect({ threw: Boolean(thrown), docsLeft: left > 0 }).toEqual({ threw: true, docsLeft: true });
  });
});
