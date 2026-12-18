import { posix, win32 } from 'node:path';
import { isAbsoluteProjectPath as absoluteProjectPath } from '../../../shared/path-rules';

/** How one operating system compares, names and accepts project paths. */
export interface PathRules {
  readonly name: 'win32' | 'posix';
  key(p: string): string;
  isInside(p: string, root: string): boolean;
  selfAndAncestors(p: string): string[];
  leafName(p: string): string;
  isAbsoluteProjectPath(p: string): boolean;
  rebaseProfile(cwd: string, root: string): string | undefined;
}

// The win32 helpers are the comparison this app used on every OS. Their results are the Windows project ids.
function win32Clean(p: string): string {
  const s = win32.normalize(p.replace(/^\\\\\?\\/, ''));
  return s.length > 3 ? s.replace(/\\+$/, '') : s;
}

function posixClean(p: string): string {
  const s = posix.normalize(p);
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

function inside(key: (p: string) => string, sep: string, p: string, root: string): boolean {
  const a = key(p);
  const r = key(root);
  return a === r || a.startsWith(r.endsWith(sep) ? r : `${r}${sep}`);
}

function ancestors(clean: (p: string) => string, dirname: (p: string) => string, p: string): string[] {
  const out: string[] = [];
  let cur = clean(p);
  for (;;) {
    out.push(cur);
    const parent = dirname(cur);
    if (parent === cur) return out;
    cur = parent;
  }
}

function win32Key(p: string): string {
  return win32Clean(p).toLowerCase();
}

export const win32Rules: PathRules = {
  name: 'win32',
  key: win32Key,
  isInside: (p, root) => inside(win32Key, '\\', p, root),
  selfAndAncestors: (p) => ancestors(win32Clean, win32.dirname, p),
  leafName: (p) => win32.basename(win32Clean(p)).toLowerCase(),
  isAbsoluteProjectPath: (p) => absoluteProjectPath(p, 'win32'),
  rebaseProfile(cwd, root) {
    const c = win32Clean(cwd).split('\\');
    const r = win32Clean(root).split('\\');
    const profile = (segs: string[]): boolean =>
      segs.length > 3 && /^[a-z]:$/i.test(segs[0]) && segs[1].toLowerCase() === 'users';
    if (!profile(c) || !profile(r)) return undefined;
    if (c[0].toLowerCase() !== r[0].toLowerCase() || c.length < r.length) return undefined;
    for (let i = 3; i < r.length; i++) if (c[i].toLowerCase() !== r[i].toLowerCase()) return undefined;
    return [win32Clean(root), ...c.slice(r.length)].join('\\');
  },
};

// POSIX paths keep their case. On a case-insensitive APFS volume a session recorded with different capitals is left
// out, which fails safe. Folding case on darwin would merge folders that are distinct on a case-sensitive APFS volume
// and would change the project ids already stored on macOS.
export const posixRules: PathRules = {
  name: 'posix',
  key: posixClean,
  isInside: (p, root) => inside(posixClean, '/', p, root),
  selfAndAncestors: (p) => ancestors(posixClean, posix.dirname, p),
  leafName: (p) => posix.basename(posixClean(p)),
  isAbsoluteProjectPath: (p) => absoluteProjectPath(p, 'posix'),
  rebaseProfile: () => undefined,
};

/** Win32 keeps today's rules. Every other system uses the case-sensitive POSIX rules. */
export function rulesFor(platform: NodeJS.Platform): PathRules {
  return platform === 'win32' ? win32Rules : posixRules;
}

/** A drive path or a UNC path. A slash path, including Git Bash `/c/...`, is not this shape. */
export function isWin32Shaped(p: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\[^\\]|\/\/[^/])/.test(p);
}
