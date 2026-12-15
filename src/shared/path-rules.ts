/** The longest project path settings will store. */
export const MAX_PROJECT_PATH = 1024;

const NUL = String.fromCharCode(0);

// Drive-absolute or UNC. A device namespace (`\\?\`, `\\.`) and a rooted path with no drive are not.
const WIN32_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\?.])/;

// A backslash is not a separator on POSIX. Splitting on it anyway is deliberate: `/a/b\..\c` is refused
// rather than accepted. That fails safe.
function hasParentSegment(path: string): boolean {
  return path.split(/[\\/]/).includes('..');
}

export type PathRuleName = 'win32' | 'posix';

/**
 * True when `path` is an absolute project folder as typed for `rules`. Win32 takes a drive or UNC path.
 * POSIX takes a slash-absolute path. A relative path, a `..` segment, a NUL, an empty string and a path
 * over 1,024 characters are never a project folder.
 */
export function isAbsoluteProjectPath(path: string, rules: PathRuleName): boolean {
  if (path.length === 0 || path.length > MAX_PROJECT_PATH || path.includes(NUL)) return false;
  if (hasParentSegment(path)) return false;
  if (rules === 'win32') return WIN32_ABSOLUTE.test(path);
  // A leading "//" is left to the implementation on POSIX, and it is how a device path is written with slashes.
  return path.startsWith('/') && !path.startsWith('//');
}

/**
 * A stored project path may be either shape. This file is imported where `process.platform` may not exist,
 * so it does not pick a platform. `addProject` is what refuses a shape the running system cannot use.
 */
export function isStoredProjectPath(path: string): boolean {
  return isAbsoluteProjectPath(path, 'win32') || isAbsoluteProjectPath(path, 'posix');
}
