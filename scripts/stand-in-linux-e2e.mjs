// Stand-in for the Ubuntu job only. Dropped when the official linux e2e list lands.
// Electron 45 always reports isMinimizable() true on Linux, so the two #78 checks
// fail here and must stay that way. #78 is not fixed by this branch.
// The job fails if any other test fails, or if either #78 check starts passing.
import { readFileSync } from 'node:fs';

const reportPath = process.argv[2];
if (!reportPath) {
  console.error('usage: node scripts/stand-in-linux-e2e.mjs <playwright-json>');
  process.exit(1);
}

const OPEN = [
  {
    file: 'bar-collapse.spec.ts',
    title: 'collapse, expand, collapse again; an answer brings the bar back; the key lives only while the bar does',
  },
  {
    file: 'meeting-flow.spec.ts',
    title: 'windows, frames, injection, End, and the ends that come from the bar',
  },
];

const MUST_PASS = [
  {
    file: 'meeting-flow.spec.ts',
    title: 'the before-you-start screen shows three switches, all off, and the map; the bar shows in screen shares',
  },
  {
    file: 'meeting-flow.spec.ts',
    title: 'changing the screen-share choice during a meeting is refused; the next meeting has the new choice',
  },
];

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const tests = [];

function walk(suite, file) {
  const own = suite.file || file;
  for (const spec of suite.specs ?? []) {
    const result = spec.tests?.[0]?.results?.at(-1);
    tests.push({
      file: String(own ?? ''),
      title: spec.title,
      status: result?.status ?? (spec.ok ? 'passed' : 'failed'),
    });
  }
  for (const child of suite.suites ?? []) walk(child, own);
}

for (const suite of report.suites ?? []) walk(suite, '');

const same = (test, want) => test.file.endsWith(want.file) && test.title === want.title;
const failed = tests.filter((test) => test.status === 'failed' || test.status === 'timedOut');
const unexpected = failed.filter((test) => !OPEN.some((want) => same(test, want)));
const missingOpen = OPEN.filter((want) => !failed.some((test) => same(test, want)));
const content = MUST_PASS.map((want) => ({
  want,
  found: tests.find((test) => same(test, want)),
}));

const passed = tests.filter((test) => test.status === 'passed').length;
const skipped = tests.filter((test) => test.status === 'skipped').length;
console.log(`e2e passed=${passed} failed=${failed.length} skipped=${skipped}`);
for (const test of failed) console.log(`failed: ${test.file} > ${test.title}`);

let bad = false;
if (unexpected.length) {
  console.error(`unexpected e2e failures:\n${unexpected.map((t) => `${t.file} > ${t.title}`).join('\n')}`);
  bad = true;
}
if (missingOpen.length) {
  console.error(
    `the #78 minimizable checks must still fail on Linux:\n${missingOpen.map((t) => `${t.file} > ${t.title}`).join('\n')}`,
  );
  bad = true;
}
for (const item of content) {
  if (!item.found || item.found.status !== 'passed') {
    console.error(`content-protection e2e did not pass: ${item.want.file} > ${item.want.title}`);
    bad = true;
  }
}
if (bad) process.exit(1);
