import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { NewDoc } from '../../types';
import { isInside, pathKey } from '../paths';
import type { DiscoverResult, HistorySource, ParsedSession, SessionFile } from './types';

/** Lists workspace folders. A test can make this fail; discovery otherwise uses the real directory listing. */
type ListDirs = (
  path: string,
  options: { withFileTypes: true },
) => Promise<readonly { name: string; isDirectory(): boolean }[]>;

/**
 * Cursor keeps every project's chats in one global SQLite file and maps them to folders. Discovery reads the
 * `composerHeaders` table, the `composerData:` key range and each workspace's `workspace.json` (plus a legacy
 * `allComposers` list for ids the global index does not have). It never scans `agentKv:`, `bubbleId:` or `checkpointId:`.
 * Message text is a later change.
 */
export class CursorSource implements HistorySource {
  readonly id = 'cursor';
  readonly userDir: string;
  private readonly listDir: ListDirs;

  constructor(cursorUserDir?: string, io?: { readdir?: ListDirs }) {
    const base = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming');
    this.userDir = cursorUserDir ?? join(base, 'Cursor', 'User');
    this.listDir = io?.readdir ?? readdir;
  }

  /**
   * A missing folder or database means there is no history. A database that cannot be opened, is not Cursor's index,
   * or fails while its rows are read, is a problem. That last case is the same read `discover` does, so the two agree.
   */
  async readProblem(): Promise<string | undefined> {
    const loaded = await this.loadIndex();
    return loaded.problem;
  }

  async discover(roots: string[]): Promise<DiscoverResult> {
    const dbPath = this.dbPath();
    const loaded = await this.loadIndex();
    if (!loaded.chats) return loaded.problem ? { files: [], unreadable: [dbPath] } : { files: [], unreadable: [] };
    const unreadable: string[] = [];
    const cache: FolderCache = { found: new Map(), bad: new Set() };
    await this.addLegacy(loaded.chats, unreadable, cache);
    const files = await this.filesFor(loaded.chats, roots, unreadable, cache);
    // Session paths are `<state.vscdb>\<id>`. A workspace directory is not a parent of those paths, so sync's
    // isInside check only holds them when the database path itself is listed.
    if (unreadable.length > 0) markUnreadable(unreadable, dbPath);
    return { files, unreadable };
  }

  /** A stored session file belongs to this source when it sits under the Cursor user folder. */
  owns(path: string): boolean {
    return isInside(path, this.userDir);
  }

  /** Cursor has no memory folder. */
  async memoryDirs(_roots: string[]): Promise<string[]> {
    return [];
  }

  async parse(_file: SessionFile, _roots: string[]): Promise<ParsedSession> {
    throw new Error('not yet');
  }

  restrictStored(_doc: NewDoc, _cwd: string, _roots: string[], _scope: { sharedNames?: string[] }): NewDoc | undefined {
    throw new Error('not yet');
  }

  private dbPath(): string {
    return join(this.userDir, 'globalStorage', 'state.vscdb');
  }

  private workspaceDir(id: string): string {
    return join(this.userDir, 'workspaceStorage', id);
  }

  /**
   * Reads the global index. An immutable open is checked again afterwards: if a `-wal` file appeared, or the database
   * file's size or mtime changed, the read is repeated once with a normal read-only open. A failed repeat is a problem,
   * same as a database that cannot be opened.
   */
  private async loadIndex(): Promise<{ chats?: Map<string, Chat>; problem?: string }> {
    try {
      const info = await stat(this.userDir);
      if (!info.isDirectory()) return {};
    } catch (err) {
      if (isGone(err)) return {};
      return { problem: readFailure(this.userDir, err) };
    }
    const dbPath = this.dbPath();
    try {
      await stat(dbPath);
    } catch (err) {
      if (isGone(err)) return {};
      return { problem: readFailure(this.userDir, err) };
    }
    const before = await fileStamp(dbPath);
    let db: DatabaseSync;
    try {
      db = await openReadOnly(dbPath);
    } catch (err) {
      return { problem: readFailure(this.userDir, err) };
    }
    let first: ReturnType<typeof scanIndex>;
    try {
      first = scanIndex(db, this.userDir);
    } catch (err) {
      return { problem: readFailure(this.userDir, err) };
    } finally {
      db.close();
    }
    if (before.wal || !(await stampChanged(before, dbPath))) return first;
    let again: DatabaseSync | undefined;
    try {
      again = new DatabaseSync(dbPath, { readOnly: true });
      return scanIndex(again, this.userDir);
    } catch (err) {
      return { problem: readFailure(this.userDir, err) };
    } finally {
      again?.close();
    }
  }

  /** Workspace databases still list chats the global index missed. An id already found is left as it is. */
  private async addLegacy(chats: Map<string, Chat>, unreadable: string[], cache: FolderCache): Promise<void> {
    const storage = join(this.userDir, 'workspaceStorage');
    let entries;
    try {
      entries = await this.listDir(storage, { withFileTypes: true });
    } catch (err) {
      if (!isGone(err)) unreadable.push(storage);
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !safeSegment(entry.name)) continue;
      await this.addWorkspaceLegacy(entry.name, chats, unreadable, cache);
    }
  }

  private async addWorkspaceLegacy(
    id: string,
    chats: Map<string, Chat>,
    unreadable: string[],
    cache: FolderCache,
  ): Promise<void> {
    const dir = this.workspaceDir(id);
    const dbPath = join(dir, 'state.vscdb');
    try {
      await stat(dbPath);
    } catch (err) {
      if (!isGone(err)) markUnreadable(unreadable, dir);
      return;
    }
    let db: DatabaseSync | undefined;
    try {
      db = await openReadOnly(dbPath);
      if (!tableExists(db, 'ItemTable')) return;
      const row = db.prepare(LEGACY_SQL).get();
      const parsed = row ? jsonOf(row.value) : undefined;
      if (!isBag(parsed) || !Array.isArray(parsed.allComposers)) return;
      const folder = await this.folderFor(id, unreadable, cache);
      if (!folder) return;
      for (const item of parsed.allComposers) {
        if (!isBag(item) || !safeSegment(item.composerId) || chats.has(item.composerId)) continue;
        chats.set(item.composerId, {
          id: item.composerId,
          legacy: {
            folder,
            createdAt: item.createdAt,
            lastUpdatedAt: item.lastUpdatedAt,
            headers: headerCount(item.fullConversationHeadersOnly),
          },
        });
      }
    } catch {
      markUnreadable(unreadable, dir);
    } finally {
      db?.close();
    }
  }

  private async filesFor(
    chats: Map<string, Chat>,
    roots: string[],
    unreadable: string[],
    cache: FolderCache,
  ): Promise<SessionFile[]> {
    const dbPath = this.dbPath();
    const files: SessionFile[] = [];
    for (const chat of chats.values()) {
      const folder = await this.folderOf(chat, unreadable, cache);
      if (!folder || !roots.some((root) => isInside(folder, root))) continue;
      files.push({
        path: join(dbPath, chat.id),
        sessionId: chat.id,
        inProjectDir: roots.some((root) => pathKey(root) === pathKey(folder)),
        size: chat.data?.headers ?? chat.legacy?.headers ?? 0,
        mtimeMs: mtimeOf(chat),
      });
    }
    return files;
  }

  /** Table workspace, then composerData's workspace id, then its `fsPath`, then a legacy list. The first folder wins. */
  private async folderOf(chat: Chat, unreadable: string[], cache: FolderCache): Promise<string | undefined> {
    const fromTable = typeof chat.table?.workspaceId === 'string' ? chat.table.workspaceId : undefined;
    if (fromTable) {
      const folder = await this.folderFor(fromTable, unreadable, cache);
      if (folder) return folder;
    }
    if (chat.data?.workspaceId) {
      const folder = await this.folderFor(chat.data.workspaceId, unreadable, cache);
      if (folder) return folder;
    }
    return chat.data?.fsPath ?? chat.legacy?.folder;
  }

  /**
   * The folder a workspace id names, or undefined when it has none. A `workspace` (multi-root) or `vscode-remote://`
   * entry is skipped. A folder that exists but cannot be read is listed in `unreadable`.
   */
  private async folderFor(id: string, unreadable: string[], cache: FolderCache): Promise<string | undefined> {
    if (!safeSegment(id)) return undefined;
    if (cache.bad.has(id)) return undefined;
    if (cache.found.has(id)) return cache.found.get(id);
    const dir = this.workspaceDir(id);
    let text: string;
    try {
      text = await readFile(join(dir, 'workspace.json'), 'utf8');
    } catch (err) {
      if (isGone(err)) {
        cache.found.set(id, undefined);
        return undefined;
      }
      cache.bad.add(id);
      markUnreadable(unreadable, dir);
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      cache.found.set(id, undefined);
      return undefined;
    }
    const folder = isBag(parsed) && typeof parsed.folder === 'string' ? folderFromUri(parsed.folder) : undefined;
    cache.found.set(id, folder);
    return folder;
  }
}

interface Chat {
  id: string;
  table?: { workspaceId: unknown; createdAt: unknown; lastUpdatedAt: unknown };
  data?: DataFields;
  legacy?: { folder: string; createdAt: unknown; lastUpdatedAt: unknown; headers: number };
}

interface DataFields {
  workspaceId?: string;
  fsPath?: string;
  createdAt?: number;
  lastUpdatedAt?: number;
  headers: number;
}

interface FolderCache {
  found: Map<string, string | undefined>;
  bad: Set<string>;
}

// The character after ':' keeps the range to this prefix and nothing past it (`agentKv:`, `bubbleId:`, `checkpointId:`).
// json_extract pulls the fields discovery needs; the rest of a multi-megabyte composerData value stays in the file.
const DATA_ROWS = `SELECT key,
    json_extract(value, '$.workspaceIdentifier.id') AS workspaceId,
    json_extract(value, '$.workspaceIdentifier.uri.fsPath') AS fsPath,
    json_extract(value, '$.createdAt') AS createdAt,
    json_extract(value, '$.lastUpdatedAt') AS lastUpdatedAt,
    json_array_length(value, '$.fullConversationHeadersOnly') AS headers
  FROM cursorDiskKV
  WHERE key >= 'composerData:' AND key < 'composerData;' AND json_valid(value)`;
const DATA_EXISTS =
  "SELECT 1 AS present FROM cursorDiskKV WHERE key >= 'composerData:' AND key < 'composerData;' LIMIT 1";
const HEADER_ROWS = 'SELECT composerId, workspaceId, createdAt, lastUpdatedAt FROM composerHeaders';
const LEGACY_SQL = "SELECT value FROM ItemTable WHERE key = 'composer.composerData'";
const TABLE_SQL = 'SELECT 1 AS present FROM sqlite_master WHERE type = ? AND name = ?';
const DATA_PREFIX = 'composerData:';

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === 'object' && v !== null && !Array.isArray(v);
const isGone = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');

/** A single path segment. A workspace id or composer id from the database is untrusted and must not climb out. */
function safeSegment(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id !== '.' && id !== '..' && !/[\\/]/.test(id);
}

function markUnreadable(unreadable: string[], dir: string): void {
  if (!unreadable.includes(dir)) unreadable.push(dir);
}

/**
 * The sqlite message is left out: it can name the database file, and a problem may name the user folder only.
 * The code is kept when it is not itself a path.
 */
function readFailure(dir: string, err?: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  const detail = code && !/[\\/]/.test(code) ? code : 'unreadable';
  return `could not read Cursor history in ${dir} (${detail})`;
}

function scanIndex(db: DatabaseSync, userDir: string): { chats?: Map<string, Chat>; problem?: string } {
  const headers = tableExists(db, 'composerHeaders');
  const kv = tableExists(db, 'cursorDiskKV');
  const data = kv ? hasComposerData(db) : false;
  if (!headers && !data) return { problem: readFailure(userDir) };
  return { chats: readIndex(db, headers, kv) };
}

interface FileStamp {
  size: number;
  mtimeMs: number;
  wal: boolean;
}

async function fileStamp(dbPath: string): Promise<FileStamp> {
  const info = await stat(dbPath);
  return { size: info.size, mtimeMs: info.mtimeMs, wal: await walPresent(dbPath) };
}

async function walPresent(dbPath: string): Promise<boolean> {
  try {
    await stat(`${dbPath}-wal`);
    return true;
  } catch (err) {
    return !isGone(err);
  }
}

/** True when a writer started during an immutable read: a new `-wal`, or the database file itself moved. */
async function stampChanged(before: FileStamp, dbPath: string): Promise<boolean> {
  let after: FileStamp;
  try {
    after = await fileStamp(dbPath);
  } catch {
    return true;
  }
  return before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.wal !== after.wal;
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return db.prepare(TABLE_SQL).get('table', name) !== undefined;
}

function hasComposerData(db: DatabaseSync): boolean {
  return db.prepare(DATA_EXISTS).get() !== undefined;
}

function readIndex(db: DatabaseSync, headers: boolean, kv: boolean): Map<string, Chat> {
  const chats = new Map<string, Chat>();
  if (headers) {
    for (const row of db.prepare(HEADER_ROWS).all()) {
      if (!safeSegment(row.composerId)) continue;
      chats.set(row.composerId, {
        id: row.composerId,
        table: { workspaceId: row.workspaceId, createdAt: row.createdAt, lastUpdatedAt: row.lastUpdatedAt },
      });
    }
  }
  if (!kv) return chats;
  for (const row of db.prepare(DATA_ROWS).iterate()) {
    if (typeof row.key !== 'string' || !row.key.startsWith(DATA_PREFIX)) continue;
    const id = row.key.slice(DATA_PREFIX.length);
    if (!safeSegment(id)) continue;
    const chat = chats.get(id) ?? { id };
    chat.data = {
      workspaceId: typeof row.workspaceId === 'string' ? row.workspaceId : undefined,
      fsPath: typeof row.fsPath === 'string' ? windowsPath(row.fsPath) : undefined,
      createdAt: epoch(row.createdAt),
      lastUpdatedAt: epoch(row.lastUpdatedAt),
      headers: typeof row.headers === 'number' && Number.isFinite(row.headers) ? row.headers : 0,
    };
    chats.set(id, chat);
  }
  return chats;
}

function jsonOf(value: unknown): Bag | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    return isBag(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  return undefined;
}

function headerCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * Read-only. `immutable=1` when no `-wal` file is present, so opening a checkpointed WAL database does not create
 * `-wal`/`-shm` beside Cursor's file. A `-wal` file that is already there is opened with a normal read-only connection,
 * because immutable ignores it. Swap this choice in one place if the journal mode on disk turns out different.
 */
async function openReadOnly(dbPath: string): Promise<DatabaseSync> {
  if (await walPresent(dbPath)) return new DatabaseSync(dbPath, { readOnly: true });
  const uri = pathToFileURL(dbPath);
  uri.searchParams.set('mode', 'ro');
  uri.searchParams.set('immutable', '1');
  return new DatabaseSync(uri.href, { readOnly: true });
}

function epoch(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * `file:///c%3A/...` to a Windows path. Skipped, not reported: a UNC `file://server/...`, `file://localhost/...`,
 * a bare drive (`file:///c%3A` with no slash), a `?query`, and any scheme other than `file://`. A malformed `%`
 * escape is skipped too.
 */
function folderFromUri(uri: string): string | undefined {
  if (!uri.toLowerCase().startsWith('file://')) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    return undefined;
  }
  return windowsPath(decoded.slice('file://'.length).replace(/^\/+/, ''));
}

function windowsPath(p: string): string | undefined {
  const s = p.replace(/\//g, '\\');
  return /^[A-Za-z]:\\/.test(s) || /^[A-Za-z]:$/.test(s) ? s : undefined;
}

/** Table `lastUpdatedAt`, then composerData's, then either `createdAt`. A legacy-only chat uses its own stamps. */
function mtimeOf(chat: Chat): number {
  return (
    epoch(chat.table?.lastUpdatedAt) ??
    chat.data?.lastUpdatedAt ??
    epoch(chat.legacy?.lastUpdatedAt) ??
    epoch(chat.table?.createdAt) ??
    chat.data?.createdAt ??
    epoch(chat.legacy?.createdAt) ??
    0
  );
}
