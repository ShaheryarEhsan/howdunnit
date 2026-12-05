import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CoverageSummary, SyncProgress } from '../../shared/types';
import { coverageSummary } from './index/coverage';
import type { GitRunner } from './index/git';
import { IGNORIT_FILE, IgnoritError, readIgnorit } from './index/ignorit';
import { errorCode } from './model/errors';
import { syncProject } from './sync-project';

export interface IndexJobInput {
  projectDir: string;
  dbPath: string;
  claudeDir?: string;
  /** When false, the sync leaves Claude Code history out of the index. Defaults to reading it. */
  includeClaudeHistory?: boolean;
  /** How git is run; the real git when absent. Set by in-process callers only: a worker's data cannot carry a function. */
  git?: GitRunner;
}

export type IndexJobMessage =
  | { type: 'progress'; progress: SyncProgress }
  | { type: 'done'; summary: CoverageSummary }
  | { type: 'error'; message: string };

const THROTTLE_MS = 100;

/**
 * Runs one sync and reports to `post`. Phase changes and the first and last file always get through; the
 * files in between at most every 100 ms. A `.ignorit` line error keeps its line and reason. A read failure keeps
 * the system code (`Indexing failed (EISDIR)`). Every other failure becomes a short message: no path, no upstream text.
 */
export async function runIndexJob(
  input: IndexJobInput,
  post: (m: IndexJobMessage) => void,
  now: () => number = Date.now,
): Promise<void> {
  let last = Number.NEGATIVE_INFINITY;
  try {
    // The file is read here, not inside the sync, so a caller that passes its own exclude globs is unchanged.
    // The root file is left out only when it exists: adding it for every project would change the policy
    // fingerprint and force a full re-read of projects that have no exclusion list.
    const patterns = await readIgnorit(input.projectDir);
    let excludeGlobs = patterns;
    try {
      const st = await lstat(join(input.projectDir, IGNORIT_FILE));
      if (st.isFile() || st.isSymbolicLink()) excludeGlobs = [...patterns, IGNORIT_FILE];
    } catch {
      // The file is absent. readIgnorit already returned no patterns.
    }
    const coverage = await syncProject({
      ...input,
      excludeGlobs,
      progress: (progress) => {
        const t = now();
        const edge = progress.done === undefined || progress.done === 0 || progress.done === progress.total;
        if (!edge && t - last < THROTTLE_MS) return;
        last = t;
        post({ type: 'progress', progress });
      },
    });
    post({ type: 'done', summary: coverageSummary(coverage) });
  } catch (err) {
    if (err instanceof IgnoritError) {
      post({ type: 'error', message: err.message });
      return;
    }
    const code = errorCode(err);
    post({ type: 'error', message: `Indexing failed${code === undefined ? '' : ` (${code})`}` });
  }
}
