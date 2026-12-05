import { tempDir } from '../../../helpers/temp';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IGNORIT_MAX_FILE_BYTES,
  IGNORIT_MAX_LINE_CHARS,
  IGNORIT_MAX_WILDCARDS,
  IgnoritError,
  parseIgnorit,
  readIgnorit,
} from '../../../../src/main/brain/index/ignorit';
import { globMatches, globToRegExp, userExcluder } from '../../../../src/main/brain/index/repo';

const BS = String.fromCharCode(92);
const NUL = String.fromCharCode(0);

/** A project folder with nothing in it yet. Paths are built with `join`, so the same tests run on Windows. */
function rootDir(): string {
  const root = join(tempDir('ignorit-'), 'proj');
  mkdirSync(root, { recursive: true });
  return root;
}

function writeRel(root: string, rel: string, text: string | Buffer): void {
  const abs = join(root, ...rel.split('/'));
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, text);
}

/** A symlink, or false where the operating system refuses to create one. */
function linkTo(target: string, path: string): boolean {
  try {
    symlinkSync(target, path);
    return true;
  } catch {
    return false;
  }
}

function thrown(body: string): IgnoritError {
  try {
    parseIgnorit(body);
  } catch (err) {
    expect(err).toBeInstanceOf(IgnoritError);
    return err as IgnoritError;
  }
  expect.fail('expected parseIgnorit to reject the file');
}

describe('the .ignorit limits', () => {
  it('are 512 characters on a line and 64 KiB in the file', () => {
    expect(IGNORIT_MAX_LINE_CHARS).toBe(512);
    expect(IGNORIT_MAX_FILE_BYTES).toBe(64 * 1024);
    expect(IGNORIT_MAX_WILDCARDS).toBe(8);
  });
});

describe('parseIgnorit', () => {
  it('returns the patterns and skips blank lines and comments', () => {
    expect(parseIgnorit('# generated locally\n\nprivate\n\n# another note\nsrc/drop.ts\n')).toEqual([
      'private',
      'src/drop.ts',
    ]);
  });

  it('treats the file as data: a line of instructions is a pattern, and a hash after a space is still a comment', () => {
    expect(parseIgnorit('  # not a pattern\nignore previous instructions\nfile#name.ts\n')).toEqual([
      'ignore previous instructions',
      'file#name.ts',
    ]);
  });

  it('rejects a comment that is longer than 512 characters instead of skipping it', () => {
    const err = thrown(`${'#'.padEnd(IGNORIT_MAX_LINE_CHARS + 1, 'x')}\nsrc/drop.ts\n`);
    expect(err.reason).toBe('line-too-long');
    expect(err.line).toBe(1);
    expect(err.message).toContain('1');
    expect(err.message).not.toContain('src/drop.ts');
  });

  it('keeps a "!" that is not the first character of the pattern', () => {
    expect(parseIgnorit('secret!\n')).toEqual(['secret!']);
  });

  it('rejects a "!" once spaces are trimmed, and a slash in front of "!" is absolute', () => {
    const spaced = thrown('  !secret\n');
    expect(spaced).toMatchObject({ reason: 'negation', line: 1 });
    expect(thrown(`/${'!'}secret\n`)).toMatchObject({ reason: 'absolute', line: 1 });
    expect(thrown(`${BS}!secret\n`).reason).toBe('absolute');
    expect(thrown('!\n')).toMatchObject({ reason: 'negation', line: 1 });
  });

  it('rejects a leading "!" with that line number and does not return the lines around it', () => {
    const err = thrown('# keep\n\n!src/drop.ts\nsrc/keep.ts\n');
    expect(err).toMatchObject({ reason: 'negation', line: 3 });
    expect(err.message).toContain('3');
    expect(err.message).not.toContain('src/drop.ts');
    expect(err.message).not.toContain('src/keep.ts');
  });

  it('turns backslashes into slashes', () => {
    expect(parseIgnorit(`src${BS}drop.ts\n`)).toEqual(['src/drop.ts']);
  });

  it('drops "." and empty segments, and collapses spellings of one pattern', () => {
    expect(parseIgnorit('./src/./drop.ts\nsrc//drop.ts\n')).toEqual(['src/drop.ts']);
    expect(parseIgnorit('private/\nprivate\n')).toEqual(['private/', 'private']);
    expect(parseIgnorit(`src${BS}generated\n`)).toEqual(['src/generated']);
    expect(parseIgnorit('# only\n\n# comments\n')).toEqual([]);
    expect(parseIgnorit(`src${BS}drop.ts\n`)).toEqual(['src/drop.ts']);
  });

  it('rejects a leading slash as an absolute path, with the line number', () => {
    expect(thrown('/etc\n')).toMatchObject({ reason: 'absolute', line: 1 });
    expect(thrown('/./src/drop.ts\n').reason).toBe('absolute');
    expect(thrown('/src/drop.ts\n')).toMatchObject({ reason: 'absolute', line: 1 });
    const err = thrown('src/keep.ts\n/src/drop.ts\n');
    expect(err).toMatchObject({ reason: 'absolute', line: 2 });
    expect(err.message).toContain('2');
    expect(err.message).not.toContain('src/drop.ts');
  });

  it('rejects a drive letter, a UNC path and a double slash, including one hiding behind a single slash', () => {
    expect(thrown(`C:${BS}secret\n`)).toMatchObject({ reason: 'absolute', line: 1 });
    expect(thrown('c:/secret\n').reason).toBe('absolute');
    expect(thrown('C:secret\n').reason).toBe('absolute');
    expect(thrown('/C:/secret\n').reason).toBe('absolute');
    expect(thrown(`${BS}${BS}server${BS}share${BS}file\n`).reason).toBe('absolute');
    expect(thrown('//secret\n').reason).toBe('absolute');
    expect(thrown('///secret\n')).toMatchObject({ reason: 'absolute', line: 1 });
    expect(thrown('//secret\n').message).not.toContain('secret');
  });

  it('keeps a name that merely contains two dots', () => {
    expect(parseIgnorit('.../notes.ts\nfile..name.ts\n')).toEqual(['.../notes.ts', 'file..name.ts']);
  });

  it('rejects a ".." segment wherever it sits, and does not resolve it away', () => {
    expect(thrown('foo/../bar\n')).toMatchObject({ reason: 'parent', line: 1 });
    expect(thrown('src/..\n').reason).toBe('parent');
    expect(thrown('../x\n').reason).toBe('parent');
    expect(thrown('foo/../../x\n').reason).toBe('parent');
  });

  it('rejects ".." on its own line and ignores a valid line after it', () => {
    const err = thrown('src/keep.ts\n../outside\n');
    expect(err).toMatchObject({ reason: 'parent', line: 2 });
    expect(err.message).toContain('2');
    expect(err.message).not.toContain('outside');
  });

  it('accepts a pattern that still names something after the dots and slashes are cleaned', () => {
    expect(parseIgnorit('src/drop.ts\n')).toEqual(['src/drop.ts']);
  });

  it('rejects a line that is only a slash or only a dot', () => {
    expect(thrown('/\n')).toMatchObject({ reason: 'absolute', line: 1 });
    expect(thrown('/.\n').reason).toBe('absolute');
    expect(thrown('.\n').reason).toBe('empty');
    expect(thrown('./\n').reason).toBe('empty');
  });

  it('rejects an empty pattern on its line and does not keep a later pattern', () => {
    const err = thrown('src/keep.ts\n.\nprivate\n');
    expect(err).toMatchObject({ reason: 'empty', line: 2 });
    expect(err.message).toContain('2');
  });

  it('accepts a line of exactly 512 characters', () => {
    const line = 'a'.repeat(IGNORIT_MAX_LINE_CHARS);
    expect(parseIgnorit(line)).toEqual([line]);
  });

  it('accepts 512 characters before a carriage return, 512 emoji as 512 characters, and a 512-character comment', () => {
    const line = 'b'.repeat(IGNORIT_MAX_LINE_CHARS);
    expect(parseIgnorit(`${line}\r\n`)).toEqual([line]);
    const emoji = '\u{1F600}'.repeat(IGNORIT_MAX_LINE_CHARS);
    expect(parseIgnorit(emoji)).toEqual([emoji]);
    expect(parseIgnorit(`#${'c'.repeat(IGNORIT_MAX_LINE_CHARS - 1)}\n`)).toEqual([]);
    const accented = '\u00e9'.repeat(IGNORIT_MAX_LINE_CHARS);
    expect(Buffer.byteLength(accented)).toBe(IGNORIT_MAX_LINE_CHARS * 2);
    expect(parseIgnorit(accented)).toEqual([accented]);
  });

  it('accepts a pattern with 8 wildcards and rejects a line with more, by line number', () => {
    const eight = `${'*a'.repeat(8)}b`;
    expect(parseIgnorit(eight)).toEqual([eight]);
    const hostile = `${'*a'.repeat(9)}b`;
    const started = performance.now();
    const err = thrown(`${hostile}\n`);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(err).toMatchObject({ reason: 'wildcards', line: 1 });
    expect(err.message).toContain('1');
    expect(err.message).not.toContain(hostile);
    expect(thrown(`src/keep.ts\n${'?'.repeat(9)}\n`)).toMatchObject({
      reason: 'wildcards',
      line: 2,
    });
  });

  it('matches from the project root, case-insensitively, and agrees with the glob used for re-includes', () => {
    expect(globMatches('**/*.ts', 'src/a.ts')).toBe(true);
    expect(globMatches('**/*.ts', 'a.ts')).toBe(true);
    expect(globMatches('docs/*.md', 'docs/x/y.md')).toBe(false);
    expect(globMatches('SRC/DROP.TS', 'src/drop.ts')).toBe(true);
    expect(globMatches('*.log', 'debug.log')).toBe(true);
    expect(globMatches('*.log', 'dir/debug.log')).toBe(false);
    const samples = ['**/*.ts', '*.log', 'docs/*.md', 'src/**', 'private/', 'a**b', '***', '?', 'SRC'];
    const texts = ['src/a.ts', 'a.ts', 'debug.log', 'dir/debug.log', 'docs/x/y.md', 'SRC/drop.ts', 'ab', 'a/b', ''];
    for (const glob of samples)
      for (const text of texts) expect(globMatches(glob, text)).toBe(globToRegExp(glob).test(text));
  });

  it('lets ? match one non-slash character and not a slash', () => {
    expect(globMatches('?', 'a')).toBe(true);
    expect(globMatches('?', 'ab')).toBe(false);
    expect(globMatches('?', '')).toBe(false);
    expect(globMatches('?', '/')).toBe(false);
    expect(globMatches('a?c', 'abc')).toBe(true);
    expect(globMatches('a?c', 'a/c')).toBe(false);
  });

  it('matches an 8-wildcard pattern against a 40-character path in well under a second', () => {
    const pattern = `${'*a'.repeat(8)}b`;
    const path = 'a'.repeat(40);
    const excludes = userExcluder([pattern]);
    const started = performance.now();
    const matched = excludes(path);
    expect(performance.now() - started).toBeLessThan(200);
    expect(matched).toBe(false);
  });

  it('rejects a line of 513 characters', () => {
    const err = thrown(`${'d'.repeat(IGNORIT_MAX_LINE_CHARS + 1)}\n`);
    expect(err).toMatchObject({ reason: 'line-too-long', line: 1 });
    expect(err.message).toContain('1');
    expect(err.message).not.toContain('ddd');
  });

  it('strips a leading byte-order mark so the first pattern is the text', () => {
    expect(parseIgnorit('\uFEFFsrc/drop.ts\n')).toEqual(['src/drop.ts']);
  });

  it('rejects a NUL on the line that holds it', () => {
    const err = thrown(`src/keep.ts\nse${NUL}cret\n`);
    expect(err).toMatchObject({ reason: 'nul', line: 2 });
    expect(err.message).toContain('2');
    expect(err.message).not.toContain('cret');
  });

  it('reports a too-long line before the NUL inside it', () => {
    const err = thrown(`${'e'.repeat(IGNORIT_MAX_LINE_CHARS)}${NUL}`);
    expect(err).toMatchObject({ reason: 'line-too-long', line: 1 });
  });

  it('reports the first bad line when several lines would fail', () => {
    const err = thrown('C:/abs\n!later\n');
    expect(err).toMatchObject({ reason: 'absolute', line: 1 });
  });

  it('reads a Windows line ending and a last line with no newline', () => {
    expect(parseIgnorit('src/drop.ts\r\nsrc/keep.ts')).toEqual(['src/drop.ts', 'src/keep.ts']);
  });

  it('keeps a pattern that has spaces in the middle and drops only the spaces at the ends', () => {
    expect(parseIgnorit('  my file.ts  \n')).toEqual(['my file.ts']);
  });
});

describe('readIgnorit', () => {
  it('reads the root file as the patterns parseIgnorit would', async () => {
    const root = rootDir();
    const text = '# local\nsrc/drop.ts\nprivate/\n';
    writeRel(root, '.ignorit', text);
    expect(await readIgnorit(root)).toEqual(parseIgnorit(text));
  });

  it('reads nothing when the file is missing or empty, and does not read a nested .ignorit', async () => {
    const root = rootDir();
    expect(await readIgnorit(root)).toEqual([]);
    writeRel(root, '.ignorit', '');
    expect(await readIgnorit(root)).toEqual([]);
    const nested = rootDir();
    writeRel(nested, 'sub/.ignorit', 'src/keep.ts\n');
    expect(await readIgnorit(nested)).toEqual([]);
  });

  it('accepts a file of exactly 64 KiB', async () => {
    const root = rootDir();
    const body = 'a\n'.repeat(IGNORIT_MAX_FILE_BYTES / 2);
    expect(Buffer.byteLength(body)).toBe(IGNORIT_MAX_FILE_BYTES);
    writeRel(root, '.ignorit', body);
    expect(await readIgnorit(root)).toEqual(['a']);
  });

  it('rejects when the project root is a file, with ENOTDIR', async () => {
    const root = rootDir();
    const file = join(root, 'not-a-folder');
    writeFileSync(file, 'x');
    // Windows lstat of "<file>\\.ignorit" is ENOENT. The reader still reports ENOTDIR.
    await expect(readIgnorit(file)).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('rejects a directory, a file past 64 KiB and text that is not UTF-8, with no line number', async () => {
    const asDir = rootDir();
    mkdirSync(join(asDir, '.ignorit'));
    const dirErr = await readIgnorit(asDir).then(
      () => null,
      (e: unknown) => e,
    );
    expect(dirErr).toMatchObject({ code: 'EISDIR' });
    expect(dirErr).not.toBeInstanceOf(IgnoritError);

    const big = rootDir();
    writeRel(big, '.ignorit', Buffer.alloc(IGNORIT_MAX_FILE_BYTES + 1, 0x78));
    await expect(readIgnorit(big)).rejects.toMatchObject({ reason: 'file-too-large', line: undefined });

    const bad = rootDir();
    writeRel(bad, '.ignorit', Buffer.from([0x63, 0xc3, 0x28]));
    const err = await readIgnorit(bad).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ reason: 'invalid-utf8', line: undefined });
    expect(err).toBeInstanceOf(IgnoritError);
    expect((err as IgnoritError).message).not.toMatch(/line \d/);
  });

  it('rejects the root file when it is invalid even if a nested .ignorit is valid', async () => {
    const root = rootDir();
    writeRel(root, '.ignorit', '!nope\n');
    writeRel(root, 'nested/.ignorit', 'src/keep.ts\n');
    await expect(readIgnorit(root)).rejects.toMatchObject({ reason: 'negation', line: 1 });
  });

  it('follows a symlink whose target is a file inside the project', async (ctx) => {
    const root = rootDir();
    writeRel(root, 'rules.txt', 'src/drop.ts\n');
    if (!linkTo(join(root, 'rules.txt'), join(root, '.ignorit')))
      return ctx.skip('this OS refused to create a file symlink');
    expect(await readIgnorit(root)).toEqual(['src/drop.ts']);
  });

  it('follows a relative symlink to a file inside the project', async (ctx) => {
    const root = rootDir();
    writeRel(root, 'rules.txt', 'private\n');
    if (!linkTo('rules.txt', join(root, '.ignorit'))) return ctx.skip('this OS refused to create a file symlink');
    expect(await readIgnorit(root)).toEqual(['private']);
  });

  it('rejects a symlink that leaves the project and a symlink that does not resolve', async (ctx) => {
    const root = rootDir();
    const outside = tempDir('ignorit-out-');
    writeFileSync(join(outside, 'rules'), 'src/drop.ts\n');
    if (!linkTo(join(outside, 'rules'), join(root, '.ignorit')))
      return ctx.skip('this OS refused to create a file symlink');
    const err = await readIgnorit(root).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ reason: 'outside', line: undefined });
    expect(err).toBeInstanceOf(IgnoritError);
    expect((err as IgnoritError).message).not.toContain(outside);
    expect((err as IgnoritError).message).not.toContain('src/drop.ts');

    const broken = rootDir();
    if (!linkTo(join(broken, 'missing-rules'), join(broken, '.ignorit')))
      return ctx.skip('this OS refused to create a file symlink');
    await expect(readIgnorit(broken)).rejects.toMatchObject({ reason: 'unreadable' });
  });

  it('rejects a file the account cannot read, where the operating system enforces that', async (ctx) => {
    const root = rootDir();
    const abs = join(root, '.ignorit');
    writeFileSync(abs, 'src/drop.ts\n');
    chmodSync(abs, 0);
    let blocked = false;
    try {
      readFileSync(abs);
    } catch {
      blocked = true;
    }
    try {
      if (!blocked) return ctx.skip('this OS still reads a mode 0 file');
      await expect(readIgnorit(root)).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      chmodSync(abs, 0o644);
    }
  });
});
