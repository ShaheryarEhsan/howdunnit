// Types for check-known-failures.mjs, which tests import; keep in step with that file.
export type KnownFailureCheck = {
  ok: boolean;
  allowed: string[];
  problems: string[];
  passed: number;
  failed: number;
  skipped: number;
};

/** Compares the report at `reportPath` with the known-failures list at `listPath`.
 *  `vitestExit`, when passed, is the Vitest process status. */
export function checkKnownFailures(reportPath: string, listPath: string, vitestExit?: number): KnownFailureCheck;
