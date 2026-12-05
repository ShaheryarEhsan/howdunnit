import { isUtf8 } from 'node:buffer';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isInside } from './paths';

/**
 * The project's own exclusion list. It is data: patterns name files to leave out of the index, and nothing in the file is
 * followed as an instruction. A leading `!` is refused, because that character re-includes a path in `--exclude`. Only the
 * file at the project root is read. Notes that were already written are left as they are; this module does not touch them.
 */
export const IGNORIT_FILE = '.ignorit';
/** Characters, counted as Unicode code points, not bytes. */
export const IGNORIT_MAX_LINE_CHARS = 512;
export const IGNORIT_MAX_FILE_BYTES = 64 * 1024;

export type IgnoritReason =
  | 'negation'
  | 'absolute'
  | 'parent'
  | 'line-too-long'
  | 'file-too-large'
  | 'empty'
  | 'not-a-file'
  | 'unreadable'
  | 'invalid-utf8'
  | 'nul'
  | 'outside';

const DETAIL: Record<IgnoritReason, string> = {
  negation: 'A line cannot start with !.',
  absolute: 'An absolute path is not allowed.',
  parent: "A path cannot contain '..'.",
  'line-too-long': 'A line cannot be longer than 512 characters.',
  'file-too-large': 'The file cannot be larger than 64 KiB.',
  empty: 'The pattern is empty.',
  'not-a-file': 'It has to be a file.',
  unreadable: 'It could not be read.',
  'invalid-utf8': 'It has to be UTF-8 text.',
  nul: 'A line cannot contain a NUL character.',
  outside: 'It has to stay inside the project.',
};

/** A `.ignorit` that cannot be used. `line` is set when one line is at fault. The message names the line and the reason, never the text. */
export class IgnoritError extends Error {
  constructor(
    readonly reason: IgnoritReason,
    readonly line?: number,
  ) {
    super(line === undefined ? `.ignorit: ${DETAIL[reason]}` : `.ignorit line ${line}: ${DETAIL[reason]}`);
    this.name = 'IgnoritError';
  }
}

const errno = (err: unknown): string | undefined => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

const chars = (line: string): number => [...line].length;

/**
 * The patterns of a `.ignorit` body, in order, with one spelling each. Blank lines and comments (`#`) are skipped.
 * Backslashes become `/`, one leading `/` is the project root, and a trailing `/` is the same as the folder name.
 */
export function parseIgnorit(text: string): string[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const patterns: string[] = [];
  const seen = new Set<string>();
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    let line = lines[i] ?? '';
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (chars(line) > IGNORIT_MAX_LINE_CHARS) throw new IgnoritError('line-too-long', lineNo);
    if (line.includes('\0')) throw new IgnoritError('nul', lineNo);
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const pattern = normalizePattern(trimmed, lineNo);
    if (seen.has(pattern)) continue;
    seen.add(pattern);
    patterns.push(pattern);
  }
  return patterns;
}

/** One pattern, or a line-numbered refusal. A `!` left in front would re-include the path, so it is refused here. */
function normalizePattern(trimmed: string, line: number): string {
  if (trimmed.startsWith('!')) throw new IgnoritError('negation', line);
  const slashed = trimmed.replace(/\\/g, '/');
  if (slashed.startsWith('//')) throw new IgnoritError('absolute', line);
  const rooted = slashed.startsWith('/') ? slashed.slice(1) : slashed;
  if (rooted.startsWith('//') || /^[A-Za-z]:/.test(rooted)) throw new IgnoritError('absolute', line);
  if (rooted.startsWith('!')) throw new IgnoritError('negation', line);
  const folder = rooted.endsWith('/');
  const parts = rooted.split('/');
  if (parts.includes('..')) throw new IgnoritError('parent', line);
  const pattern = parts.filter((part) => part !== '' && part !== '.').join('/');
  if (pattern === '') throw new IgnoritError('empty', line);
  // A trailing slash marks a folder. Matching still covers the folder and everything under it.
  return folder ? `${pattern}/` : pattern;
}

/** Patterns from the root `.ignorit`, or none when that file is absent. A nested file is not read. A bad file throws. */
export async function readIgnorit(root: string): Promise<string[]> {
  const abs = join(root, IGNORIT_FILE);
  let info;
  try {
    info = await lstat(abs);
  } catch (err) {
    if (errno(err) === 'ENOENT') return [];
    throw err;
  }
  if (info.isSymbolicLink()) {
    let target: string;
    let rootReal: string;
    try {
      target = await realpath(abs);
      rootReal = await realpath(root);
    } catch {
      throw new IgnoritError('unreadable');
    }
    if (!isInside(target, rootReal)) throw new IgnoritError('outside');
    try {
      info = await stat(target);
    } catch {
      throw new IgnoritError('unreadable');
    }
  }
  // A directory is not an empty list: reading it fails closed with EISDIR, including on Windows,
  // where a raw read of a directory is not always reported as EISDIR.
  if (info.isDirectory()) throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' });
  if (!info.isFile()) throw new IgnoritError('not-a-file');
  if (info.size > IGNORIT_MAX_FILE_BYTES) throw new IgnoritError('file-too-large');
  const buf = await readFile(abs);
  if (buf.length > IGNORIT_MAX_FILE_BYTES) throw new IgnoritError('file-too-large');
  if (!isUtf8(buf)) throw new IgnoritError('invalid-utf8');
  return parseIgnorit(buf.toString('utf8'));
}
