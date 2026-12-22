import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../../helpers/temp';
import { fakeGit } from '../../../helpers/fake-git';
import { Store } from '../../../../src/main/brain/index/store';
import { SCHEMA_VERSION } from '../../../../src/main/brain/index/store/schema';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { sanitizeStoredSettings } from '../../../../src/shared/settings-schema';
import { projectTypeOf } from '../../../../src/shared/project-profiles';

describe('legacy projects without a type', () => {
  it('loads settings.json without type and a v1 index without meta project-type as codebase', async () => {
    const stored = sanitizeStoredSettings({
      projects: [{ id: 'abcd1234abcd1234', name: 'legacy', path: '/tmp/legacy-app' }],
    });
    expect(projectTypeOf(stored.projects?.[0])).toBe('codebase');

    const base = tempDir('legacy-type-');
    const project = join(base, 'app');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'README.md'), '# Example\n\nA service.\n');
    writeFileSync(join(project, 'src', 'queue.ts'), 'export function claimJobs() { return 1; }\n');
    const db = join(base, 'index.db');

    const before = new Store(db);
    try {
      expect(before.meta.get('project-type')).toBeUndefined();
    } finally {
      before.close();
    }

    const coverage = await syncProject({
      git: fakeGit(),
      projectDir: project,
      dbPath: db,
      claudeDir: join(base, 'claude'),
      cursorDir: join(base, 'cursor'),
    });

    const store = new Store(db);
    try {
      expect(store.meta.get('project-type') ?? 'codebase').toBe('codebase');
      expect(coverage.repo.skipped.documentation ?? 0).toBeGreaterThan(0);
      expect(coverage.repo.files).toBeGreaterThan(0);
      expect(store.docs.count('code')).toBeGreaterThan(0);
      expect(store.docs.count('doc-chunk')).toBe(0);
    } finally {
      store.close();
    }

    const again = new Store(db);
    try {
      expect(SCHEMA_VERSION).toBe(1);
    } finally {
      again.close();
    }
  });
});
