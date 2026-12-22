import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../../helpers/temp';
import { REAL_GIT_LIMIT } from '../../../helpers/real-git-limit';
import { Store } from '../../../../src/main/brain/index/store';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { runGit } from '../../../../src/main/brain/index/git';

describe('corpus discovery inside a git repo', () => {
  it(
    'indexes a gitignored document instead of dropping it as documentation',
    async () => {
      const base = tempDir('corpus-git-');
      const project = join(base, 'papers');
      mkdirSync(project, { recursive: true });
      writeFileSync(join(project, '.gitignore'), 'secret-notes.md\n');
      writeFileSync(join(project, 'secret-notes.md'), '# Hidden\n\nThe ignored draft still belongs to the corpus.\n');
      writeFileSync(join(project, 'open.md'), '# Open\n\nVisible notes.\n');
      execFileSync('git', ['init', '-q'], { cwd: project });
      const db = join(base, 'i.db');
      await syncProject({
        git: runGit,
        projectDir: project,
        dbPath: db,
        claudeDir: join(base, 'claude'),
        cursorDir: join(base, 'cursor'),
        projectType: 'documents',
      });
      const store = new Store(db);
      try {
        expect(store.docs.search('ignored', 5, ['doc-chunk']).length).toBeGreaterThan(0);
        expect(store.fileTable.indexedFile('secret-notes.md')).toBeDefined();
      } finally {
        store.close();
      }
    },
    REAL_GIT_LIMIT,
  );
});
