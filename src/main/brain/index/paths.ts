import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import { isWin32Shaped, rulesFor, type PathRules, posixRules, win32Rules } from './path-rules';

export { isWin32Shaped, posixRules, rulesFor, win32Rules } from './path-rules';
export type { PathRules } from './path-rules';

// Compared with the rules for this process. Win32 stays case-insensitive, so existing Windows project ids do not
// change. POSIX keeps case and uses `/`. That fails safe on case-insensitive APFS: a session recorded with different
// capitals is left out. Folding case on darwin would conflate folders that are distinct on a case-sensitive APFS
// volume and would change project ids already stored on macOS. A Windows-shaped string keeps the win32 rules on every
// host: the tests run those strings on Linux, and a session recorded on Windows is not read there. Tests call a rule
// set directly, and pass one into projectId, so both run on every OS.

function active(): PathRules {
  return rulesFor(process.platform);
}

/** Win32 on Windows, and for a drive or UNC string on any host. Every other string uses the host's rules. */
function rulesForString(p: string): PathRules {
  if (process.platform === 'win32' || isWin32Shaped(p)) return win32Rules;
  return posixRules;
}

/** Comparable key for a path under this process's rules, or win32 rules when the string is a drive or UNC path. */
export function pathKey(p: string): string {
  return rulesForString(p).key(p);
}

/** A `/...` path that is not a UNC path. Cursor records these on macOS and Linux, and the case is part of the folder. */
function isPosixAbsolute(p: string): boolean {
  return p.startsWith('/') && !isWin32Shaped(p);
}

/** True when `p` is `root` or inside it. A sibling that only shares a prefix is not inside. */
export function isInside(p: string, root: string): boolean {
  // A POSIX address keeps its case on Windows too. On Windows both rule sets must agree, so a
  // backslash segment cannot be inside under POSIX and outside under win32.
  if (isPosixAbsolute(p) && isPosixAbsolute(root))
    return posixRules.isInside(p, root) && (process.platform !== 'win32' || win32Rules.isInside(p, root));
  if (process.platform !== 'win32' && isWin32Shaped(p) !== isWin32Shaped(root)) return false;
  return rulesForString(root).isInside(p, root);
}

/** Claude Code's history-folder name for a path: every non-alphanumeric character becomes '-'. */
export function encodeProjectPath(p: string): string {
  return p.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * `cwd` as it would be under `root`'s Windows profile, when the two are the same path but for the profile name right
 * after the Users folder (`C:\Users\<name>\...`): `cwd` is `root` or a subfolder of it, with the identical remainder.
 * Undefined for anything else, including a root that is not below a profile folder or is a profile folder itself.
 * POSIX has no profile folder to rewrite, so it returns undefined.
 */
export function rebaseProfile(cwd: string, root: string): string | undefined {
  if (process.platform === 'win32' || (isWin32Shaped(cwd) && isWin32Shaped(root)))
    return win32Rules.rebaseProfile(cwd, root);
  return posixRules.rebaseProfile(cwd, root);
}

/** `p` and its ancestors, closest first, up to the drive root or the filesystem root. */
export function selfAndAncestors(p: string): string[] {
  return rulesForString(p).selfAndAncestors(p);
}

/** Last path segment. Win32 folds case. POSIX keeps it. */
export function leafName(p: string): string {
  return rulesForString(p).leafName(p);
}

/**
 * A project's identity: 16 hex characters of the SHA-1 of its absolute, comparable path. The app and `npm run brain` both name a
 * project's index file with it, so a folder given as "." or with a trailing slash is the same project as its full path.
 * Win32 hashes the lower-case path, which is what existing Windows projects were named with. POSIX hashes the path with its case kept.
 */
export function projectId(dir: string, rules: PathRules = active()): string {
  // A rooted Windows path with no drive (`\work\app`) would hash alike on every drive; only a drive path or a UNC path is complete as typed.
  const full =
    rules.name === 'win32'
      ? /^[A-Za-z]:[\\/]|^[\\/]{2}/.test(dir)
        ? dir
        : win32.resolve(dir)
      : posix.isAbsolute(dir)
        ? dir
        : posix.resolve(dir);
  return createHash('sha1').update(rules.key(full)).digest('hex').slice(0, 16);
}

/**
 * Where Electron keeps this app's userData. The folder is the app name under appData:
 * `%APPDATA%` on Windows, `~/Library/Application Support` on macOS, `$XDG_CONFIG_HOME` or `~/.config` on Linux.
 * The name is the one in package.json. `productName` is the same word, and Electron prefers that when it differs.
 */
export interface IndexLocation {
  platform: NodeJS.Platform;
  home: string;
  env: { APPDATA?: string; XDG_CONFIG_HOME?: string };
}

const APP_DIRECTORY = 'howdunnit';

export function userDataDir(location: IndexLocation): string {
  if (location.platform === 'win32') {
    const base = location.env.APPDATA || win32.join(location.home, 'AppData', 'Roaming');
    return win32.join(base, APP_DIRECTORY);
  }
  if (location.platform === 'darwin') {
    return posix.join(location.home, 'Library', 'Application Support', APP_DIRECTORY);
  }
  const base = location.env.XDG_CONFIG_HOME || posix.join(location.home, '.config');
  return posix.join(base, APP_DIRECTORY);
}

function currentLocation(): IndexLocation {
  return {
    platform: process.platform,
    home: homedir(),
    env: { APPDATA: process.env.APPDATA, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME },
  };
}

/** Default index file: `<userData>/projects/<id>.db`, the same folder the app uses for an index. */
export function defaultIndexPath(projectDir: string, location: IndexLocation = currentLocation()): string {
  const rules = rulesFor(location.platform);
  const id = projectId(projectDir, rules);
  const path = location.platform === 'win32' ? win32 : posix;
  return path.join(userDataDir(location), 'projects', `${id}.db`);
}
