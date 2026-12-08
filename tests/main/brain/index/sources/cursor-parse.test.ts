import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncProject } from '../../../../../src/main/brain/sync-project';
import { Store } from '../../../../../src/main/brain/index/store';
import { ClaudeCodeSource } from '../../../../../src/main/brain/index/sources/claude-code';
import { CursorSource } from '../../../../../src/main/brain/index/sources/cursor';
import type { ParsedSession, SessionFile } from '../../../../../src/main/brain/index/sources/types';
import { writeCursorHome, type CursorData } from '../../../../helpers/cursor-db';
import { fakeGit } from '../../../../helpers/fake-git';
import { tempDir } from '../../../../helpers/temp';

const FOLDER = 'c:\\proj';
const FOLDER_URI = 'file:///c%3A/proj';
const ID = 'chat-1';

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  /** Stored as the Claude content and the bubble `text`. A non-string is a wrong-typed field. */
  text: unknown;
  /** Bubble `createdAt` and the Claude record timestamp. Omit both when unset. */
  at?: string | number;
}

function strip(parsed: ParsedSession): unknown {
  const { docs, ...rest } = parsed;
  return { ...rest, docs: docs.map(({ source: _source, ...doc }) => doc) };
}

function claudeLine(turn: Turn): string {
  return JSON.stringify({
    type: turn.role,
    cwd: FOLDER,
    ...(turn.at !== undefined ? { timestamp: turn.at } : {}),
    uuid: turn.id,
    message: turn.role === 'user' ? { content: turn.text } : { content: [{ type: 'text', text: turn.text }] },
  });
}

/** The same conversation as a Claude Code jsonl and as Cursor 3.33 rows. */
function conversation(
  turns: Turn[],
  opts: { title?: string; mtimeMs?: number; composerCreatedAt?: number; id?: string } = {},
): { claude: SessionFile; cursor: SessionFile; userDir: string } {
  const id = opts.id ?? ID;
  const mtimeMs = opts.mtimeMs ?? 40;
  const dir = tempDir('cc-par-');
  const claudePath = join(dir, `${id}.jsonl`);
  const lines = turns.map(claudeLine);
  if (opts.title) lines.push(JSON.stringify({ type: 'custom-title', customTitle: opts.title }));
  writeFileSync(claudePath, lines.join('\n'));
  const body: Record<string, unknown> = {
    workspaceIdentifier: { id: 'w' },
    fullConversationHeadersOnly: turns.map((turn) => ({ bubbleId: turn.id, type: turn.role === 'user' ? 1 : 2 })),
  };
  if (opts.title) body.name = opts.title;
  if (opts.composerCreatedAt !== undefined) body.createdAt = opts.composerCreatedAt;
  const userDir = tempDir('cur-par-');
  const home = writeCursorHome(userDir, {
    headers: [{ composerId: id, workspaceId: 'w', lastUpdatedAt: mtimeMs }],
    data: [{ composerId: id, raw: JSON.stringify(body) }],
    extraKv: turns.map((turn) => ({
      key: `bubbleId:${id}:${turn.id}`,
      value: JSON.stringify({
        _v: 3,
        type: turn.role === 'user' ? 1 : 2,
        ...(turn.text !== undefined ? { text: turn.text } : {}),
        ...(turn.at !== undefined ? { createdAt: turn.at } : {}),
      }),
    })),
    workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
  });
  const file = (path: string): SessionFile => ({ path, sessionId: id, size: 0, mtimeMs, inProjectDir: true });
  return { claude: file(claudePath), cursor: file(join(home.dbPath, id)), userDir };
}

async function parseBoth(
  built: ReturnType<typeof conversation>,
): Promise<{ claude: ParsedSession; cursor: ParsedSession }> {
  const claude = await new ClaudeCodeSource(tempDir('cc-miss-')).parse(built.claude, [FOLDER]);
  const cursor = await new CursorSource(built.userDir).parse(built.cursor, [FOLDER]);
  return { claude, cursor };
}

async function expectSame(built: ReturnType<typeof conversation>): Promise<ParsedSession> {
  const { claude, cursor } = await parseBoth(built);
  expect(strip(cursor)).toEqual(strip(claude));
  expect(cursor.docs.map((doc) => doc.source)).toEqual(cursor.docs.map(() => built.cursor.path));
  if (cursor.docs.length > 0) expect(built.cursor.path).not.toBe(built.claude.path);
  return cursor;
}

const T1 = '2026-03-01T12:00:00.000Z';
const T2 = '2026-03-01T12:00:01.000Z';
const T3 = '2026-03-01T12:00:02.000Z';
const T4 = '2026-03-01T12:00:03.000Z';

describe('CursorSource.parse', () => {
  it('matches the Claude parse of the same conversation except each document source', async () => {
    const built = conversation(
      [
        { id: 'u1', role: 'user', text: 'Where is the parser?', at: T1 },
        { id: 'a1', role: 'assistant', text: 'It lives in sources.', at: T2 },
        { id: 'u2', role: 'user', text: 'And the tests?', at: T3 },
        { id: 'a2', role: 'assistant', text: 'Beside them.', at: T4 },
      ],
      { title: 'Parser notes', mtimeMs: 50, composerCreatedAt: 999 },
    );
    const cursor = await expectSame(built);
    expect(cursor.exchanges).toHaveLength(2);
    expect(cursor.exchanges[0]).toMatchObject({ userText: 'Where is the parser?', replyText: 'It lives in sources.' });
    expect(cursor.exchanges[1]).toMatchObject({ userText: 'And the tests?', replyText: 'Beside them.' });
    expect(cursor.docs.map((doc) => doc.ts)).toEqual([
      Date.parse(T1),
      Date.parse(T2),
      Date.parse(T3),
      Date.parse(T4),
      Date.parse(T4),
    ]);
    expect(cursor.firstTs).toBe(Date.parse(T1));
    expect(cursor.lastTs).toBe(Date.parse(T4));
    expect(cursor.title).toBe('Parser notes');
  });

  it('follows Claude for an empty reply, an injected prompt, an interruption and a one-shot session', async () => {
    await expectSame(
      conversation([
        { id: 'u1', role: 'user', text: 'First question', at: T1 },
        { id: 'a1', role: 'assistant', text: '', at: T2 },
        { id: 'u2', role: 'user', text: 'Second question', at: T3 },
        { id: 'a2', role: 'assistant', text: 'A real reply', at: T4 },
      ]),
    );
    await expectSame(
      conversation(
        [
          { id: 'u1', role: 'user', text: '<system-reminder>hidden</system-reminder>', at: T1 },
          { id: 'a1', role: 'assistant', text: 'nothing to answer', at: T2 },
          { id: 'u2', role: 'user', text: 'hello <system-reminder>noise</system-reminder>', at: T3 },
          { id: 'a2', role: 'assistant', text: 'hello back', at: T4 },
        ],
        { id: 'chat-injected' },
      ),
    );
    await expectSame(
      conversation(
        [
          { id: 'u1', role: 'user', text: 'hold on', at: T1 },
          { id: 'u2', role: 'user', text: '[Request interrupted by user]', at: T2 },
          { id: 'a1', role: 'assistant', text: 'stopped', at: T3 },
        ],
        { id: 'chat-cut' },
      ),
    );
    const once = await expectSame(
      conversation([{ id: 'u1', role: 'user', text: 'ship it', at: T1 }], { id: 'chat-once', title: 'One shot' }),
    );
    expect(once.exchanges).toEqual([]);
    expect(once.exchangeDrops?.automated).toBe(1);
  });

  it('follows Claude when a timestamp is missing or unparseable, or a field has the wrong type', async () => {
    await expectSame(
      conversation(
        [
          { id: 'u1', role: 'user', text: 'timed', at: T1 },
          { id: 'a1', role: 'assistant', text: 'untimed' },
        ],
        { id: 'chat-gap', mtimeMs: 80 },
      ),
    );
    await expectSame(
      conversation([{ id: 'u1', role: 'user', text: 'bad clock', at: 'not-a-time' }], {
        id: 'chat-bad-clock',
        mtimeMs: 80,
      }),
    );
    await expectSame(conversation([{ id: 'u1', role: 'user', text: 12, at: T1 }], { id: 'chat-wrong', mtimeMs: 80 }));
    const untitled = await expectSame(
      conversation(
        [
          { id: 'u1', role: 'user', text: 'no name', at: T1 },
          { id: 'a1', role: 'assistant', text: 'still here', at: T2 },
        ],
        { id: 'chat-noname' },
      ),
    );
    expect(untitled.title).toBeUndefined();
    expect(untitled.docs.some((doc) => doc.kind === 'title')).toBe(false);
  });

  it('accepts a finite createdAt as epoch milliseconds and uses composer createdAt when no bubble time parses', async () => {
    const userDir = tempDir('cur-epoch-');
    const epoch = 1_700_000_000_000;
    const home = writeCursorHome(userDir, {
      headers: [
        { composerId: 'epoch', workspaceId: 'w', lastUpdatedAt: 80 },
        { composerId: 'none', workspaceId: 'w', lastUpdatedAt: 80 },
      ],
      data: [
        composer('epoch', {
          fullConversationHeadersOnly: [
            { bubbleId: 'u1', type: 1 },
            { bubbleId: 'a1', type: 2 },
          ],
        }),
        composer('none', {
          name: 'Undated',
          createdAt: epoch,
          fullConversationHeadersOnly: [{ bubbleId: 'u1', type: 1 }],
        }),
      ],
      extraKv: [
        bubble('epoch', 'u1', { text: 'from a number', createdAt: epoch }),
        bubble('epoch', 'a1', { text: 'then words', createdAt: T2 }),
        bubble('none', 'u1', { text: 'no clock', createdAt: true }),
      ],
      workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const src = new CursorSource(userDir);
    const numbered = await src.parse(session(home.dbPath, 'epoch', 80), [FOLDER]);
    expect(numbered.malformedLines).toBe(0);
    expect(numbered.docs.map((doc) => doc.ts)).toEqual([epoch, Date.parse(T2)]);
    expect(numbered.firstTs).toBe(epoch);
    expect(numbered.lastTs).toBe(Date.parse(T2));
    const undated = await src.parse(session(home.dbPath, 'none', 80), [FOLDER]);
    expect(undated.malformedLines).toBe(1);
    expect(undated.docs.filter((doc) => doc.kind === 'message').map((doc) => doc.ts)).toEqual([80]);
    expect(undated.firstTs).toBe(epoch);
    expect(undated.lastTs).toBe(epoch);
    expect(undated.docs.find((doc) => doc.kind === 'title')).toMatchObject({
      text: 'Session: Undated',
      ts: epoch,
    });
  });

  it('skips an invalid bubble and a missing bubble row, and does not throw', async () => {
    const userDir = tempDir('cur-bad-');
    const home = writeCursorHome(userDir, {
      headers: [{ composerId: ID, workspaceId: 'w' }],
      data: [
        composer(ID, {
          fullConversationHeadersOnly: [
            { bubbleId: 'u1', type: 1 },
            { bubbleId: 'bad', type: 2 },
            { bubbleId: 'gone', type: 1 },
            { bubbleId: 'a1', type: 2 },
          ],
        }),
      ],
      extraKv: [
        bubble(ID, 'u1', { text: 'keep', createdAt: T1 }),
        { key: `bubbleId:${ID}:bad`, value: '{' },
        bubble(ID, 'a1', { text: 'kept too', createdAt: T2 }),
      ],
      workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const parsed = await new CursorSource(userDir).parse(session(home.dbPath, ID, 10), [FOLDER]);
    expect(parsed.malformedLines).toBe(2);
    expect(parsed.docs.map((doc) => doc.text)).toEqual(['User: keep', 'Assistant: kept too']);
  });

  it('returns no documents for a chat with no bubble rows', async () => {
    const userDir = tempDir('cur-empty-');
    const home = writeCursorHome(userDir, {
      headers: [{ composerId: ID, workspaceId: 'w' }],
      data: [composer(ID, { createdAt: 5, fullConversationHeadersOnly: [] })],
      workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const parsed = await new CursorSource(userDir).parse(session(home.dbPath, ID), [FOLDER]);
    expect(parsed.docs).toEqual([]);
    expect(parsed.exchanges).toEqual([]);
    expect(parsed.cwds).toEqual([FOLDER]);
    expect(parsed.malformedLines).toBe(0);
  });

  it('reads only that chat composerData and bubble rows', async () => {
    const userDir = tempDir('cur-scope-');
    const home = writeCursorHome(userDir, {
      headers: [
        { composerId: 'chat-a', workspaceId: 'w' },
        { composerId: 'chat-b', workspaceId: 'w' },
      ],
      data: [
        composer('chat-a', {
          conversationMap: { '0': { text: 'from-map' } },
          fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }],
        }),
        composer('chat-b', {
          fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }],
        }),
      ],
      extraKv: [
        bubble('chat-a', 'b1', { text: 'our-text', createdAt: T1 }),
        bubble('chat-a', 'extra', { text: 'not-in-headers', createdAt: T1 }),
        bubble('chat-b', 'b1', { text: 'other-chat', createdAt: T1 }),
        { key: 'agentKv:chat-a:row', value: JSON.stringify({ text: 'agent-row' }) },
        { key: 'bubbleId:chat-b:bad', value: '{' },
      ],
      workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const parsed = await new CursorSource(userDir).parse(session(home.dbPath, 'chat-a'), [FOLDER]);
    const text = parsed.docs.map((doc) => doc.text).join('\n');
    expect(text).toContain('our-text');
    expect(text).not.toContain('other-chat');
    expect(text).not.toContain('from-map');
    expect(text).not.toContain('not-in-headers');
    expect(text).not.toContain('agent-row');
    expect(parsed.malformedLines).toBe(0);
  });

  it('does not coerce a header type that is not a number', async () => {
    const userDir = tempDir('cur-type-');
    const home = writeCursorHome(userDir, {
      headers: [{ composerId: ID, workspaceId: 'w' }],
      data: [composer(ID, { fullConversationHeadersOnly: [{ bubbleId: 'u1', type: '1' }] })],
      extraKv: [bubble(ID, 'u1', { text: 'hello', createdAt: T1 })],
      workspaces: [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const parsed = await new CursorSource(userDir).parse(session(home.dbPath, ID), [FOLDER]);
    expect(parsed.docs.filter((doc) => doc.kind === 'message')).toEqual([]);
    expect(parsed.malformedLines).toBe(1);
    expect(JSON.stringify(parsed.docs)).not.toContain('hello');
  });

  it('redacts a synthetic key in a stored Cursor message', async () => {
    const secret = ['sk-', 'a'.repeat(20)].join('');
    const project = tempDir('cursor-redact-');
    const drive = /^[A-Za-z]:\\/.test(project);
    const folder = drive ? project : FOLDER;
    const userDir = tempDir('cursor-redact-user-');
    const home = writeCursorHome(userDir, {
      headers: [{ composerId: ID, lastUpdatedAt: 3 }],
      data: [
        composer(ID, {
          createdAt: 3,
          workspaceIdentifier: drive ? { uri: { fsPath: project } } : { id: 'w' },
          fullConversationHeadersOnly: [
            { bubbleId: 'u1', type: 1 },
            { bubbleId: 'a1', type: 2 },
          ],
        }),
      ],
      extraKv: [
        bubble(ID, 'u1', { text: `token ${secret}`, createdAt: T1 }),
        bubble(ID, 'a1', { text: 'ok', createdAt: T2 }),
      ],
      workspaces: drive ? [] : [{ id: 'w', json: { folder: FOLDER_URI } }],
    });
    const file = session(home.dbPath, ID, 3);
    const parsed = await new CursorSource(userDir).parse(file, [folder]);
    const parsedText = parsed.docs.map((doc) => doc.text).join('\n');
    expect(parsedText).not.toContain(secret);
    expect(parsedText).toContain('[REDACTED:api-key]');
    // syncIndex resolves the project with the host's path rules. Cursor folders are drive paths, so the
    // stored-document check runs when this host's temp folder is one (Windows, where the app runs).
    if (!drive) {
      expect(process.platform).not.toBe('win32');
      return;
    }
    const db = join(tempDir('cursor-redact-db-'), 'index.db');
    await syncProject({ git: fakeGit(), projectDir: project, dbPath: db, sources: [new CursorSource(userDir)] });
    const store = new Store(db);
    try {
      const stored = store.docs
        .docsOf(file.path)
        .map((doc) => doc.text)
        .join('\n');
      expect(stored).not.toContain(secret);
      expect(stored).toContain('[REDACTED:api-key]');
    } finally {
      store.close();
    }
  });

  it('applies the shared rule to a stored document', () => {
    const src = new CursorSource(tempDir('cursor-restrict-'));
    const message = { kind: 'message' as const, source: 's', locator: 'chat-1#u1', ts: 1, text: 'User: hello' };
    expect(src.restrictStored(message, FOLDER, [FOLDER], {})).toEqual(message);
    const action = {
      kind: 'action' as const,
      source: 's',
      locator: 'chat-1#a1',
      ts: 1,
      text: 'Read\nfile: D:\\other\\notes.txt\n→ secret body',
    };
    const kept = src.restrictStored(action, FOLDER, [FOLDER], {});
    expect(kept?.text).toContain('[outside this project: not indexed]');
    expect(kept?.text).not.toContain('secret body');
  });
});

function session(dbPath: string, id: string, mtimeMs = 0): SessionFile {
  return { path: join(dbPath, id), sessionId: id, size: 0, mtimeMs, inProjectDir: true };
}

function composer(id: string, body: Record<string, unknown>): CursorData {
  return { composerId: id, raw: JSON.stringify(body) };
}

function bubble(id: string, bubbleId: string, body: Record<string, unknown>): { key: string; value: string } {
  return { key: `bubbleId:${id}:${bubbleId}`, value: JSON.stringify({ _v: 3, ...body }) };
}
