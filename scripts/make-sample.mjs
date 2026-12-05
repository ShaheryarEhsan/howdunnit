// Makes the sample project, "Howdunnit Billing Sample", for trying howdunnit before a work repo: a small synthetic billing service in a real git
// repository whose history carries the reasons behind its decisions. Nothing here reads the user's own git config or touches the network.
// Usage: npm run sample -- [folder] [--with-conversation] [--claude-dir <dir>]
//   (default folder: ../howdunnit-sample, next to this clone)
// The files of each commit are in scripts/sample/<NN-name>/, and later commits overwrite earlier files of the same path.
// --with-conversation writes one invented Claude Code session outside the sample folder.
import { execFileSync } from 'node:child_process';
import conversationFixture from './sample/conversation/alerts.json' with { type: 'json' };
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SAMPLE_DIR = join(here, 'sample');
const AUTHOR = { name: 'Sample Dev', email: 'sample-dev@example.com' };

const PLAN = [
  {
    dir: '01-start',
    date: '2026-09-02T10:00:00+00:00',
    subject: 'Start the billing service: config loader and invoice totals',
    body: 'Settings are read from config/app.json and checked at start. Invoices are built from lines; a customer who starts mid-month is charged\nfor the part of the month that is left, counted in business days.',
  },
  {
    dir: '02-redis-queue',
    date: '2026-09-09T10:00:00+00:00',
    subject: 'Add a job queue backed by Redis',
    body: 'Invoice jobs go on a Redis list and a worker takes them off with RPOP. Redis is already running for the web app, so this needs\nno new service.',
  },
  {
    dir: '03-invoice-run',
    date: '2026-09-16T10:00:00+00:00',
    subject: 'Add the monthly invoice run',
    body: 'On the 1st of the month the scheduler queues one job per customer; the job writes the invoice. The insert skips a customer and\nperiod that already have an invoice, so running the job twice is harmless.',
  },
  {
    dir: '04-payment-webhooks',
    date: '2026-10-01T10:00:00+00:00',
    subject: 'Handle payment events from the provider, with retries',
    body: 'A succeeded payment marks the invoice paid. A failed one is queued to be tried again, waiting 30 seconds and doubling each time up\nto an hour, until webhookMaxAttempts is reached. The signature of every event is checked first.',
  },
  {
    dir: '05-deploy-script',
    date: '2026-10-14T10:00:00+00:00',
    subject: 'Deploy through scripts/ship.py',
    body: 'One script uploads the build to the staging slot and swaps it live, so every deploy goes the same way. The runbook says to use it\nand nothing else.',
  },
  {
    dir: '06-postgres-queue',
    date: '2026-10-28T10:00:00+00:00',
    subject: 'Replace the Redis queue with Postgres SKIP LOCKED',
    body: 'Redis lost jobs on failover twice in October; Postgres row locks keep claimed jobs safe across restarts.\n\nJobs now live in a jobs table in the billing database and are claimed with SELECT ... FOR UPDATE SKIP LOCKED, so two workers never\ntake the same job. A claimed job stays in the table until it is completed, and requeueStale puts it back if its worker died.\nThe old queue took a job off the list before running it, so a worker that crashed took the job with it.',
  },
  {
    dir: '07-calendar-days',
    date: '2026-11-04T10:00:00+00:00',
    subject: 'Prorate by calendar days instead of business days',
    body: 'Finance found that customers who started late in a month were undercharged: the service runs every day, weekends included, but\nthe first invoice counted only Monday to Friday. A customer starting on a Saturday paid nothing for that weekend.\n\nThe share of the month is now calendar days left over calendar days in the month. The business-day helpers are gone.',
  },
  {
    dir: '08-failure-alerts',
    date: '2026-11-12T10:00:00+00:00',
    subject: 'Send failure alerts to the Logic App la-billing-alerts',
    body: 'A job that throws, and a payment that has failed as many times as webhookMaxAttempts allows, post a message to the Logic App named\nin the settings. The Logic App emails the on-call alias. Also adds main.ts, which runs one pass of the service.',
  },
  {
    dir: '09-rollback',
    date: '2026-11-18T10:00:00+00:00',
    subject: 'Add --rollback to scripts/ship.py',
    body: 'Rolling back is the swap the other way round, because the last deploy left the previous build in the staging slot. The runbook\nsays how, and the README now says what the project is and how to try howdunnit on it.',
  },
];

/** The commits of the sample history, oldest first. */
export function commitPlan() {
  return PLAN.map((c) => ({ ...c }));
}

/** Every file under `root`: relative path (forward slashes) to text, with line ends made LF. */
function filesUnder(root, rel = '') {
  const out = new Map();
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel ? rel + '/' + entry.name : entry.name;
    if (entry.isDirectory()) for (const [p, t] of filesUnder(root, path)) out.set(p, t);
    else out.set(path, readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n'));
  }
  return out;
}

/** The files after every commit: a later commit overwrites an earlier file of the same path. */
export function sampleFiles() {
  const all = new Map();
  for (const c of PLAN) for (const [p, t] of filesUnder(join(SAMPLE_DIR, c.dir))) all.set(p, t);
  return all;
}

/** Throws when the folder exists and has anything in it. */
export function checkTarget(folder) {
  if (existsSync(folder) && !statSync(folder).isDirectory()) {
    throw new Error('The path ' + folder + ' is a file. Give a folder that does not exist yet, or an empty one.');
  }
  if (existsSync(folder) && readdirSync(folder).length > 0) {
    throw new Error('The folder ' + folder + ' is not empty. Give a folder that does not exist yet, or an empty one.');
  }
}

/** Writes the project into `folder` one commit at a time. */
export function makeSample(folder) {
  const target = resolve(folder);
  checkTarget(target);
  const created = !existsSync(target);
  mkdirSync(target, { recursive: true });
  try {
    writeHistory(target);
  } catch (e) {
    // A half-made project would be refused as "not empty" on the next run, so what this run wrote goes again.
    if (created) rmSync(target, { recursive: true, force: true });
    else for (const name of readdirSync(target)) rmSync(join(target, name), { recursive: true, force: true });
    if (e && e.code === 'ENOENT')
      throw new Error(
        'git was not found. Install git (https://git-scm.com/downloads), open a new terminal and try again.',
        { cause: e },
      );
    throw new Error(
      'Making the sample stopped: ' + (e && e.message ? e.message : String(e)) + ' Nothing was left in ' + target + '.',
      { cause: e },
    );
  }
  return { folder: target, commits: PLAN.length };
}

/** Writes the files and commits of PLAN into an empty `target`, one commit at a time. */
function writeHistory(target) {
  // The author, the dates and the settings that could change a commit are given here, so the history never depends on the PC's git config.
  const git = (args, date) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=' + AUTHOR.name,
        '-c',
        'user.email=' + AUTHOR.email,
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      {
        cwd: target,
        stdio: 'pipe',
        env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
      },
    );
  git(['init', '--quiet', '--initial-branch=main']);
  for (const c of PLAN) {
    for (const [path, text] of filesUnder(join(SAMPLE_DIR, c.dir))) {
      const full = join(target, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    git(['add', '--all']);
    git(['commit', '--quiet', '--no-verify', '-m', c.subject, '-m', c.body], c.date);
  }
}

const USAGE = 'Usage: npm run sample -- [folder] [--with-conversation] [--claude-dir <dir>]';

function usageError(detail) {
  throw new Error(detail + ' ' + USAGE);
}

/** The sample folder and whether to write a conversation. A bad list throws one usage line. */
export function parseSampleArgs(argv) {
  let folder;
  let withConversation = false;
  let claudeDir;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--with-conversation') {
      withConversation = true;
      continue;
    }
    if (arg === '--claude-dir') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('-')) usageError('--claude-dir needs a directory.');
      claudeDir = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) usageError('Unknown argument ' + arg + '.');
    if (folder !== undefined) usageError('Give one folder only: ' + folder + ' ' + arg + '.');
    folder = arg;
  }
  if (claudeDir !== undefined && !withConversation) usageError('--claude-dir needs --with-conversation.');
  return {
    folder: folder ?? resolve(here, '..', '..', 'howdunnit-sample'),
    withConversation,
    ...(claudeDir !== undefined ? { claudeDir } : {}),
  };
}

/** Claude Code's history-folder name: every non-alphanumeric character becomes '-'. Same rule as encodeProjectPath. */
function encodeClaudeProject(projectDir) {
  return projectDir.replace(/[^A-Za-z0-9]/g, '-');
}

/** The reason sentence carried only by the synthetic conversation. */
export function conversationReason() {
  return conversationFixture.records.find((record) => record.type === 'assistant').text;
}

function conversationSessionId() {
  return conversationFixture.sessionId;
}

function conversationFile(projectDir, claudeDir) {
  return join(
    resolve(claudeDir),
    'projects',
    encodeClaudeProject(resolve(projectDir)),
    conversationSessionId() + '.jsonl',
  );
}

function renderSession(projectDir) {
  const lines = conversationFixture.records.map((record) => {
    const message =
      record.type === 'assistant' ? { content: [{ type: 'text', text: record.text }] } : { content: record.text };
    return JSON.stringify({
      type: record.type,
      cwd: projectDir,
      timestamp: record.timestamp,
      uuid: record.uuid,
      message,
    });
  });
  return lines.join('\n') + '\n';
}

function alreadyExists(file) {
  return 'A conversation already exists at ' + file + '. Nothing was overwritten. Delete it to try again.';
}

/** True when anything, including a dangling symlink, already occupies `file`. */
function sessionPathTaken(file) {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    // ENOTDIR means a parent is a file: the session path is not taken, and creating the folder reports it.
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false;
    throw error;
  }
}

/** Refuses a Claude path that is a file, or a session path that is already taken. Does not create anything. */
function rejectUnusableConversation(projectDir, claudeDir) {
  const claude = resolve(claudeDir);
  if (existsSync(claude) && !statSync(claude).isDirectory()) {
    throw new Error('The Claude folder ' + claude + ' is a file. The conversation was not written.');
  }
  const file = conversationFile(projectDir, claudeDir);
  if (sessionPathTaken(file)) throw new Error(alreadyExists(file));
}

/** Creates the session folder. A failure here is before the sample exists, and says so. */
function createConversationDir(projectDir, claudeDir) {
  const dir = dirname(conversationFile(projectDir, claudeDir));
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    const code = error && error.code ? ' (' + error.code + ')' : '';
    throw new Error('Could not create ' + dir + code + '. No sample was made.', { cause: error });
  }
}

/**
 * Writes one synthetic session at `<claudeDir>/projects/<encoded project>/<id>.jsonl`.
 * `cwd` on every record is the resolved project, so the session belongs to that folder.
 */
export function writeConversation(projectDir, claudeDir) {
  rejectUnusableConversation(projectDir, claudeDir);
  createConversationDir(projectDir, claudeDir);
  const project = resolve(projectDir);
  const file = conversationFile(project, claudeDir);
  try {
    writeFileSync(file, renderSession(project), { flag: 'wx' });
  } catch (error) {
    if (error && error.code === 'EEXIST') throw new Error(alreadyExists(file), { cause: error });
    throw error;
  }
  return file;
}

/** Claude Code's folder: an explicit directory, else CLAUDE_CONFIG_DIR, else ~/.claude. A blank variable counts as unset. */
function claudeConfigDir(override, env) {
  if (override) return override;
  if (env.CLAUDE_CONFIG_DIR) return env.CLAUDE_CONFIG_DIR;
  return join(homedir(), '.claude');
}

function main() {
  let args;
  try {
    args = parseSampleArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  try {
    const claude = args.withConversation ? claudeConfigDir(args.claudeDir, process.env) : undefined;
    if (claude) {
      rejectUnusableConversation(args.folder, claude);
      checkTarget(resolve(args.folder));
      createConversationDir(args.folder, claude);
    }
    const { folder: made, commits } = makeSample(args.folder);
    console.log('Made the sample project "Howdunnit Billing Sample" in ' + made + ' (' + commits + ' commits).');
    console.log(
      'Connect that folder in howdunnit, prepare it, and try the three questions, or four with --with-conversation, in its README.md.',
    );
    if (claude) {
      try {
        const written = writeConversation(made, claude);
        console.log('Wrote ' + written + ' outside the sample folder because of the --with-conversation flag.');
      } catch (error) {
        const why = error && error.message ? error.message : String(error);
        console.error('The sample was made in ' + made + '. The conversation was not written. ' + why);
        process.exit(1);
      }
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

function isMain() {
  if (!process.argv[1] || !existsSync(process.argv[1])) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) main();
