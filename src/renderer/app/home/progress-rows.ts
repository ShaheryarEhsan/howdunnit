import {
  estimateStages,
  TYPICAL_FEATURES,
  remainingText,
  stageRemaining,
  totalRemaining,
  CORPUS_WAITING_ROWS,
  WAITING_ROWS,
  type StageEstimates,
} from '../../../shared/estimate';
import { profileOf, projectTypeOf } from '../../../shared/project-profiles';
import type { BuildStageName, BuildStageRow, IndexProgress, NotesStatus, ProjectInfo } from '../../../shared/types';
import { durationText, plural } from '../../common/format';

const PHASES: Record<IndexProgress['phase'], string> = {
  code: 'Reading code',
  git: 'Reading git history',
  history: 'Reading Claude Code and Cursor history',
  memory: 'Reading memory notes',
};

export function progressText(p: IndexProgress | null, corpus = false): string {
  if (!p) return '';
  const phase = corpus && p.phase === 'code' ? 'Reading documents' : PHASES[p.phase];
  return p.done !== undefined && p.total !== undefined ? `${phase}: ${p.done} of ${p.total}` : phase;
}

export const PROGRESS_NOTE = 'You can start asking once this is written.';

export interface RowView {
  key: string;
  state: 'waiting' | 'running' | 'done';
  label: string;
  /** How long a finished stage took, for example `2 min 5 s`. Empty for a row that has not finished. */
  time: string;
  /** The count: `412 files`, `64 of 150 pieces`, `20 pages`. Empty when there is none. */
  detail: string;
  /** Time left for a row still to run, for example `about 4 min`. Empty for a finished row and for the project read. */
  estimate: string;
}

export interface ProgressView {
  rows: RowView[];
  /** 'About 12 min left', or null. Shown with '(an estimate)' beside it. */
  left: string | null;
  /** True while the first four stages are not all done: shows the two sentences about asking. */
  note: boolean;
}

const LABELS: Partial<Record<BuildStageName, string>> = {
  map: 'Mapping the structure',
  decisions: 'Reading the history',
  pages: 'Writing each feature page',
  system: 'Writing the system page',
};

const CORPUS_LABELS: Partial<Record<BuildStageName, string>> = {
  map: 'Mapping the documents',
  pages: 'Writing each document page',
  system: 'Writing the overview',
};

const BEFORE_READY: BuildStageName[] = ['map', 'decisions', 'pages', 'system'];

/** What a stage counts, in the words of a row. */
const UNIT: Partial<Record<BuildStageName, string>> = { decisions: 'piece', pages: 'page', history: 'piece' };

function buildRowView(
  row: BuildStageRow,
  now: number,
  estimated: boolean,
  est: StageEstimates,
  corpus = false,
): RowView {
  const unit = UNIT[row.name];
  let detail = '';
  let time = '';
  if (row.state === 'done') {
    time = row.ms !== undefined && Number.isFinite(row.ms) ? durationText(row.ms) : '';
    if (row.name === 'map' && row.topics) detail = `${plural(row.topics, 'feature')} found`;
    else if (unit) {
      const n = row.name === 'decisions' ? (row.total ?? row.done) : (row.done ?? row.total);
      if (n !== undefined) detail = plural(row.total !== undefined ? Math.min(n, row.total) : n, unit);
    }
  } else if (unit && row.total !== undefined) {
    // Display only: a count past the total is shown as the total.
    // The features row counts bare numbers ("3 of 11"): its label already says what is counted.
    const counted = row.name === 'pages' ? String(row.total) : plural(row.total, unit);
    detail =
      row.state === 'running' && row.done !== undefined
        ? `${Math.min(row.done, row.total)} of ${counted}`
        : plural(row.total, unit);
  }
  return {
    key: row.name,
    state: row.state,
    label: (corpus ? CORPUS_LABELS[row.name] : LABELS[row.name]) ?? LABELS[row.name] ?? '',
    time,
    detail,
    estimate: row.state === 'done' || !estimated ? '' : rowEstimate(row, now, est),
  };
}

function rowEstimate(row: BuildStageRow, now: number, est: StageEstimates): string {
  const r = stageRemaining(row, now, est);
  return remainingText(r.ms, r.moreThan);
}

/** The feature count this build has shown so far: known once the map is written. */
function featuresOf(rows: ReadonlyArray<BuildStageRow>): number | undefined {
  return rows.find((r) => r.name === 'pages')?.total ?? rows.find((r) => r.name === 'map')?.topics;
}

const capitalised = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** 'About 12 min left' or 'More than 12 min left', or null when nothing is left to estimate. */
function leftText(left: { ms: number; moreThan: boolean } | null): string | null {
  return left === null ? null : `${capitalised(remainingText(left.ms, left.moreThan))} left`;
}

/**
 * Before the map has run the number of features is not known, so the time left is the same range the empty Home and the prepare sheet give
 * ('About 3 to 19 min left'); once it is known it is one figure from the same model.
 */
function leftFor(
  rows: ReadonlyArray<Readonly<BuildStageRow>>,
  now: number,
  features: number | undefined,
): string | null {
  if (features === undefined || !(features >= 1)) {
    const lo = totalRemaining(rows, now, estimateStages({ topics: TYPICAL_FEATURES.min }));
    const hi = totalRemaining(rows, now, estimateStages({ topics: TYPICAL_FEATURES.max }));
    if (lo === null || hi === null) return null;
    const a = Math.round(lo.ms / 60_000);
    const b = Math.round(hi.ms / 60_000);
    return a >= b ? leftText(hi) : `${capitalised(`about ${Math.max(1, a)} to ${b} min`)} left`;
  }
  return leftText(totalRemaining(rows, now, estimateStages({ topics: features })));
}

/**
 * The rows of a project that is being read or prepared, or null when nothing is running. Rows are drawn only while the folder is read or
 * a build runs before the project is ready: a build that stopped in the middle of a stage leaves a running row in its last report, and the
 * rows after ready are one quiet line (`backgroundLine`). Pure: `now` is epoch milliseconds.
 */
export function progressView(
  p: ProjectInfo,
  n: NotesStatus | null,
  index: IndexProgress | null,
  now: number,
): ProgressView | null {
  // A build that runs wins over a reading flag from an older list: the status is read in a separate call.
  if (p.indexing && n?.running !== true) {
    const corpus = profileOf(projectTypeOf(p)).ingestionMode === 'corpus';
    const build = index?.thenBuild === true;
    const rows: RowView[] = [
      {
        key: 'index',
        state: 'running',
        label: corpus ? 'Reading documents' : 'Reading the code',
        time: '',
        detail: progressText(index, corpus) || 'Starting…',
        estimate: '',
      },
    ];
    if (!build) return { rows, left: null, note: false };
    // The folder is still being read: whatever an earlier read said is out of date, so the typical figures apply.
    const typical = estimateStages({});
    const waiting = corpus ? CORPUS_WAITING_ROWS : WAITING_ROWS;
    rows.push(...waiting.map((r) => buildRowView(r, now, true, typical, corpus)));
    return { rows, left: leftFor(waiting, now, undefined), note: true };
  }
  // Ready with no notes stored yet is still the preparing card; the rows after ready are the quiet line.
  if (n === null || !n.running || (n.progress?.ready === true && n.notes.length > 0)) return null;
  const rows: RowView[] = [];
  if (p.summary) {
    const corpus = profileOf(projectTypeOf(p)).ingestionMode === 'corpus';
    rows.push({
      key: 'index',
      state: 'done',
      label: corpus ? 'Reading documents' : 'Reading the code',
      time: '',
      detail: plural(corpus ? (p.summary.documentFiles ?? p.summary.codeFiles) : p.summary.codeFiles, 'file'),
      estimate: '',
    });
  }
  // No report yet: the four build rows wait. A report with no rows (a catch-up that has not started a stage) lists none.
  const corpusReady = profileOf(projectTypeOf(p)).ingestionMode === 'corpus';
  const reported = n.progress?.rows ?? (corpusReady ? CORPUS_WAITING_ROWS : WAITING_ROWS);
  const build = reported.filter((r) => BEFORE_READY.includes(r.name) && !(corpusReady && r.name === 'decisions'));
  // Times left are estimates only for a build that listed its stages up front; nothing about a catch-up has been measured.
  const estimated = n.progress?.estimated === true;
  const features = featuresOf(build);
  const est = estimateStages({ topics: features });
  rows.push(...build.map((r) => buildRowView(r, now, estimated, est, corpusReady)));
  return {
    rows,
    left: estimated ? leftFor(build, now, features) : null,
    note: build.some((r) => r.state !== 'done'),
  };
}

/** The quiet line for a build that is still running after the project became ready, or null. */
export function backgroundLine(n: NotesStatus): string | null {
  if (!n.running || n.progress?.ready !== true) return null;
  const row = n.progress.rows?.find((r) => r.name === 'history' && r.state === 'running');
  if (!row) return 'Finishing up.';
  const count =
    row.done !== undefined && row.total !== undefined ? `: ${row.done} of ${plural(row.total, 'piece')}` : '';
  return `Reading the rest of the history${count}.`;
}
