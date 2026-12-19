// Types for release-guard.mjs, which tests import; keep in step with that file.
export function decideGuard(input: {
  eventName: string;
  refName: string;
  version: string;
  onMain: boolean;
  dryRun?: boolean;
}): { ok: boolean; reason: string };
/** True only for a pushed tag whose name starts with v and has a version after it. */
export function shouldCreateRelease(input: { eventName: string; ref: string }): boolean;
