// Types for make-sample.mjs, which tests and electron.vite.config.ts import; keep in step with that file.
export interface SampleCommit {
  /** The folder under scripts/sample/ that holds the files this commit adds or changes. */
  dir: string;
  /** ISO date with offset, used as author and committer date. */
  date: string;
  subject: string;
  body: string;
}
export function commitPlan(): SampleCommit[];
/** The files of the sample after every commit: path (forward slashes) to text. */
export function sampleFiles(): Map<string, string>;
/** Throws when `folder` exists and has anything in it. */
export function checkTarget(folder: string): void;
/** Writes the sample project into `folder` and makes its git history. */
export function makeSample(folder: string): { folder: string; commits: number };

export interface SampleArgs {
  /** Folder to create, or the default beside this clone when the arguments name none. */
  folder: string;
  withConversation: boolean;
  /** Present only when `--claude-dir` was given. */
  claudeDir?: string;
}

/** Reads the sample command's arguments. Throws a one-line usage error for a bad list. */
export function parseSampleArgs(argv: string[]): SampleArgs;
/** The reason sentence that is only in the synthetic conversation. */
export function conversationReason(): string;
/**
 * Writes one synthetic Claude Code session for `projectDir` under `claudeDir`.
 * Returns the file path. Throws when that file exists or `claudeDir` is a file.
 */
export function writeConversation(projectDir: string, claudeDir: string): string;
