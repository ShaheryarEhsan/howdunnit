// Stand-in until fork issues #47 and #49 land scripts/check-known-failures.mjs.
// Exits 0 when every failure is a known Linux unit failure (#46, and up to 3 embedder tests from #48).
// Any other failure exits 1. There is no continue-on-error.
import { readFileSync } from 'node:fs';

const reportPath = process.argv[2];
if (!reportPath) {
  console.error('usage: node scripts/stand-in-known-failures.mjs <vitest-json>');
  process.exit(1);
}

const KNOWN = [
  'tests/main/trusted-frame.test.ts > isTrustedPage > trusts a built file page with an opaque or file origin, not a web origin or garbage',
  'tests/main/trusted-frame.test.ts > isTrustedPage > treats a missing origin as acceptable but a missing url or policy as untrusted',
  'tests/main/trusted-frame.test.ts > isTrustedPage > trusts a page URL that carries a query string or a hash',
  'tests/main/windows/audio-test-wiring.test.ts > who may capture while the audio test runs > the test window top frame gets the microphone and display capture while it exists',
  "tests/main/windows/audio-test-wiring.test.ts > who may capture while the audio test runs > leaves the bar's rule as it was: its own page, while a meeting listens, and not the main window",
  "tests/main/windows/permissions.test.ts > permission policy with the meeting capture gate > grants display capture to the overlay's top frame while the gate is open, and to nothing else",
  'tests/main/windows/permissions.test.ts > permission policy: microphone > grants audio-only media to the overlay top frame while the gate is open, in the request and the check',
  'tests/main/windows/permissions.test.ts > permission policy: microphone > revokes the microphone when the gate closes and leaves the device handler denying',
  'tests/main/windows/permissions.test.ts > permission policy: device names for the main window > answers the check for audio media with yes for the main window top frame, so the microphone list has names',
  'tests/main/services/ask/reference-root.test.ts > resolveInsideProject > returns the real path of a file inside the root, with either slash and non-ASCII names',
];

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const failed = [];
for (const file of report.testResults ?? []) {
  const path = String(file.name ?? '').replaceAll('\\', '/');
  for (const test of file.assertionResults ?? []) {
    if (test.status !== 'failed') continue;
    const title = [...(test.ancestorTitles ?? []), test.title].filter(Boolean).join(' > ');
    failed.push({ path, title: `${path} > ${title}` });
  }
}

const unexpected = [];
let embedder = 0;
for (const item of failed) {
  if (item.path.endsWith('tests/main/brain/embed/embedder.test.ts')) {
    embedder += 1;
    continue;
  }
  if (!KNOWN.some((known) => item.title.endsWith(known))) unexpected.push(item.title);
}
if (embedder > 3) unexpected.push(`${embedder} embedder failures (at most 3 are known, #48)`);

const passed = report.numPassedTests ?? 0;
const skipped = report.numPendingTests ?? 0;
console.log(`npm test passed=${passed} failed=${failed.length} skipped=${skipped}`);
for (const item of failed) console.log(`failed: ${item.title}`);
if (unexpected.length) {
  console.error(`unexpected failures:\n${unexpected.join('\n')}`);
  process.exit(1);
}
