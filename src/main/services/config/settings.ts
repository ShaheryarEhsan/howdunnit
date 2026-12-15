import { app } from 'electron';
import { join, dirname } from 'path';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, rmSync } from 'fs';
import type { DeepPartial, Settings } from '../../../shared/types';
import { DEFAULT_SETTINGS } from '../../../shared/constants';
import { deepMerge } from '../../../shared/merge';
import { storedModel } from '../../../shared/models';
import { isAbsoluteProjectPath, type PathRuleName } from '../../../shared/path-rules';
import { sanitizeStoredSettings } from '../../../shared/settings-schema';
import { rulesFor } from '../../brain/index/path-rules';

/**
 * Drops project entries the given rules refuse. The shared schema accepts either absolute shape, so a file
 * can hold a path from the other system; this is what removes it on load. An active id that was dropped becomes null.
 */
export function keepProjectsForPlatform(stored: DeepPartial<Settings>, rules: PathRuleName): DeepPartial<Settings> {
  if (!stored.projects) return stored;
  const projects = stored.projects.filter(
    (p): p is NonNullable<typeof p> & { path: string } => p?.path !== undefined && isAbsoluteProjectPath(p.path, rules),
  );
  const active = stored.activeProjectId;
  const activeProjectId = typeof active === 'string' && !projects.some((p) => p.id === active) ? null : active;
  return { ...stored, projects, activeProjectId };
}

/** An empty model becomes the provider's default answer model when it has one; only a provider with none keeps it empty. */
function withStoredModel(s: Settings): Settings {
  const model = storedModel(s.llm.provider, s.llm.model);
  return model === s.llm.model ? s : { ...s, llm: { ...s.llm, model } };
}

class SettingsStore {
  private path = join(app.getPath('userData'), 'settings.json');
  private cache: Settings;
  private listeners: ((s: Settings) => void)[] = [];

  constructor(rules: PathRuleName = rulesFor(process.platform).name) {
    let stored: DeepPartial<Settings> = {};
    try {
      if (existsSync(this.path)) {
        stored = keepProjectsForPlatform(sanitizeStoredSettings(JSON.parse(readFileSync(this.path, 'utf8'))), rules);
      }
    } catch (err) {
      console.error('[settings] corrupt settings.json, using defaults:', err);
    }
    // Merging the sanitized file over the defaults fills the keys the file lacks;
    // unknown or invalid keys were dropped by the sanitizer.
    this.cache = withStoredModel(deepMerge(DEFAULT_SETTINGS, stored));
  }

  subscribe(fn: (s: Settings) => void): void {
    this.listeners.push(fn);
  }

  get(): Settings {
    return this.cache;
  }

  set(patch: DeepPartial<Settings>): Settings {
    const next = withStoredModel(deepMerge(this.cache, patch));
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + '.tmp';
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 2));
      renameSync(tmp, this.path);
    } catch (err) {
      // Nothing changes when the file is not saved: the running app, the listeners and the next save all keep the last saved settings.
      try {
        rmSync(tmp, { force: true });
      } catch {
        // A locked temp file must not hide why the save failed; the error below is the one to report.
      }
      throw err;
    }
    this.cache = next;
    for (const fn of this.listeners) {
      try {
        fn(this.cache);
      } catch (err) {
        // The patch is already saved; one bad listener must not fail it or skip the rest.
        console.error('[settings] a change listener failed:', err instanceof Error ? err.name : 'error');
      }
    }
    return this.cache;
  }
}

let store: SettingsStore | null = null;

export function settings(): SettingsStore {
  if (!store) store = new SettingsStore();
  return store;
}

/** A store that uses `rules` instead of this process. Tests use it; the app uses `settings()`. */
export function openSettings(rules: PathRuleName): SettingsStore {
  return new SettingsStore(rules);
}
