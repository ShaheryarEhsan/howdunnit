import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLS_ID,
  EMBED_DIM,
  EMBED_MODEL,
  EMBED_MODEL_DIR,
  loadEmbedder,
  SEP_ID,
  type Embedder,
} from '../../../../src/main/brain/embed/embedder';
import { ROOT, fromRoot } from '../../../helpers/paths';

const modelDir = fromRoot('resources', 'models', 'snowflake-arctic-embed-s');
let embedder: Embedder;

const dot = (a: Float32Array, b: Float32Array): number => a.reduce((sum, x, i) => sum + x * b[i], 0);
const sha256 = (file: string): string =>
  createHash('sha256')
    .update(readFileSync(join(modelDir, file)))
    .digest('hex');

beforeAll(async () => {
  embedder = await loadEmbedder(modelDir);
}, 60_000);

afterAll(async () => {
  await embedder?.close();
  await embedder?.close(); // safe to call twice
});

describe('model files', () => {
  it('have the pinned sha256 values', () => {
    expect(sha256('model_quantized.onnx')).toBe('f93ff225320628d2e88baf2a395cae791b0e3b27edf5c70bf7b312a4d3260c14');
    expect(sha256('tokenizer.json')).toBe('91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854');
    expect(sha256('tokenizer_config.json')).toBe('9ca59277519f6e3692c8685e26b94d4afca2d5438deff66483db495e48735810');
  });
});

describe('embedder', () => {
  it('names the model', () => expect(embedder.model).toBe(EMBED_MODEL));

  it('returns a unit-length vector of 384 numbers', async () => {
    const v = await embedder.embed('The nightly export runs at two in the morning.', 'passage');
    expect(v).toBeInstanceOf(Float32Array);
    expect(v).toHaveLength(EMBED_DIM);
    expect(EMBED_DIM).toBe(384);
    expect(Math.abs(Math.sqrt(dot(v, v)) - 1)).toBeLessThan(1e-4);
  });

  it('gives the same vector for the same text twice', async () => {
    const a = await embedder.embed('retry the failed upload', 'query');
    const b = await embedder.embed('retry the failed upload', 'query');
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('matches by meaning, not shared words', async () => {
    const q = await embedder.embed('how do we retry a job that failed', 'query');
    const related = await embedder.embed(
      'When a background task errors out it is attempted again up to three times with a growing wait.',
      'passage',
    );
    const unrelated = await embedder.embed(
      'The settings window lets the user pick a colour theme and a font size.',
      'passage',
    );
    expect(dot(q, related)).toBeGreaterThan(dot(q, unrelated));
  });

  it('applies the query prefix, so query and passage of one text differ', async () => {
    const q = await embedder.embed('how do we retry a job that failed', 'query');
    const p = await embedder.embed('how do we retry a job that failed', 'passage');
    expect(Array.from(q)).not.toEqual(Array.from(p));
  });

  it('embeds 20,000 characters of either kind, and a long query keeps its end, not its start', async () => {
    const filler = 'the scheduler hands work to a pool of workers. '.repeat(500);
    const long = filler.slice(0, 20_000);
    expect(long).toHaveLength(20_000);
    expect(await embedder.embed(long, 'passage')).toHaveLength(EMBED_DIM);
    expect(await embedder.embed(long, 'query')).toHaveLength(EMBED_DIM);

    const sameEndA = await embedder.embed(
      `alpha beta gamma opening words. ${filler}final question about billing`,
      'query',
    );
    const sameEndB = await embedder.embed(
      `totally different first sentence here. ${filler}final question about billing`,
      'query',
    );
    expect(Array.from(sameEndA)).toEqual(Array.from(sameEndB));
    const otherEnd = await embedder.embed(
      `alpha beta gamma opening words. ${filler}final question about holidays`,
      'query',
    );
    expect(Array.from(sameEndA)).not.toEqual(Array.from(otherEnd));
  }, 30_000);

  it('keeps the start of a long passage', async () => {
    const filler = 'the scheduler hands work to a pool of workers. '.repeat(500);
    const a = await embedder.embed(`opening about invoices. ${filler}`, 'passage');
    const b = await embedder.embed(`opening about holidays. ${filler}`, 'passage');
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it('drops the tail of a long passage', async () => {
    const filler = 'the scheduler hands work to a pool of workers. '.repeat(500);
    const a = await embedder.embed(`${filler}closing remark about invoices`, 'passage');
    const b = await embedder.embed(`${filler}closing remark about holidays`, 'passage');
    expect(Array.from(a)).toEqual(Array.from(b));
  }, 30_000);

  it('does not throw for empty text or a lone surrogate', async () => {
    expect(await embedder.embed('', 'query')).toHaveLength(EMBED_DIM);
    expect(await embedder.embed('', 'passage')).toHaveLength(EMBED_DIM);
    expect(await embedder.embed('a', 'passage')).toHaveLength(EMBED_DIM);
    expect(await embedder.embed('\ud800', 'passage')).toHaveLength(EMBED_DIM);
    expect(await embedder.embed('abc\udc00def', 'query')).toHaveLength(EMBED_DIM);
  });

  it('gives different vectors for different texts', async () => {
    const alpha = Array.from(await embedder.embed('alpha', 'passage'));
    const beta = Array.from(await embedder.embed('beta', 'passage'));
    expect(alpha).not.toEqual(beta);
  });

  // Twenty fixed passages. A second session must match the first byte for byte.
  const fixedPassages = [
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

  it('embeds the same text identically twenty times in one session', async () => {
    const long = `${'the scheduler hands work to a pool of workers. '.repeat(500)}closing remark about invoices`;
    const first = Array.from(await embedder.embed(long, 'passage'));
    for (let i = 0; i < 19; i++) {
      expect(Array.from(await embedder.embed(long, 'passage'))).toEqual(first);
    }
    const short = Array.from(await embedder.embed('retry the failed upload', 'query'));
    for (let i = 0; i < 19; i++) {
      expect(Array.from(await embedder.embed('retry the failed upload', 'query'))).toEqual(short);
    }
  }, 60_000);

  it('embeds the same text identically across sessions', async () => {
    const other = await loadEmbedder(modelDir);
    try {
      expect(fixedPassages).toHaveLength(20);
      for (const passage of fixedPassages) {
        expect(Array.from(await other.embed(passage, 'passage'))).toEqual(
          Array.from(await embedder.embed(passage, 'passage')),
        );
      }
      const long = 'a'.repeat(20_000);
      expect(Array.from(await other.embed(long, 'passage'))).toEqual(Array.from(await embedder.embed(long, 'passage')));
      expect(Array.from(await other.embed('', 'query'))).toEqual(Array.from(await embedder.embed('', 'query')));
      expect(Array.from(await other.embed('a', 'query'))).toEqual(Array.from(await embedder.embed('a', 'query')));
    } finally {
      await other.close();
    }
  }, 60_000);

  it('rejects when the model folder does not exist', async () => {
    await expect(loadEmbedder(join(modelDir, 'no-such-folder'))).rejects.toThrow();
  });
});

describe('a closed embedder', () => {
  it('rejects embed after close', async () => {
    const second = await loadEmbedder(modelDir);
    await second.close();
    await expect(second.embed('hello', 'query')).rejects.toThrow();
  }, 60_000);
});

describe('importing the module', () => {
  it('does not load onnxruntime-node until loadEmbedder is called', async () => {
    const { execFileSync } = await import('node:child_process');
    // A fresh Node process: import the module source through tsx and look at what got loaded.
    // (Checked by hand that the same probe sees 24 onnxruntime entries after loadEmbedder runs.)
    const code = [
      "import('./src/main/brain/embed/embedder.ts').then(() => {",
      '  const loaded = Object.keys(require.cache).filter((k) => /onnxruntime/i.test(k));',
      '  console.log(JSON.stringify({ loaded }));',
      '});',
    ].join('\n');
    const out = execFileSync(process.execPath, ['--import', 'tsx', '-e', code], { cwd: ROOT, encoding: 'utf8' });
    const result = JSON.parse(out.trim().split('\n').pop() ?? '{}') as { loaded: string[] };
    expect(result.loaded).toEqual([]);
  }, 60_000);

  it('names the model folder and the two special token ids', () => {
    expect(EMBED_MODEL_DIR).toBe('snowflake-arctic-embed-s');
    expect([CLS_ID, SEP_ID]).toEqual([101, 102]);
  });
});
