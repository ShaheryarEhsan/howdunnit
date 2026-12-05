import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isBuildOutputDir, isReincluded, pathSkip, WINDOW_READ_MAX } from './file-policy';
import { attrRunnerOver, linguistMarks } from './gitattributes';
import { GIT_LIST_MAX_BUFFER, runGit, SAFE_GIT, type GitRunner } from './git';
import { isInside, selfAndAncestors } from './paths';
import { pathVerdicts } from './path-policy';
import { MISSING_ON_DISK } from '../../../shared/skip-labels';

/** Folders that are never project source, whatever is beside them. Names that only sometimes are build output (`dist`, `target`, `build`...) are judged by `isBuildOutputDir`. */
export const WALK_IGNORE = new Set([
  '.git',
  'node_modules',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.idea',
  '.vs',
]);
export interface RepoFile {
  abs: string;
  /** Forward-slash path relative to the project root. */
  rel: string;
  size: number;
  mtimeMs: number;
  /** The user re-included this path (.gitattributes `-linguist-*` or a `!` pattern), so the generated and minified rules don't apply either. */
  reincluded?: boolean;
}

export const MAX_SKIP_EXAMPLES = 3;
/** Reasons whose example paths are never shown: a secret-looking path can itself be sensitive. */
const NO_EXAMPLES = new Set(['secret-path', 'secret-file']);

/** Remember a skipped path as an example for its reason: the first three in sorted order, relative paths only. */
export function addSkipExample(examples: Record<string, string[]>, reason: string, rel: string): void {
  if (NO_EXAMPLES.has(reason)) return;
  const list = examples[reason] ?? (examples[reason] = []);
  if (list.includes(rel)) return;
  list.push(rel);
  list.sort();
  if (list.length > MAX_SKIP_EXAMPLES) list.length = MAX_SKIP_EXAMPLES;
}

/**
 * A fingerprint of what decides whether a file is re-included or skipped by rule: the user's exclude globs (the `!` ones
 * too) and every .gitattributes file in the listing. When it changes, cached skips and re-includes must be re-evaluated.
 */
async function policyFingerprint(root: string, rels: string[], excludeGlobs: string[]): Promise<string> {
  const h = createHash('sha256');
  h.update(JSON.stringify([...excludeGlobs].sort()));
  for (const rel of rels.filter((r) => r === '.gitattributes' || r.endsWith('/.gitattributes')).sort()) {
    try {
      const abs = join(root, rel);
      if (!(await lstat(abs)).isFile()) continue; // git ignores a linked .gitattributes
      h.update(`\0${rel}\0`).update(await readFile(abs));
    } catch {
      // Unreadable: it contributes nothing, as it did not to git either.
    }
  }
  return h.digest('hex');
}

export const isBinary = (buf: Buffer): boolean => buf.subarray(0, 8000).includes(0);

type GlobTok = { k: 'lit'; s: string } | { k: 'star' } | { k: 'any' } | { k: 'anyslash' } | { k: 'q' };

/**
 * The same tokens `globToRegExp` would compile, with runs of `*` collapsed so `***` is one `.*`.
 * Matching walks these tokens in one pass per character. It does not use a backtracking expression.
 */
function globTokens(glob: string): GlobTok[] {
  const raw: GlobTok[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        raw.push({ k: slash ? 'anyslash' : 'any' });
        i += slash ? 2 : 1;
      } else raw.push({ k: 'star' });
    } else if (c === '?') raw.push({ k: 'q' });
    else {
      const last = raw[raw.length - 1];
      if (last?.k === 'lit') last.s += c;
      else raw.push({ k: 'lit', s: c });
    }
  }
  const out: GlobTok[] = [];
  for (const tok of raw) {
    const prev = out[out.length - 1];
    if (tok.k === 'star' && (prev?.k === 'star' || prev?.k === 'any')) continue;
    if (tok.k === 'any' && prev?.k === 'any') continue;
    if (tok.k === 'any' && prev?.k === 'star') {
      out[out.length - 1] = tok;
      continue;
    }
    out.push(tok);
  }
  return out;
}

/**
 * Whether `glob` matches the whole of `text`, case-insensitively, with the same meaning as `globToRegExp`.
 * A single star stays inside one path segment. Two stars cross a slash. Two stars and a slash are optional.
 * A question mark is one character that is not a slash.
 */
export function globMatches(glob: string, text: string): boolean {
  const tokens = globTokens(glob);
  const s = text.toLowerCase();
  const n = s.length;
  let reach = new Uint8Array(n + 1);
  reach[0] = 1;
  for (const tok of tokens) {
    const next = new Uint8Array(n + 1);
    if (tok.k === 'lit') {
      const lit = tok.s.toLowerCase();
      const len = lit.length;
      for (let j = 0; j + len <= n; j++) if (reach[j] === 1 && s.slice(j, j + len) === lit) next[j + len] = 1;
    } else if (tok.k === 'q') {
      for (let j = 0; j < n; j++) if (reach[j] === 1 && s[j] !== '/') next[j + 1] = 1;
    } else if (tok.k === 'star') {
      for (let j = 0; j <= n; j++) {
        if (reach[j] !== 1) continue;
        next[j] = 1;
        for (let k = j; k < n && s[k] !== '/'; k++) next[k + 1] = 1;
      }
    } else if (tok.k === 'any') {
      let seen = false;
      for (let j = 0; j <= n; j++) {
        if (reach[j] === 1) seen = true;
        if (seen) next[j] = 1;
      }
    } else {
      for (let j = 0; j <= n; j++) if (reach[j] === 1) next[j] = 1;
      for (let j = 0; j <= n; j++) {
        if (reach[j] !== 1) continue;
        for (let k = j; k < n; k++) if (s[k] === '/') next[k + 1] = 1;
      }
    }
    reach = next;
  }
  return reach[n] === 1;
}

export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

/** The files git lists for the folder, or why it could not list them. */
async function gitList(root: string, git: GitRunner): Promise<{ rels: string[] } | { error: string }> {
  try {
    const { stdout } = await git(
      'git',
      [...SAFE_GIT, '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {
        maxBuffer: GIT_LIST_MAX_BUFFER,
      },
    );
    return { rels: [...new Set(stdout.split('\0').filter(Boolean))] };
  } catch (err) {
    const e = err as { stderr?: string; code?: string; message?: string };
    return { error: e.stderr?.trim().split(/\r?\n/)[0] || e.code || e.message || 'unknown error' };
  }
}

/** True when nothing exists at `abs`: the error was "no such file" and not even a link is there. */
async function isMissing(abs: string, err: unknown): Promise<boolean> {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false;
  return lstat(abs).then(
    () => false,
    () => true,
  );
}

const insideGitRepo = (root: string): boolean => selfAndAncestors(root).some((d) => existsSync(join(d, '.git')));

/** Files under a folder that isn't a git repo. A subfolder with its own .git is a separate project: listed as "<dir>/". */
async function walk(root: string, dir = root, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const names = entries.map((e) => e.name);
  for (const e of entries) {
    if (WALK_IGNORE.has(e.name) || (e.isDirectory() && isBuildOutputDir(e.name, names))) continue;
    const p = join(dir, e.name);
    const rel = relative(root, p).split('\\').join('/');
    if (e.isDirectory()) {
      if (existsSync(join(p, '.git'))) out.push(`${rel}/`);
      else await walk(root, p, out); // links to folders are not followed
    } else if (e.isFile() || e.isSymbolicLink()) out.push(rel);
  }
  return out;
}

/**
 * Whether a link may be read through its target, as far as the listing goes. With a git listing (`listed`, the paths git
 * lists) the target must be one of them, so a link cannot reach `.git`, a git-ignored file or anything else git leaves out.
 * With no listing (a folder walked without git) the target's path must not pass through a folder the walk ignores.
 */
export function linkTargetSkip(
  targetRel: string,
  listed: ReadonlySet<string> | undefined,
): 'link-target-unlisted' | 'link-target-ignored' | null {
  if (listed) return listed.has(targetRel) ? null : 'link-target-unlisted';
  return targetRel.split('/').some((part) => WALK_IGNORE.has(part)) ? 'link-target-ignored' : null;
}

/** Whether the user's exclude globs cover a path (a glob also covers everything under a folder it names; `!` patterns are not applied). */
export function userExcluder(excludeGlobs: string[]): (rel: string) => boolean {
  const user = excludeGlobs.filter((g) => !g.startsWith('!')).map((g) => g.replace(/\/+$/, ''));
  return (rel) => {
    const parts = rel.split('/');
    return parts.some((_, i) => user.some((glob) => globMatches(glob, parts.slice(0, i + 1).join('/'))));
  };
}

/** The project's working tree: tracked and new files (git rules), minus secrets, huge files, user exclusions and anything that resolves outside the project. */
export async function listRepoFiles(
  root: string,
  excludeGlobs: string[] = [],
  /** How git is run; the real git unless a test answers the calls itself. */
  git: GitRunner = runGit,
): Promise<{
  files: RepoFile[];
  skipped: Record<string, number>;
  skippedExamples: Record<string, string[]>;
  tooLarge: string[];
  /** See policyFingerprint. */
  policy: string;
  problem?: string;
}> {
  const rootReal = await realpath(root);
  const listed = await gitList(root, git);
  let rels: string[];
  if ('rels' in listed) rels = listed.rels;
  else if (insideGitRepo(root)) {
    // Walking would pull in what git ignores (local settings, private notes): index no code and say why.
    return {
      files: [],
      skipped: {},
      skippedExamples: {},
      tooLarge: [],
      policy: '',
      problem: `git could not read this repo (${listed.error})`,
    };
  } else rels = await walk(root); // not a git repo
  // A glob also excludes everything under a folder it names: "private" and "private/" cover private/notes.md.
  // A "!" pattern re-includes a path that the type rules would skip; it never re-includes a secret.
  const toRegExp = (g: string): RegExp => globToRegExp(g.replace(/\/+$/, ''));
  const reincludes = excludeGlobs.filter((g) => g.startsWith('!') && g.length > 1).map((g) => toRegExp(g.slice(1)));
  const excluded = userExcluder(excludeGlobs);
  const files: RepoFile[] = [];
  const tooLarge: string[] = [];
  const skipped: Record<string, number> = {};
  const skippedExamples: Record<string, string[]> = {};
  // A folder with a build-output name is output when its parent holds a manifest of an ecosystem that builds there. The project's own ignore
  // rules are already applied by the git listing, and a file git tracks in a folder its rules ignore is source (the project put it there).
  const filesIn = new Map<string, string[]>();
  for (const rel of rels) {
    const parts = rel.split('/');
    const dir = parts.slice(0, -1).join('/');
    (filesIn.get(dir) ?? filesIn.set(dir, []).get(dir))?.push(parts[parts.length - 1]);
  }
  const byManifest = (dir: string): boolean => {
    const cut = dir.lastIndexOf('/');
    return isBuildOutputDir(dir.slice(cut + 1), filesIn.get(cut < 0 ? '' : dir.slice(0, cut)) ?? []);
  };
  let current = '';
  const skip = (why: string): void => {
    skipped[why] = (skipped[why] ?? 0) + 1;
    addSkipExample(skippedExamples, why, current);
  };
  // A path is stored, searched and (in the project map) sent: one that holds a credential is left out whole, not stored redacted.
  const verdicts = await pathVerdicts(rels, excluded);
  const { marks, reincluded } =
    'rels' in listed
      ? await linguistMarks(root, rels, attrRunnerOver(git))
      : { marks: new Map<string, 'generated' | 'vendored'>(), reincluded: new Set<string>() };
  /** Why the path rules skip a path (type rules, marks, documentation), or null. */
  const policyReason = (p: string): string | null => {
    // Order: documentation first, then .gitattributes marks, then the path rules.
    let policy = pathSkip(p, byManifest);
    if (policy !== 'documentation') {
      // -linguist-vendored / -linguist-generated re-includes a file the path rules would skip.
      policy = marks.get(p) ?? (reincluded.has(p) ? null : policy);
    }
    // Documentation is never re-included, not even by a `!` pattern: prose docs are not used.
    return policy && (policy === 'documentation' || !isReincluded(p, reincludes)) ? policy : null;
  };
  // git lists a nested repository or submodule as "dir/": a target is spelled without the slash.
  const listedSet = 'rels' in listed ? new Set(rels.map((r) => r.replace(/\/$/, ''))) : undefined;
  for (const [i, rel] of rels.entries()) {
    current = rel;
    if (verdicts[i] !== 'ok') {
      skip(verdicts[i]);
      continue;
    }
    const policy = policyReason(rel);
    if (policy) {
      skip(policy);
      continue;
    }
    const abs = join(root, rel);
    try {
      const real = await realpath(abs);
      if (!isInside(real, rootReal)) {
        skip('link-outside-project');
        continue;
      }
      // A link is read through its target, so the target's own path gets every check the link's path got: a link with an innocent name
      // must not reach a secret, an excluded or a skipped file. A target path that cannot be told from the root is skipped.
      const targetRel = relative(rootReal, real).split(sep).join('/');
      if (targetRel === '' || /^\.\.(\/|$)/.test(targetRel) || isAbsolute(targetRel)) {
        skip('link-outside-project');
        continue;
      }
      if (targetRel !== rel) {
        const notListed = linkTargetSkip(targetRel, listedSet);
        if (notListed) {
          skip(notListed);
          continue;
        }
        const [verdict] = await pathVerdicts([targetRel], excluded);
        const targetPolicy = verdict === 'ok' ? policyReason(targetRel) : verdict;
        if (targetPolicy) {
          skip(targetPolicy);
          continue;
        }
      }
      const s = await stat(abs);
      if (!s.isFile()) {
        if (s.isDirectory()) skip('nested-repo'); // git lists a nested repository or submodule as a folder
        continue;
      }
      if (s.size > WINDOW_READ_MAX) {
        skip('too-large');
        tooLarge.push(rel);
        continue;
      }
      files.push({
        abs,
        rel,
        size: s.size,
        mtimeMs: s.mtimeMs,
        ...(reincluded.has(rel) || isReincluded(rel, reincludes) ? { reincluded: true } : {}),
      });
    } catch (err) {
      // git lists the file but nothing is there: told apart from a file that cannot be read. Why it is gone is not known.
      // A link whose target is gone still exists as a link, so it is not counted missing. A folder that git did not list is only walked, so nothing in it can be missing.
      skip('rels' in listed && (await isMissing(abs, err)) ? MISSING_ON_DISK : 'unreadable');
    }
  }
  return { files, skipped, skippedExamples, tooLarge, policy: await policyFingerprint(root, rels, excludeGlobs) };
}
