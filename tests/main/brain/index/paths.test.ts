import { createHash } from 'node:crypto';
import { posix, resolve, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pathApi from '../../../../src/main/brain/index/paths';
import {
  defaultIndexPath,
  encodeProjectPath,
  isInside,
  pathKey,
  projectId,
  selfAndAncestors,
} from '../../../../src/main/brain/index/paths';
import { chunkText } from '../../../../src/main/brain/index/text';

describe('projectId', () => {
  it.skipIf(process.platform !== 'win32')(
    'keeps the ids of existing projects: the SHA-1 of the comparable absolute path, 16 hex characters',
    () => {
      expect(projectId('C:\\Work\\Example')).toBe(
        createHash('sha1').update('c:\\work\\example').digest('hex').slice(0, 16),
      );
    },
  );
  it.skipIf(process.platform !== 'win32')('the CLI and the app agree on . and on a trailing slash', () => {
    expect(projectId('.')).toBe(projectId(resolve('.')));
    expect(projectId('C:\\Work\\Example\\')).toBe(projectId('c:/work/example'));
  });
  it('names the default index file with the same id', () => {
    expect(defaultIndexPath('.').endsWith(`${projectId(resolve('.'))}.db`)).toBe(true);
  });
  it('tells two folders apart', () => {
    expect(projectId('C:\\Work\\Example')).not.toBe(projectId('C:\\Work\\Example2'));
  });
  it.skipIf(process.platform !== 'win32')(
    'a rooted path with no drive gets the current drive, as resolve gives it',
    () => {
      expect(projectId('\\work\\app')).toBe(projectId(resolve('\\work\\app')));
      expect(projectId('\\work\\app')).not.toBe(createHash('sha1').update('\\work\\app').digest('hex').slice(0, 16));
    },
  );
  it.skipIf(process.platform !== 'win32')('a drive path and a UNC path are taken as typed', () => {
    expect(projectId('E:\\work\\app')).toBe(createHash('sha1').update('e:\\work\\app').digest('hex').slice(0, 16));
    expect(projectId('\\\\server\\share\\app')).toBe(projectId('//server/share/app'));
  });
});

describe('pathKey / isInside (Windows rules)', () => {
  it.skipIf(process.platform !== 'win32')(
    'treats casing, slash style and trailing separators as the same folder',
    () => {
      expect(pathKey('C:/Users/Dev/Example App/')).toBe(pathKey('c:\\users\\dev\\example app'));
    },
  );

  it.skipIf(process.platform !== 'win32')('accepts the folder itself and anything below it', () => {
    expect(isInside('c:\\Work\\EXAMPLE', 'C:\\work\\example')).toBe(true);
    expect(isInside('C:\\work\\example\\scripts\\research\\.cache', 'C:\\work\\example')).toBe(true);
  });

  it('does not treat a UNC path as inside a slash root', () => {
    expect(isInside('//server/share/a', '/server/share')).toBe(false);
    expect(isInside('/work/example/src', 'C:\\work\\example')).toBe(false);
  });

  it('keeps the case of a POSIX absolute folder on every system', () => {
    expect(isInside('/a/app/src', '/a/app')).toBe(true);
    expect(isInside('/a/app2', '/a/app')).toBe(false);
    expect(isInside('/a/App', '/a/app')).toBe(false);
  });

  it('treats a backslash segment as a file name except on Windows', () => {
    expect(isInside('/a/app/..\\other', '/a/app')).toBe(process.platform !== 'win32');
  });

  it('on Windows counts a POSIX folder as inside only when both rule sets agree', () => {
    const previous = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      expect(isInside('/a/app/src', '/a/app')).toBe(true);
      expect(isInside('/a/app2', '/a/app')).toBe(false);
      expect(isInside('/a/App', '/a/app')).toBe(false);
      expect(isInside('/a/app/..\\other', '/a/app')).toBe(false);
    } finally {
      Object.defineProperty(process, 'platform', { value: previous });
    }
  });

  it('rejects siblings sharing a name prefix, parent folders and other drives', () => {
    expect(isInside('C:\\work\\example2', 'C:\\work\\example')).toBe(false);
    expect(isInside('C:\\work\\example-old', 'C:\\work\\example')).toBe(false);
    expect(isInside('C:\\work', 'C:\\work\\example')).toBe(false);
    expect(isInside('D:\\work\\example', 'C:\\work\\example')).toBe(false);
  });

  it.skipIf(process.platform !== 'win32')('handles spaces, mixed separators and the long-path prefix', () => {
    expect(
      isInside('\\\\?\\C:\\Users\\Dev\\OneDrive - Example Inc\\App\\src', 'C:/Users/dev/OneDrive - Example Inc/App'),
    ).toBe(true);
  });
});

describe('encodeProjectPath', () => {
  it('matches how Claude Code names history folders', () => {
    expect(encodeProjectPath('C:\\Users\\dev\\OneDrive - Example Inc\\App')).toBe(
      'C--Users-dev-OneDrive---Example-Inc-App',
    );
  });
});

describe('selfAndAncestors', () => {
  it.skipIf(process.platform !== 'win32')('walks up to the drive root', () => {
    expect(selfAndAncestors('C:\\a\\b\\')).toEqual(['C:\\a\\b', 'C:\\a', 'C:\\']);
  });
});

describe.skipIf(process.platform === 'win32')('posix defaults on this system', () => {
  it('keeps the case of a project id', () => {
    const id = createHash('sha1').update('/home/someone/project-A').digest('hex').slice(0, 16);
    expect(projectId('/home/someone/project-A')).toBe(id);
    expect(projectId('/home/someone/project-A')).not.toBe(projectId('/home/someone/project-a'));
  });
  it('agrees on . and on a trailing slash', () => {
    expect(projectId('.')).toBe(projectId(resolve('.')));
    expect(projectId('/home/someone/project-A/')).toBe(projectId('/home/someone/project-A'));
  });
  it('takes a slash path as typed', () => {
    expect(projectId('/home/someone/project-A')).toBe(
      createHash('sha1').update('/home/someone/project-A').digest('hex').slice(0, 16),
    );
    expect(projectId('E:\\work\\app')).not.toBe(projectId('/home/someone/project-A'));
  });
  it('does not fold case or treat a backslash as a separator', () => {
    expect(pathKey('/Home/someone/Project-A/')).toBe('/Home/someone/Project-A');
    expect(pathKey('/Home/someone/Project-A/')).not.toBe(pathKey('/home/someone/project-a'));
  });
  it('accepts the folder itself and anything below it', () => {
    expect(isInside('/home/someone/project-A/src', '/home/someone/project-A')).toBe(true);
    expect(isInside('/home/someone/project-A', '/home/someone/project-A')).toBe(true);
    expect(isInside('/home/someone/project-A2', '/home/someone/project-A')).toBe(false);
  });
  it('handles a space and a long path', () => {
    expect(isInside('/home/someone/my app/src', '/home/someone/my app')).toBe(true);
    const long = '/home/someone/' + 'n'.repeat(200);
    expect(isInside(`${long}/src`, long)).toBe(true);
  });
  it('walks up to the filesystem root', () => {
    expect(selfAndAncestors('/a/b/')).toEqual(['/a/b', '/a', '/']);
  });
});

describe('chunkText', () => {
  it('keeps short text whole and splits long text at paragraph breaks', () => {
    expect(chunkText('one\n\ntwo', 2000)).toEqual(['one\n\ntwo']);
    const parts = chunkText(['a'.repeat(15), 'b'.repeat(15), 'c'.repeat(15)].join('\n\n'), 20);
    expect(parts).toEqual(['a'.repeat(15), 'b'.repeat(15), 'c'.repeat(15)]);
    expect(chunkText('x'.repeat(45), 20)).toEqual(['x'.repeat(20), 'x'.repeat(20), 'x'.repeat(5)]);
  });

  it('cuts a long paragraph at line breaks or spaces, never inside a word', () => {
    const words = Array.from({ length: 300 }, (_, i) => `Manager-of-vendor-${i}`).join(' ');
    const byWord = chunkText(words, 100);
    expect(byWord.every((c) => c.length <= 100)).toBe(true);
    expect(byWord.join(' ')).toBe(words);
    const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i).padStart(2, '0')} ${'z'.repeat(22)}`).join(
      '\n',
    );
    expect(chunkText(lines, 100).every((c) => c.split('\n').every((l) => /^line \d\d z{22}$/.test(l)))).toBe(true);
  });

  it('refuses a budget below one instead of looping forever', () => {
    for (const max of [0, -5, Number.NaN])
      expect(() => chunkText('a long paragraph', max), String(max)).toThrow(RangeError);
  });
});

type RuleName = 'win32' | 'posix';
interface RuleSet {
  readonly name: 'win32' | 'posix';
  key(p: string): string;
  isInside(p: string, root: string): boolean;
  selfAndAncestors(p: string): string[];
  leafName(p: string): string;
  isAbsoluteProjectPath(p: string): boolean;
  rebaseProfile(cwd: string, root: string): string | undefined;
}
const MISSING = 'missing';
function ruleSet(name: RuleName): RuleSet | undefined {
  const api = pathApi as typeof pathApi & { rulesFor?: (platform: NodeJS.Platform) => RuleSet };
  return api.rulesFor?.(name === 'win32' ? 'win32' : 'linux');
}
// The exports follow process.platform and keep their one-path signatures (`map(pathKey)` passes an index).
// The tables call the rule set itself, so win32 and posix both run on every OS.
const keyFor = (p: string, name: RuleName): string => ruleSet(name)?.key(p) ?? pathApi.pathKey(p);
const inside = (p: string, root: string, name: RuleName): boolean =>
  ruleSet(name)?.isInside(p, root) ?? pathApi.isInside(p, root);
const ancestors = (p: string, name: RuleName): string[] =>
  ruleSet(name)?.selfAndAncestors(p) ?? pathApi.selfAndAncestors(p);
const leaf = (p: string, name: RuleName): string => ruleSet(name)?.leafName(p) ?? pathApi.leafName(p);
const idFor = (dir: string, name: RuleName): string => {
  const rules = ruleSet(name);
  return rules ? pathApi.projectId(dir, rules) : pathApi.projectId(dir);
};
function absolute(p: string, name: RuleName): boolean | typeof MISSING {
  const rules = ruleSet(name);
  return rules ? rules.isAbsoluteProjectPath(p) : MISSING;
}
function rebase(cwd: string, root: string, name: RuleName): string | undefined | typeof MISSING {
  const rules = ruleSet(name);
  if (!rules) return name === 'posix' ? MISSING : pathApi.rebaseProfile(cwd, root);
  return rules.rebaseProfile(cwd, root);
}
const sha16 = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 16);
const NUL = String.fromCharCode(0);

describe('win32 path rules', () => {
  it('folds case, mixed separators, a trailing separator and a space into one key', () => {
    expect(keyFor('C:/Users/someone/project-A/', 'win32')).toBe('c:\\users\\someone\\project-a');
    expect(keyFor('C:/a\\b', 'win32')).toBe(keyFor('c:\\a\\b', 'win32'));
    expect(keyFor('C:\\work\\my app', 'win32')).toBe('c:\\work\\my app');
    expect(keyFor('', 'win32')).toBe('.');
    expect(keyFor('C:\\', 'win32')).toBe('c:\\');
  });

  it('accepts a folder, a child and the drive root, and rejects a prefix sibling', () => {
    expect(inside('C:\\work\\example\\src', 'C:\\work\\example', 'win32')).toBe(true);
    expect(inside('C:\\work\\example', 'c:/work/example', 'win32')).toBe(true);
    expect(inside('C:\\work\\example2', 'C:\\work\\example', 'win32')).toBe(false);
    expect(inside('C:\\Windows\\System', 'C:\\', 'win32')).toBe(true);
    expect(
      inside(
        '\\\\?\\C:\\Users\\Dev\\OneDrive - Example Inc\\App\\src',
        'C:/Users/dev/OneDrive - Example Inc/App',
        'win32',
      ),
    ).toBe(true);
  });

  it('walks to the drive root and lower-cases the leaf', () => {
    expect(ancestors('C:\\a\\b\\', 'win32')).toEqual(['C:\\a\\b', 'C:\\a', 'C:\\']);
    expect(ancestors('C:\\', 'win32')).toEqual(['C:\\']);
    expect(leaf('C:\\Work\\Example', 'win32')).toBe('example');
  });

  it('hashes the lower-case comparable path, including the id Windows projects already have', () => {
    expect(idFor('C:\\Work\\Example', 'win32')).toBe(sha16('c:\\work\\example'));
    expect(idFor('C:\\Work\\Example\\', 'win32')).toBe(idFor('c:/work/example', 'win32'));
    expect(idFor('E:\\work\\app', 'win32')).toBe(sha16('e:\\work\\app'));
    expect(idFor('\\\\server\\share\\app', 'win32')).toBe(idFor('//server/share/app', 'win32'));
  });

  it('rewrites a path only when it is the same folder under another Windows profile', () => {
    expect(rebase('C:\\Users\\other\\app\\src', 'C:\\Users\\me\\app', 'win32')).toBe('C:\\Users\\me\\app\\src');
    expect(rebase('/home/x/app', '/home/y/app', 'win32')).toBeUndefined();
  });

  it('accepts a drive or UNC path and refuses a posix path, a device path and the other invalid shapes', () => {
    expect(absolute('C:\\work\\example', 'win32')).toBe(true);
    expect(absolute('D:/x', 'win32')).toBe(true);
    expect(absolute('\\\\server\\share\\repo', 'win32')).toBe(true);
    for (const bad of [
      '/home/me/app',
      '/unix/abs',
      'rel/dir',
      '..\\x',
      'C:\\work\\..\\other',
      'C:relative',
      '\\work\\app',
      '',
      'C:\\work\\example' + NUL,
      '\\\\?\\C:\\x',
      '\\\\.\\pipe\\x',
      'C:\\' + 'a'.repeat(1022),
    ]) {
      expect(absolute(bad, 'win32'), JSON.stringify(bad)).toBe(false);
    }
    expect(absolute('C:\\' + 'a'.repeat(1021), 'win32')).toBe(true);
  });
});

describe('posix path rules', () => {
  it('keeps case apart in the key and the project id', () => {
    expect(keyFor('/a/Proj', 'posix')).toBe('/a/Proj');
    expect(keyFor('/a/proj', 'posix')).toBe('/a/proj');
    expect(keyFor('/a/Proj', 'posix')).not.toBe(keyFor('/a/proj', 'posix'));
    expect(idFor('/a/Proj', 'posix')).toBe(sha16('/a/Proj'));
    expect(idFor('/a/proj', 'posix')).toBe(sha16('/a/proj'));
    expect(idFor('/a/Proj', 'posix')).not.toBe(idFor('/a/proj', 'posix'));
  });

  it('treats a trailing separator, repeated separators and a dot segment as the same folder', () => {
    expect(keyFor('/a/b/', 'posix')).toBe('/a/b');
    expect(keyFor('/a//b', 'posix')).toBe('/a/b');
    expect(keyFor('/a/./b', 'posix')).toBe('/a/b');
    expect(keyFor('/a/b///', 'posix')).toBe('/a/b');
  });

  it('keeps a space, a non-ASCII name and a long path, and normalises the root', () => {
    expect(keyFor('/home/someone/my app', 'posix')).toBe('/home/someone/my app');
    expect(keyFor('/a/\u00c9', 'posix')).toBe('/a/\u00c9');
    expect(keyFor('/a/\u00c9', 'posix')).not.toBe(keyFor('/a/\u00e9', 'posix'));
    const long = '/home/someone/' + 'n'.repeat(500);
    expect(keyFor(long, 'posix')).toBe(long);
    expect(keyFor('/', 'posix')).toBe('/');
    expect(keyFor('', 'posix')).toBe('.');
    expect(keyFor('/a/b\\c', 'posix')).toBe('/a/b\\c');
  });

  it('accepts the folder and its children, not a prefix sibling, and everything under the root', () => {
    expect(inside('/a/app/src', '/a/app', 'posix')).toBe(true);
    expect(inside('/a/app2', '/a/app', 'posix')).toBe(false);
    expect(inside('/a/app', '/a/app', 'posix')).toBe(true);
    expect(inside('/x', '/', 'posix')).toBe(true);
    expect(inside('/a/App/src', '/a/app', 'posix')).toBe(false);
  });

  it('walks to the filesystem root and keeps the leaf case', () => {
    expect(ancestors('/a/b/c', 'posix')).toEqual(['/a/b/c', '/a/b', '/a', '/']);
    expect(ancestors('/a/b/', 'posix')).toEqual(['/a/b', '/a', '/']);
    expect(ancestors('/', 'posix')).toEqual(['/']);
    expect(leaf('/a/B', 'posix')).toBe('B');
    expect(leaf('/a/B/', 'posix')).toBe('B');
  });

  it('returns nothing from rebaseProfile, for a home path, a Users path and a Windows profile pair', () => {
    expect(rebase('/home/x/app', '/home/y/app', 'posix')).toBeUndefined();
    expect(rebase('/Users/x/app', '/Users/y/app', 'posix')).toBeUndefined();
    expect(rebase('/home/x/app', '/home/x/app', 'posix')).toBeUndefined();
    expect(rebase('C:\\Users\\other\\app\\src', 'C:\\Users\\me\\app', 'posix')).toBeUndefined();
  });

  it('accepts a slash-absolute path and refuses a drive path and the other invalid shapes', () => {
    expect(absolute('/home/me/app', 'posix')).toBe(true);
    expect(absolute('/Users/someone/project-A', 'posix')).toBe(true);
    expect(absolute('/home/someone/my app', 'posix')).toBe(true);
    expect(absolute('/' + 'p'.repeat(1023), 'posix')).toBe(true);
    for (const bad of ['//./PhysicalDrive0', '//?/C:/x', '//?/GLOBALROOT/Device/x']) {
      expect(absolute(bad, 'posix'), bad).toBe(false);
    }
    for (const bad of [
      'C:\\work\\example',
      '\\\\server\\share\\repo',
      'rel/dir',
      '../x',
      '/home/me/../other',
      '',
      '/home/me/app' + NUL,
      '\\\\?\\C:\\x',
      '\\\\.\\pipe\\x',
      '/' + 'p'.repeat(1024),
    ]) {
      expect(absolute(bad, 'posix'), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('defaultIndexPath userData folder', () => {
  type Loc = {
    platform: 'win32' | 'darwin' | 'linux';
    home: string;
    env: { APPDATA?: string; XDG_CONFIG_HOME?: string };
  };
  const indexFile = (dir: string, location: Loc): string =>
    (defaultIndexPath as (dir: string, location?: Loc) => string)(dir, location);

  it('uses %APPDATA%\\howdunnit on Windows, and the roaming profile when APPDATA is unset', () => {
    const id = sha16('c:\\work\\example');
    const appData = 'C:\\Users\\someone\\AppData\\Roaming';
    expect(
      indexFile('C:\\Work\\Example', { platform: 'win32', home: 'C:\\Users\\someone', env: { APPDATA: appData } }),
    ).toBe(win32.join(appData, 'howdunnit', 'projects', `${id}.db`));
    expect(indexFile('C:\\Work\\Example', { platform: 'win32', home: 'C:\\Users\\someone', env: {} })).toBe(
      win32.join('C:\\Users\\someone', 'AppData', 'Roaming', 'howdunnit', 'projects', `${id}.db`),
    );
    expect(
      indexFile('C:\\Work\\Example', { platform: 'win32', home: 'C:\\Users\\someone', env: { APPDATA: '' } }),
    ).toBe(win32.join('C:\\Users\\someone', 'AppData', 'Roaming', 'howdunnit', 'projects', `${id}.db`));
  });

  it('uses ~/Library/Application Support/howdunnit on macOS', () => {
    const id = sha16('/Users/someone/project-A');
    const home = '/Users/someone';
    expect(
      indexFile('/Users/someone/project-A', {
        platform: 'darwin',
        home,
        env: { APPDATA: 'C:\\ignored', XDG_CONFIG_HOME: '/ignored' },
      }),
    ).toBe(posix.join(home, 'Library', 'Application Support', 'howdunnit', 'projects', `${id}.db`));
  });

  it('uses $XDG_CONFIG_HOME or ~/.config, then howdunnit, on Linux', () => {
    const id = sha16('/home/someone/project-A');
    const home = '/home/someone';
    const dir = '/home/someone/project-A';
    expect(indexFile(dir, { platform: 'linux', home, env: { XDG_CONFIG_HOME: '/home/someone/cfg' } })).toBe(
      posix.join('/home/someone/cfg', 'howdunnit', 'projects', `${id}.db`),
    );
    expect(indexFile(dir, { platform: 'linux', home, env: { APPDATA: '/ignored' } })).toBe(
      posix.join(home, '.config', 'howdunnit', 'projects', `${id}.db`),
    );
    expect(indexFile(dir, { platform: 'linux', home, env: { XDG_CONFIG_HOME: '' } })).toBe(
      posix.join(home, '.config', 'howdunnit', 'projects', `${id}.db`),
    );
  });
});
