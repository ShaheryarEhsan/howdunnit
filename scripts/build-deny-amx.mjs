// Builds the linux-x64 AMX guard. Other platforms exit without doing anything.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'linux' || process.arch !== 'x64') {
  process.exit(0);
}

const out = join(root, 'out', 'native', 'linux-x64', 'deny-amx.node');
mkdirSync(dirname(out), { recursive: true });
execFileSync(
  'gcc',
  [
    '-shared',
    '-fPIC',
    `-I${join(root, 'node_modules', 'node-api-headers', 'include')}`,
    '-o',
    out,
    join(root, 'src', 'main', 'brain', 'embed', 'deny-amx.c'),
  ],
  { stdio: 'inherit' },
);
