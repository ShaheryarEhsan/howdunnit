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
    // The root file itself is left out: its text is the list of names, and it is not a source file.
    const excludeGlobs = [...(await readIgnorit(input.projectDir)), IGNORIT_FILE];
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
