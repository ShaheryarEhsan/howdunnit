// Scratch probe: one configuration per process, so a session cannot change the next one.
// Usage: node scripts/embedder-determinism-probe.mjs <mode> <config>
// mode: same | cross | sentences | time
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch, release, tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const modelDir = join(root, 'resources', 'models', 'snowflake-arctic-embed-s');
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
const CLS_ID = 101;
const SEP_ID = 102;
const MAX_TOKENS = 512;
const DIM = 384;

const PROBE = 'retry the failed upload';
const PASSAGE =
  'When a background task errors out it is attempted again up to three times with a growing wait. The queue worker writes one row and then acknowledges the message.';

const SENTENCES = [
  'The nightly export runs at two in the morning.',
  'retry the failed upload',
  'When a background task errors out it is attempted again up to three times with a growing wait.',
  'The settings window lets the user pick a colour theme and a font size.',
  'how do we retry a job that failed',
  'A queue worker writes one row and then acknowledges the message.',
  'The backup keeps seven daily copies and one monthly copy.',
  'Users sign in with a short code sent to their mailbox.',
  'The report groups invoices by the month they were issued.',
  'An empty folder is skipped and a warning is written to the log.',
  'The cache expires after fifteen minutes of no requests.',
  'A failed payment is recorded and the order stays unpaid.',
  'The editor stores a draft locally before it is sent.',
  'Search ranks a note by how close its vector is to the question.',
  'The installer copies the program files for the current user.',
  'A meeting can be paused and resumed without losing the transcript.',
  'The index rebuilds when the notes folder changes.',
  'Colours come from tokens so both themes stay in range.',
  'The clock on the bar shows the meeting length.',
  'A long passage keeps its opening sentence and drops the tail.',
];

const CONFIGS = {
  default: {},
  intra1: { intraOpNumThreads: 1 },
  'intra1-inter1': { intraOpNumThreads: 1, interOpNumThreads: 1 },
  'graph-disabled': { graphOptimizationLevel: 'disabled' },
  'graph-basic': { graphOptimizationLevel: 'basic' },
  'no-mem-pattern': { enableMemPattern: false },
  'no-arena': { enableCpuMemArena: false },
  'no-mem': { enableMemPattern: false, enableCpuMemArena: false },
};

function fit(ids, kind) {
  if (ids.length < 2) return [CLS_ID, SEP_ID];
  if (ids.length <= MAX_TOKENS) return ids;
  if (kind === 'passage') return [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]];
  return [ids[0], ...ids.slice(-(MAX_TOKENS - 1), -1), ids[ids.length - 1]];
}

function pool(hidden) {
  const v = Float32Array.from(hidden.subarray(0, DIM));
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

function maxAbs(a, b) {
  let max = 0;
  let index = -1;
  for (let i = 0; i < a.length && i < b.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  return { max, index };
}

function vectorSha(v) {
  return createHash('sha256')
    .update(Buffer.from(v.buffer, v.byteOffset, v.byteLength))
    .digest('hex');
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function summarise(rows) {
  const first = rows[0].vector;
  const hashes = new Set();
  let worst = 0;
  let rawWorst = 0;
  let differ = 0;
  for (const row of rows) {
    hashes.add(row.sha);
    if (row.sha !== rows[0].sha) differ += 1;
    worst = Math.max(worst, maxAbs(first, row.vector).max);
    if (row.hidden) rawWorst = Math.max(rawWorst, maxAbs(rows[0].hidden, row.hidden).max);
  }
  return {
    reruns: rows.length,
    uniqueHashes: hashes.size,
    differFromFirst: differ,
    largestAbsDiff: worst,
    rawLargestAbsDiff: rawWorst,
    firstSha256: rows[0].sha,
    hashes: [...hashes],
  };
}

async function openSession(ort, tokenizer, options) {
  const session = await ort.InferenceSession.create(join(modelDir, 'model_quantized.onnx'), {
    executionProviders: ['cpu'],
    ...options,
  });
  const run = async (text, kind) => {
    const prepared = (kind === 'query' ? QUERY_PREFIX + text : text).toWellFormed();
    const ids = fit(tokenizer.encode(prepared).ids, kind);
    const n = ids.length;
    const input = (values) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, n]);
    const out = await session.run({
      input_ids: input(ids),
      attention_mask: input(new Array(n).fill(1)),
      token_type_ids: input(new Array(n).fill(0)),
    });
    const hidden = Float32Array.from(out.last_hidden_state.data);
    const vector = pool(hidden);
    return { vector, hidden, sha: vectorSha(vector) };
  };
  return {
    run,
    async close() {
      await session.release();
    },
  };
}

async function main() {
  const mode = process.argv[2];
  const name = process.argv[3];
  const options = CONFIGS[name];
  if (!mode || !options) throw new Error(`usage: probe <same|cross|sentences|time> <config>. got ${mode} ${name}`);
  const ort = await import('onnxruntime-node');
  const { Tokenizer } = await import('@huggingface/tokenizers');
  const tokenizer = new Tokenizer(
    JSON.parse(readFileSync(join(modelDir, 'tokenizer.json'), 'utf8')),
    JSON.parse(readFileSync(join(modelDir, 'tokenizer_config.json'), 'utf8')),
  );
  const flags = platform() === 'linux' ? readFileSync('/proc/cpuinfo', 'utf8') : '';
  const info = {
    system: `${platform()}-${arch()}`,
    cpu: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    avx2: /avx2/.test(flags),
    avx512f: /avx512f/.test(flags),
    os: `${platform()} ${release()}`,
    node: process.version,
    onnxruntime: JSON.parse(readFileSync(join(root, 'node_modules', 'onnxruntime-node', 'package.json'), 'utf8'))
      .version,
    mode,
    config: name,
    threads: name.startsWith('intra1') ? name : 'unset',
    graph: name.startsWith('graph-') ? name.slice('graph-'.length) : 'unset',
  };

  if (mode === 'same') {
    const session = await openSession(ort, tokenizer, options);
    const rows = [];
    for (let i = 0; i < 40; i++) rows.push(await session.run(PROBE, 'query'));
    await session.close();
    console.log(JSON.stringify({ info, ...summarise(rows) }));
    return;
  }

  if (mode === 'cross') {
    const rows = [];
    for (let i = 0; i < 8; i++) {
      const session = await openSession(ort, tokenizer, options);
      rows.push(await session.run(PROBE, 'query'));
      await session.close();
    }
    console.log(JSON.stringify({ info, ...summarise(rows) }));
    return;
  }

  if (mode === 'sentences') {
    const session = await openSession(ort, tokenizer, options);
    const rows = [];
    for (const sentence of SENTENCES) rows.push({ sentence, ...(await session.run(sentence, 'passage')) });
    await session.close();
    const payload = rows.map((row) => ({ sha256: row.sha, values: Array.from(row.vector) }));
    const out = join(tmpdir(), `spike-sentences-${platform()}-${arch()}-${name}.json`);
    writeFileSync(out, JSON.stringify({ info, sentences: payload }));
    console.log(
      JSON.stringify({
        info,
        wrote: out,
        hashes: payload.map((row) => row.sha256),
        vectorsBase64: Buffer.from(JSON.stringify(payload.map((row) => row.values))).toString('base64'),
      }),
    );
    return;
  }

  if (mode === 'long') {
    const filler = 'the scheduler hands work to a pool of workers. '.repeat(500);
    const text = `${filler}closing remark about invoices`;
    const session = await openSession(ort, tokenizer, options);
    const rows = [];
    for (let i = 0; i < 40; i++) rows.push(await session.run(text, 'passage'));
    await session.close();
    console.log(JSON.stringify({ info, textLength: text.length, ...summarise(rows) }));
    return;
  }

  if (mode === 'time') {
    const session = await openSession(ort, tokenizer, options);
    for (let i = 0; i < 5; i++) await session.run(PASSAGE, 'passage');
    const samples = [];
    for (let i = 0; i < 50; i++) {
      const start = performance.now();
      await session.run(PASSAGE, 'passage');
      samples.push(performance.now() - start);
    }
    const passageSamples = [];
    for (const sentence of SENTENCES) {
      const start = performance.now();
      await session.run(sentence, 'passage');
      passageSamples.push(performance.now() - start);
    }
    await session.close();
    console.log(
      JSON.stringify({
        info,
        repeatedPassage: {
          samples: samples.length,
          medianMs: median(samples),
          minMs: Math.min(...samples),
          maxMs: Math.max(...samples),
        },
        twentyPassages: {
          samples: passageSamples.length,
          medianMs: median(passageSamples),
          minMs: Math.min(...passageSamples),
          maxMs: Math.max(...passageSamples),
        },
      }),
    );
    return;
  }

  throw new Error(`unknown mode ${mode}`);
}

await main();
