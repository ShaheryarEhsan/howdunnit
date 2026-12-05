import { tempDir } from '../helpers/temp';
import { fromRoot } from '../helpers/paths';
import { fakeGit } from '../helpers/fake-git';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { syncProject } from '../../src/main/brain/sync-project';
import { Store } from '../../src/main/brain/index/store';
import { encodeProjectPath } from '../../src/main/brain/index/paths';
import {
  checkTarget,
  commitPlan,
  conversationReason,
  makeSample,
  parseSampleArgs,
  sampleFiles,
  writeConversation,
} from '../../scripts/make-sample.mjs';

/** The question whose answer lives only in the synthetic conversation. */
const ALERT_QUESTION = 'Why do failure alerts go through the Logic App la-billing-alerts instead of emailing directly?';

interface SessionLine {
  type: string;
  cwd: string;
  timestamp: string;
  uuid: string;
  message: { content: unknown };
}

const SCRIPT = fromRoot('scripts', 'make-sample.mjs');
const DEFAULT_FOLDER = resolve(fromRoot(), '..', 'howdunnit-sample');
const ALREADY_EXISTS = (file: string): string =>
  'A conversation already exists at ' + file + '. Nothing was overwritten. Delete it to try again.';

function usageMessage(argv: string[]): string {
  let message = '';
  expect(() => {
    try {
      parseSampleArgs(argv);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }).toThrow(/Usage:/);
  expect(message).not.toMatch(/\r|\n/);
  return message;
}

function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesIn(full));
    else out.push(full);
  }
  return out.sort();
}

function sessionLines(file: string): SessionLine[] {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as SessionLine);
}

function lineText(line: SessionLine): string {
  const content = line.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (typeof block !== 'object' || block === null || !('text' in block)) return '';
      return typeof block.text === 'string' ? block.text : '';
    })
    .join('\n');
}

function childEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function runSample(args: string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: tmp, env, encoding: 'utf8' });
}

let tmp: string;
beforeEach(() => {
  tmp = tempDir('make-sample-');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('the commit plan', () => {
  it('has a history of several commits, dated in order', () => {
    const plan = commitPlan();
    expect(plan.length).toBeGreaterThanOrEqual(5);
    const dates = plan.map((c) => c.date);
    expect([...dates].sort()).toEqual(dates);
    for (const d of dates) expect(Number.isNaN(Date.parse(d)), d).toBe(false);
  });

  it('carries the why of the queue change and of the proration change in commit bodies', () => {
    const plan = commitPlan();
    const queue = plan.find((c) => /Postgres/.test(c.subject) && /Redis/.test(c.subject));
    expect(queue?.body.length).toBeGreaterThan(80);
    const proration = plan.find((c) => /calendar days/.test(c.subject));
    expect(proration?.body.length).toBeGreaterThan(80);
    expect(plan.some((c) => /Redis/.test(c.subject) && /Add/.test(c.subject))).toBe(true);
  });
});

describe('the files', () => {
  const files = sampleFiles();

  it('holds a small project with source files and the facts of the demo project', () => {
    const src = [...files.keys()].filter((p) => p.startsWith('src/'));
    expect(src.length).toBeGreaterThanOrEqual(5);
    expect(files.get('src/invoice.ts')).toMatch(/calendar days/);
    expect(files.get('src/queue.ts')).toContain('FOR UPDATE SKIP LOCKED');
    expect(files.has('src/scheduler.ts')).toBe(true);
    expect(files.get('scripts/ship.py')).toContain('--rollback');
    expect(JSON.parse(files.get('config/app.json')!)).toBeTypeOf('object');
  });

  it('has its questions in the README, and no secrets, no .env and no carriage returns', () => {
    const readme = files.get('README.md')!;
    expect(JSON.parse(files.get('package.json')!).name).toEqual(expect.any(String));
    expect(readme).toContain('defines no GDPR data retention period');
    for (const q of [
      'How is proration calculated?',
      'Why did we move off Redis?',
      'What is our GDPR data retention period?',
      ALERT_QUESTION,
    ])
      expect(readme).toContain(q);
    expect(readme).toContain('(needs --with-conversation)');
    expect([...files.keys()].some((p) => /(^|\/)\.env/.test(p))).toBe(false);
    for (const [path, text] of files) {
      expect(text, path).not.toMatch(/\r/);
      expect(text, path).not.toMatch(/(sk-|whsec_|AKIA|BEGIN [A-Z ]*PRIVATE KEY)/);
    }
  });

  it('does not keep the Redis queue or the business-day count in the final files', () => {
    expect(files.get('src/queue.ts')).not.toContain('rpop');
    expect(files.get('src/calendar.ts')).not.toContain('businessDays');
  });
});

describe('checkTarget', () => {
  it('accepts a folder that does not exist or is empty, and refuses one with anything in it', () => {
    expect(() => checkTarget(join(tmp, 'new'))).not.toThrow();
    mkdirSync(join(tmp, 'empty'));
    expect(() => checkTarget(join(tmp, 'empty'))).not.toThrow();
    mkdirSync(join(tmp, 'full'));
    writeFileSync(join(tmp, 'full', 'x.txt'), 'x');
    expect(() => checkTarget(join(tmp, 'full'))).toThrow(/not empty/);
  });
});

describe('makeSample', { timeout: 30_000 }, () => {
  it('writes the project and a git history with the author and dates fixed, whatever the machine git config says', () => {
    const dir = join(tmp, 'sample');
    const { commits } = makeSample(dir);
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });

    expect(commits).toBe(commitPlan().length);
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe(String(commits));
    expect(git('status', '--porcelain').trim()).toBe('');
    expect(git('log', '--format=%an <%ae>').split('\n').filter(Boolean)).toEqual(
      Array(commits).fill('Sample Dev <sample-dev@example.com>'),
    );
    expect(git('log', '--format=%cn <%ce>').split('\n').filter(Boolean)).toEqual(
      Array(commits).fill('Sample Dev <sample-dev@example.com>'),
    );
    const dates = git('log', '--format=%aI').trim().split('\n').reverse();
    expect([...dates].sort()).toEqual(dates);
    expect(git('log', '--grep=Postgres', '--format=%B').length).toBeGreaterThan(80);
    for (const [path, text] of sampleFiles()) expect(readFileSync(join(dir, path), 'utf8'), path).toBe(text);
  });

  it('refuses to write into a folder that has files in it', () => {
    mkdirSync(join(tmp, 'busy'));
    writeFileSync(join(tmp, 'busy', 'a.txt'), 'a');
    expect(() => makeSample(join(tmp, 'busy'))).toThrow(/not empty/);
    expect(existsSync(join(tmp, 'busy', '.git'))).toBe(false);
  });

  it('gives a sample whose own tests pass', () => {
    const dir = join(tmp, 'runs');
    makeSample(dir);
    execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', 'tests/*.test.ts'], {
      cwd: dir,
      stdio: 'pipe',
    });
  });
});

describe('when making the sample cannot finish', { timeout: 30_000 }, () => {
  it('names a path that is a file instead of failing with a raw system error', () => {
    const file = join(tmp, 'a-file');
    writeFileSync(file, 'x');
    expect(() => checkTarget(file)).toThrow(/is a file/);
  });

  it('says git is needed when git cannot be run, and leaves no half-made folder behind', () => {
    const target = join(tmp, 'sample');
    const saved = { PATH: process.env.PATH, Path: process.env.Path };
    process.env.PATH = '';
    process.env.Path = '';
    try {
      expect(() => makeSample(target)).toThrow(/git/i);
    } finally {
      process.env.PATH = saved.PATH;
      process.env.Path = saved.Path;
    }
    expect(existsSync(target)).toBe(false);
  });
});

describe('parseSampleArgs', () => {
  it('gives the default folder and no conversation when there are no arguments', () => {
    const args = parseSampleArgs([]);
    expect(args.folder).toBe(DEFAULT_FOLDER);
    expect(args.withConversation).toBe(false);
    expect(args.claudeDir).toBeUndefined();
  });

  it('takes a folder and nothing else', () => {
    const args = parseSampleArgs(['out']);
    expect(args.folder).toBe('out');
    expect(args.withConversation).toBe(false);
    expect(args.claudeDir).toBeUndefined();
  });

  it('treats the flag alone as the default folder with a conversation', () => {
    const args = parseSampleArgs(['--with-conversation']);
    expect(args.folder).toBe(DEFAULT_FOLDER);
    expect(args.withConversation).toBe(true);
    expect(args.claudeDir).toBeUndefined();
    expect(args.folder).not.toContain('--with-conversation');
  });

  it('takes the folder when the flag comes first', () => {
    const folder = join(tmp, 'out');
    const args = parseSampleArgs(['--with-conversation', folder]);
    expect(args.folder).toBe(folder);
    expect(args.withConversation).toBe(true);
    expect(args.claudeDir).toBeUndefined();
  });

  it('takes the folder when the flag comes after it', () => {
    const folder = join(tmp, 'out');
    const args = parseSampleArgs([folder, '--with-conversation']);
    expect(args.folder).toBe(folder);
    expect(args.withConversation).toBe(true);
  });

  it('keeps a --claude-dir value and never treats it as the folder', () => {
    const folder = join(tmp, 'out');
    const claude = join(tmp, 'claude');
    const flagFirst = parseSampleArgs(['--with-conversation', '--claude-dir', claude, folder]);
    expect(flagFirst).toMatchObject({ folder, withConversation: true, claudeDir: claude });
    const folderFirst = parseSampleArgs([folder, '--claude-dir', 'x', '--with-conversation']);
    expect(folderFirst).toMatchObject({ folder, withConversation: true, claudeDir: 'x' });
    const flagOnly = parseSampleArgs(['--claude-dir', 'x', '--with-conversation']);
    expect(flagOnly.folder).toBe(DEFAULT_FOLDER);
    expect(flagOnly.claudeDir).toBe('x');
    expect(flagOnly.withConversation).toBe(true);
  });

  it('keeps a folder that contains spaces', () => {
    const args = parseSampleArgs(['billing sample']);
    expect(args.folder).toBe('billing sample');
    expect(args.withConversation).toBe(false);
  });

  it('accepts a repeated --with-conversation', () => {
    const folder = join(tmp, 'out');
    const args = parseSampleArgs(['--with-conversation', folder, '--with-conversation']);
    expect(args.folder).toBe(folder);
    expect(args.withConversation).toBe(true);
    expect(args.claudeDir).toBeUndefined();
  });

  it('keeps a Windows path as the folder', () => {
    const args = parseSampleArgs(['D:\\work\\sample', '--with-conversation']);
    expect(args.folder).toBe('D:\\work\\sample');
    expect(args.withConversation).toBe(true);
  });

  it('rejects an unknown flag with a one-line usage error', () => {
    expect(usageMessage(['--made-up'])).toContain('--made-up');
  });

  it('rejects --claude-dir when no directory follows it', () => {
    expect(usageMessage(['--with-conversation', '--claude-dir'])).toContain('--claude-dir');
    expect(usageMessage(['--with-conversation', '--claude-dir', ''])).toContain('--claude-dir');
  });

  it('rejects --claude-dir when the next word is a flag', () => {
    expect(usageMessage(['--claude-dir', '--with-conversation'])).toContain('--claude-dir');
  });

  it('rejects two folders', () => {
    const message = usageMessage(['one', 'two']);
    expect(message).toContain('one');
    expect(message).toContain('two');
  });

  it('rejects --claude-dir without --with-conversation', () => {
    const message = usageMessage(['out', '--claude-dir', 'somewhere']);
    expect(message).toContain('--claude-dir');
    expect(message).toContain('--with-conversation');
  });
});

describe('writeConversation', () => {
  it('writes one JSONL file at the encoded project path, with the project path on every line', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    mkdirSync(project);
    const file = writeConversation(project, claude);
    const resolved = resolve(project);
    expect(file).toBe(join(resolve(claude), 'projects', encodeProjectPath(resolved), basename(file)));
    expect(relative(resolve(claude), file).startsWith('..')).toBe(false);
    expect(relative(resolved, file).startsWith('..')).toBe(true);
    expect(filesIn(claude)).toEqual([file]);
    const lines = sessionLines(file);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.cwd).toBe(resolved);
      expect(line.type).toEqual(expect.any(String));
      expect(line.timestamp).toEqual(expect.any(String));
      expect(line.uuid).toEqual(expect.any(String));
      expect(line.message).toEqual(expect.any(Object));
    }
    const text = lines.map(lineText).join('\n');
    expect(text).toContain(ALERT_QUESTION);
    expect(text).toContain(conversationReason());
  });

  it('encodes a path with spaces, dots and a drive letter the way encodeProjectPath does', () => {
    const project = 'D:\\work\\billing sample.app';
    const claude = join(tmp, 'claude');
    const file = writeConversation(project, claude);
    const resolved = resolve(project);
    expect(basename(dirname(file))).toBe(encodeProjectPath(resolved));
    expect(file).toBe(join(resolve(claude), 'projects', encodeProjectPath(resolved), basename(file)));
    for (const line of sessionLines(file)) expect(line.cwd).toBe(resolved);
  });

  it('creates the Claude folder when it does not exist yet', () => {
    const claude = join(tmp, 'missing', 'claude');
    expect(existsSync(claude)).toBe(false);
    const file = writeConversation(join(tmp, 'proj'), claude);
    expect(existsSync(file)).toBe(true);
    expect(relative(claude, file).startsWith('..')).toBe(false);
  });

  it('uses the same session id on every run', () => {
    const project = join(tmp, 'sample');
    const first = basename(writeConversation(project, join(tmp, 'one')));
    const second = basename(writeConversation(project, join(tmp, 'two')));
    expect(first).toBe(second);
    expect(first.endsWith('.jsonl')).toBe(true);
    expect(first.length).toBeGreaterThan('.jsonl'.length);
  });

  it('throws when the session file already exists and leaves it unchanged', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    const file = writeConversation(project, claude);
    const before = readFileSync(file);
    expect(() => writeConversation(project, claude)).toThrow(ALREADY_EXISTS(file));
    expect(readFileSync(file)).toEqual(before);
  });

  it('throws a clear message when the Claude path is a file and leaves nothing behind', () => {
    const claude = join(tmp, 'claude-file');
    writeFileSync(claude, 'not a directory');
    const before = readdirSync(tmp).sort();
    expect(() => writeConversation(join(tmp, 'proj'), claude)).toThrow(
      'The Claude folder ' + resolve(claude) + ' is a file. The conversation was not written.',
    );
    expect(readdirSync(tmp).sort()).toEqual(before);
    expect(readFileSync(claude, 'utf8')).toBe('not a directory');
  });

  it('does not write through a dangling symlink at the session path', (context) => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    const id = basename(writeConversation(project, join(tmp, 'probe')));
    const dir = join(claude, 'projects', encodeProjectPath(resolve(project)));
    mkdirSync(dir, { recursive: true });
    const link = join(dir, id);
    const target = join(tmp, 'not-created');
    try {
      symlinkSync(target, link);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
      context.skip('cannot create a symlink here (' + code + ')');
    }
    expect(() => writeConversation(project, claude)).toThrow(ALREADY_EXISTS(link));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(existsSync(target)).toBe(false);
  });
});

describe('the conversation reason', () => {
  it('appears in neither the commit plan nor the sample files', () => {
    const reason = conversationReason();
    expect(reason.length).toBeGreaterThan(40);
    expect(reason).not.toContain(ALERT_QUESTION);
    for (const commit of commitPlan()) {
      expect(commit.subject).not.toContain(reason);
      expect(commit.body).not.toContain(reason);
    }
    for (const [path, text] of sampleFiles()) expect(text, path).not.toContain(reason);
  });
});

describe('the sample command', { timeout: 60_000 }, () => {
  it('without the flag, writes the sample as it does today and nothing under the Claude folder', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    mkdirSync(claude);
    const result = runSample([project], childEnv({ CLAUDE_CONFIG_DIR: claude }));
    expect(result.status, result.stderr).toBe(0);
    expect(filesIn(claude)).toEqual([]);
    expect(result.stdout).toContain(resolve(project));
    expect(result.stdout).toContain('three questions, or four with --with-conversation');
    expect(result.stdout).not.toContain(claude);
    expect(result.stdout).not.toMatch(/outside the sample folder/);
    const count = execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim();
    expect(count).toBe(String(commitPlan().length));
    for (const [path, text] of sampleFiles()) expect(readFileSync(join(project, path), 'utf8'), path).toBe(text);
  });

  it('with --with-conversation and --claude-dir, writes one file and names that path', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    const elsewhere = join(tmp, 'from-env');
    mkdirSync(elsewhere);
    const result = runSample(
      ['--with-conversation', '--claude-dir', claude, project],
      childEnv({ CLAUDE_CONFIG_DIR: elsewhere }),
    );
    expect(result.status, result.stderr).toBe(0);
    const files = filesIn(claude);
    expect(files).toHaveLength(1);
    expect(dirname(files[0])).toBe(join(claude, 'projects', encodeProjectPath(resolve(project))));
    expect(files[0].endsWith('.jsonl')).toBe(true);
    expect(filesIn(elsewhere)).toEqual([]);
    expect(result.stdout).toContain(files[0]);
    expect(result.stdout).toMatch(/outside the sample folder/);
    expect(result.stdout).toContain('--with-conversation');
    for (const [path, text] of sampleFiles()) expect(readFileSync(join(project, path), 'utf8'), path).toBe(text);
  });

  it('uses CLAUDE_CONFIG_DIR when --claude-dir is omitted', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'from-env');
    const result = runSample([project, '--with-conversation'], childEnv({ CLAUDE_CONFIG_DIR: claude }));
    expect(result.status, result.stderr).toBe(0);
    const files = filesIn(claude);
    expect(files).toHaveLength(1);
    expect(dirname(files[0])).toBe(join(claude, 'projects', encodeProjectPath(resolve(project))));
    expect(result.stdout).toContain(files[0]);
    expect(relative(claude, files[0]).startsWith('..')).toBe(false);
  });

  it('uses ~/.claude when CLAUDE_CONFIG_DIR is unset or blank', () => {
    const home = join(tmp, 'home');
    const project = join(tmp, 'sample');
    mkdirSync(home);
    const result = runSample(
      [project, '--with-conversation'],
      childEnv({ CLAUDE_CONFIG_DIR: undefined, HOME: home, USERPROFILE: home }),
    );
    expect(result.status, result.stderr).toBe(0);
    const claude = join(home, '.claude');
    const files = filesIn(claude);
    expect(files).toHaveLength(1);
    expect(dirname(files[0])).toBe(join(claude, 'projects', encodeProjectPath(resolve(project))));
    expect(result.stdout).toContain(files[0]);
    expect(relative(home, files[0]).startsWith('..')).toBe(false);

    const blankHome = join(tmp, 'blank-home');
    const blankProject = join(tmp, 'blank-sample');
    mkdirSync(blankHome);
    const blank = runSample(
      [blankProject, '--with-conversation'],
      childEnv({ CLAUDE_CONFIG_DIR: '', HOME: blankHome, USERPROFILE: blankHome }),
    );
    expect(blank.status, blank.stderr).toBe(0);
    const blankFiles = filesIn(join(blankHome, '.claude'));
    expect(blankFiles).toHaveLength(1);
    expect(blank.stdout).toContain(blankFiles[0]);
  });

  it('refuses to overwrite an existing session file and writes no sample file', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    const file = writeConversation(project, claude);
    const before = readFileSync(file);
    const result = runSample([project, '--with-conversation', '--claude-dir', claude]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(ALREADY_EXISTS(file));
    expect(existsSync(project)).toBe(false);
    expect(readFileSync(file)).toEqual(before);
    expect(filesIn(claude)).toEqual([file]);
  });

  it('still reports a non-empty target and writes no conversation', () => {
    const project = join(tmp, 'busy');
    const claude = join(tmp, 'claude');
    mkdirSync(project);
    writeFileSync(join(project, 'a.txt'), 'a');
    const result = runSample([project, '--with-conversation', '--claude-dir', claude]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/not empty/);
    expect(result.stderr).toContain(resolve(project));
    expect(existsSync(claude)).toBe(false);
    expect(existsSync(join(project, '.git'))).toBe(false);
    expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('a');
  });

  it('still reports a file target and writes no conversation', () => {
    const project = join(tmp, 'a-file');
    const claude = join(tmp, 'claude');
    writeFileSync(project, 'x');
    const result = runSample(['--with-conversation', '--claude-dir', claude, project]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/is a file/);
    expect(result.stderr).toContain(resolve(project));
    expect(existsSync(claude)).toBe(false);
    expect(readFileSync(project, 'utf8')).toBe('x');
  });

  it('an unknown flag exits with a one-line usage error and writes nothing', () => {
    expectUsageFailure(['--made-up']);
  });

  it('a missing --claude-dir value exits with a one-line usage error and writes nothing', () => {
    expectUsageFailure(['--with-conversation', '--claude-dir']);
  });

  it('a second folder exits with a one-line usage error and writes nothing', () => {
    expectUsageFailure([join(tmp, 'one'), join(tmp, 'two')]);
  });

  it('--claude-dir without the flag exits with a one-line usage error and writes nothing', () => {
    expectUsageFailure(['--claude-dir', join(tmp, 'claude')]);
  });

  it('refuses a --claude-dir that is a file and writes no sample', () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'not-a-dir');
    writeFileSync(claude, 'x');
    const result = runSample([project, '--with-conversation', '--claude-dir', claude]);
    expect(result.status).toBe(1);
    expect((result.stderr ?? '').trim()).toBe(
      'The Claude folder ' + resolve(claude) + ' is a file. The conversation was not written.',
    );
    expect(existsSync(project)).toBe(false);
    expect(readFileSync(claude, 'utf8')).toBe('x');
  });

  it('refuses a --claude-dir under a file and writes no sample', () => {
    const project = join(tmp, 'sample');
    const blocked = join(tmp, 'somefile');
    writeFileSync(blocked, 'x');
    const claude = join(blocked, 'sub');
    const result = runSample([project, '--with-conversation', '--claude-dir', claude]);
    expect(result.status).toBe(1);
    const line = (result.stderr ?? '').trim();
    expect(line).not.toMatch(/\r|\n/);
    expect(line).toContain(resolve(claude));
    expect(line).toContain('No sample was made');
    expect(existsSync(project)).toBe(false);
    expect(readFileSync(blocked, 'utf8')).toBe('x');
  });

  it('refuses a Claude folder it cannot create and makes no sample', (context) => {
    const parent = join(tmp, 'locked');
    const project = join(tmp, 'sample');
    mkdirSync(parent);
    chmodSync(parent, 0o555);
    try {
      let blocked = false;
      const probe = join(parent, 'probe');
      try {
        writeFileSync(probe, 'x');
        rmSync(probe);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        blocked = code === 'EACCES' || code === 'EPERM';
      }
      if (!blocked) context.skip('chmod does not stop a new folder here, so this check does not apply');
      const claude = join(parent, 'claude');
      const result = runSample([project, '--with-conversation', '--claude-dir', claude]);
      expect(result.status).toBe(1);
      const line = (result.stderr ?? '').trim();
      expect(line).not.toMatch(/\r|\n/);
      expect(line).toContain(resolve(claude));
      expect(line).toContain('No sample was made');
      expect(existsSync(project)).toBe(false);
    } finally {
      chmodSync(parent, 0o755);
    }
  });
});

function expectUsageFailure(args: string[]): void {
  writeFileSync(join(tmp, 'marker'), 'keep');
  const untouched = existsSync(DEFAULT_FOLDER) ? statSync(DEFAULT_FOLDER).mtimeMs : undefined;
  const result = runSample(args);
  expect(result.status).toBe(1);
  const line = (result.stderr ?? '').trim();
  expect(line).not.toMatch(/\r|\n/);
  expect(line).toMatch(/Usage:/);
  expect(readdirSync(tmp).sort()).toEqual(['marker']);
  if (untouched === undefined) expect(existsSync(DEFAULT_FOLDER)).toBe(false);
  else expect(statSync(DEFAULT_FOLDER).mtimeMs).toBe(untouched);
}

describe('Claude Code round trip', { timeout: 60_000 }, () => {
  it('includes the session and stores the reason in a message document', async () => {
    const project = join(tmp, 'sample');
    const claude = join(tmp, 'claude');
    const db = join(tmp, 'index.db');
    makeSample(project);
    const file = writeConversation(project, claude);
    const reason = conversationReason();
    const coverage = await syncProject({ git: fakeGit(), projectDir: project, dbPath: db, claudeDir: claude });
    expect(coverage.sessions.included).toBe(1);
    expect(coverage.excludedSessions).toEqual([]);
    expect(coverage.malformedLines).toBe(0);
    const store = new Store(db);
    try {
      const docs = store.docs.docsOf(file);
      expect(docs.some((doc) => doc.kind === 'message' && doc.text.includes(reason))).toBe(true);
    } finally {
      store.close();
    }
  });
});
