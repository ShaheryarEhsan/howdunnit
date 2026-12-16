import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { decideGuard, shouldCreateRelease } from '../../scripts/release-guard.mjs';
import { fromRoot } from '../helpers/paths';

const onMain = { eventName: 'push', refName: 'v1.2.3', version: '1.2.3', onMain: true } as const;

describe('decideGuard', () => {
  it('accepts a tag that matches the version and is on main', () => {
    expect(decideGuard(onMain)).toEqual({ ok: true, reason: 'ok' });
  });

  it('accepts a pre-release tag that matches the version', () => {
    expect(
      decideGuard({ eventName: 'push', refName: 'v1.2.3-alpha.1', version: '1.2.3-alpha.1', onMain: true }),
    ).toEqual({ ok: true, reason: 'ok' });
  });

  it('rejects a tag that does not match the version, even when a dry-run flag is set', () => {
    expect(decideGuard({ ...onMain, refName: 'v9.9.9' }).reason).toBe('version-mismatch');
    expect(decideGuard({ ...onMain, refName: 'v1.2.3-alpha.1' }).reason).toBe('version-mismatch');
    expect(decideGuard({ ...onMain, version: '1.2.3-alpha.1' }).reason).toBe('version-mismatch');
    expect(decideGuard({ ...onMain, refName: '1.2.3' }).reason).toBe('version-mismatch');
    expect(decideGuard({ ...onMain, refName: 'v9.9.9', dryRun: true }).reason).toBe('version-mismatch');
  });

  it('rejects a matching tag that is not on main', () => {
    expect(decideGuard({ ...onMain, onMain: false }).reason).toBe('not-on-main');
  });

  it('accepts a dry run without a release tag and refuses a dispatch that is not a dry run', () => {
    expect(
      decideGuard({
        eventName: 'workflow_dispatch',
        refName: 'feat/example',
        version: '1.2.3',
        onMain: false,
        dryRun: true,
      }),
    ).toEqual({ ok: true, reason: 'dry-run' });
    expect(
      decideGuard({
        eventName: 'workflow_dispatch',
        refName: 'v1.2.3',
        version: '1.2.3',
        onMain: true,
        dryRun: false,
      }).reason,
    ).toBe('dry-run-refused');
  });

  it('rejects an empty version, an empty tag and an unknown event', () => {
    expect(decideGuard({ ...onMain, version: '' }).reason).toBe('invalid');
    expect(decideGuard({ ...onMain, refName: '' }).reason).toBe('version-mismatch');
    expect(decideGuard({ ...onMain, eventName: 'pull_request' }).reason).toBe('invalid');
    expect(decideGuard({ ...onMain, eventName: '' }).reason).toBe('invalid');
  });
});

describe('command line', () => {
  const script = fromRoot('scripts/release-guard.mjs');

  function run(env: Record<string, string>) {
    return spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, ...env } });
  }

  it('accepts a dry run and refuses a dispatch that is not one', () => {
    const dry = run({
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_NAME: 'feat/example',
      RELEASE_DRY_RUN: 'true',
    });
    expect(dry.status).toBe(0);
    const refused = run({
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_NAME: 'v1.2.3',
      RELEASE_DRY_RUN: 'false',
    });
    expect(refused.status).not.toBe(0);
    const missing = run({
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_NAME: 'feat/example',
      RELEASE_DRY_RUN: '',
    });
    expect(missing.status).not.toBe(0);
  });
});

describe('shouldCreateRelease', () => {
  it('is true only for a pushed tag whose name starts with v', () => {
    expect(shouldCreateRelease({ eventName: 'push', ref: 'refs/tags/v1.2.3' })).toBe(true);
    expect(shouldCreateRelease({ eventName: 'push', ref: 'refs/tags/v1.2.3-alpha.1' })).toBe(true);
    expect(shouldCreateRelease({ eventName: 'workflow_dispatch', ref: 'refs/tags/v1.2.3' })).toBe(false);
    expect(shouldCreateRelease({ eventName: 'push', ref: 'refs/heads/main' })).toBe(false);
    expect(shouldCreateRelease({ eventName: 'push', ref: 'refs/tags/nightly' })).toBe(false);
    expect(shouldCreateRelease({ eventName: 'push', ref: '' })).toBe(false);
    expect(shouldCreateRelease({ eventName: 'push', ref: 'refs/tags/v' })).toBe(false);
  });
});
