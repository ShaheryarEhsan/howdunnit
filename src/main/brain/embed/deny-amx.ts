import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Reason code when the prebuilt guard cannot be loaded. Callers match this, not a sentence. */
export const AMX_GUARD_MISSING = 'amx-guard-missing';

export interface AmxGuardStandIn {
  platform: NodeJS.Platform;
  arch: string;
  addonPath: string;
}

/** The guard is only meaningful on linux x64, where ONNX Runtime requests AMX. */
export function amxGuardApplies(platform: NodeJS.Platform, arch: string): boolean {
  return platform === 'linux' && arch === 'x64';
}

let installed = false;

function shippedAddonPath(): string {
  const name = join('native', 'linux-x64', 'deny-amx.node');
  // Packaged Electron keeps the addon outside the asar. That path does not depend on cwd.
  const unpacked = process.resourcesPath ? join(process.resourcesPath, 'app.asar.unpacked', 'out', name) : '';
  if (unpacked && existsSync(unpacked)) return unpacked;
  // Dev and tsx: this file is src/main/brain/embed. The bundle is out/main/chunks.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, '..', '..', '..', '..', 'out', name), join(here, '..', '..', name)];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

/**
 * On linux x64, load the prebuilt addon that stops ONNX Runtime enabling AMX.
 * A missing or broken addon logs one warning and returns. Safe to call twice.
 * No-op on every other platform and architecture.
 */
export function denyAmxForEmbedder(standIn?: AmxGuardStandIn): void {
  const platform = standIn?.platform ?? process.platform;
  const arch = standIn?.arch ?? process.arch;
  if (!amxGuardApplies(platform, arch)) return;
  if (installed) return;
  installed = true;
  try {
    const local = createRequire(import.meta.url);
    (local(standIn?.addonPath ?? shippedAddonPath()) as { install: () => void }).install();
  } catch {
    console.warn(`[embedder] ${AMX_GUARD_MISSING}`);
  }
}
