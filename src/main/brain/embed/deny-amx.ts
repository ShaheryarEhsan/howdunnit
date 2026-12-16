import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import source from './deny-amx.c?raw';

let installed = false;

/**
 * On Linux, stop ONNX Runtime enabling AMX before it is imported.
 * A preempted AMX tile register changes the vector for the same text. The AVX path does not.
 * No-op on every other system, and safe to call twice.
 */
export function denyAmxForEmbedder(): void {
  if (process.platform !== 'linux' || installed) return;
  const dir = mkdtempSync(join(tmpdir(), 'howdunnit-amx-'));
  const cFile = join(dir, 'deny-amx.c');
  const addon = join(dir, 'deny-amx.node');
  writeFileSync(cFile, source);
  const include = join(dirname(process.execPath), '..', 'include', 'node');
  execFileSync('gcc', ['-shared', '-fPIC', `-I${include}`, '-o', addon, cFile], { stdio: 'pipe' });
  const local = createRequire(import.meta.url);
  (local(addon) as { install: () => void }).install();
  installed = true;
}
