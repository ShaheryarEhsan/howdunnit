// Decides whether the release workflow may continue, and whether it may create a release.
// Usage: node scripts/release-guard.mjs
// A tag push must match package.json and be on main. A workflow dispatch continues only as a dry run,
// which cannot create a release. No dependency.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {{ eventName: string, refName: string, version: string, onMain: boolean, dryRun?: boolean }} input */
export function decideGuard(input) {
  const eventName = input.eventName;
  if (eventName === 'workflow_dispatch') {
    if (input.dryRun !== true) return { ok: false, reason: 'dry-run-refused' };
    return { ok: true, reason: 'dry-run' };
  }
  if (eventName !== 'push') return { ok: false, reason: 'invalid' };
  if (typeof input.version !== 'string' || input.version.length === 0) return { ok: false, reason: 'invalid' };
  if (input.refName !== `v${input.version}`) return { ok: false, reason: 'version-mismatch' };
  if (input.onMain !== true) return { ok: false, reason: 'not-on-main' };
  return { ok: true, reason: 'ok' };
}

/** A release is created only for a pushed tag named v plus a version. A dispatch never qualifies. */
export function shouldCreateRelease(input) {
  return input.eventName === 'push' && typeof input.ref === 'string' && /^refs\/tags\/v.+/.test(input.ref);
}

function message(reason, refName, version) {
  if (reason === 'version-mismatch')
    return `Tag ${refName} does not match package.json version v${version}. Refusing to release.`;
  if (reason === 'not-on-main') return 'The tagged commit is not on main. Refusing to release.';
  if (reason === 'dry-run-refused') return 'A workflow dispatch can only build. Refusing to release.';
  return 'Refusing to release.';
}

function readVersion() {
  try {
    const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
    return typeof version === 'string' ? version : '';
  } catch {
    return '';
  }
}

function onMain() {
  const fetch = spawnSync('git', ['fetch', '--no-tags', 'origin', 'main'], { cwd: root, stdio: 'inherit' });
  if (fetch.status !== 0) return { ok: false, reason: 'fetch-failed' };
  const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], {
    cwd: root,
    stdio: 'inherit',
  });
  return { ok: true, onMain: ancestor.status === 0 };
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  const refName = process.env.GITHUB_REF_NAME ?? '';
  const dryRun = process.env.RELEASE_DRY_RUN === 'true';
  const version = readVersion();
  let ancestor = true;
  if (eventName === 'push') {
    const checked = onMain();
    if (!checked.ok) {
      console.error('Could not fetch origin/main.');
      process.exit(1);
    }
    ancestor = checked.onMain;
  }
  const decision = decideGuard({ eventName, refName, version, onMain: ancestor, dryRun });
  if (!decision.ok) {
    console.error(message(decision.reason, refName, version));
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
