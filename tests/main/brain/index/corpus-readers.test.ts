import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../../helpers/temp';
import { fakeGit } from '../../../helpers/fake-git';
import { Store } from '../../../../src/main/brain/index/store';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { understandTools } from '../../../../src/main/brain/understand/tools';

describe('notes-writer reads of corpus files', () => {
  it('returns extracted document text through read_range', async () => {
    const base = tempDir('corpus-read-');
    const project = join(base, 'papers');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'notes.md'), '# Findings\n\nThe sample grew in March.\n');
    const db = join(base, 'i.db');
    await syncProject({
      git: fakeGit(),
      projectDir: project,
      dbPath: db,
      claudeDir: join(base, 'claude'),
      cursorDir: join(base, 'cursor'),
      projectType: 'research',
    });
    const store = new Store(db);
    try {
      const indexed = store.fileTable.indexedFile('notes.md');
      expect(indexed).toBeDefined();
      expect(indexed!.lines.some((l) => l.includes('sample grew'))).toBe(true);
      const tools = understandTools(store);
      const text = String(
        await tools.tools.read_range.execute({ path: 'notes.md', start: 1, end: 20 }, { signal: undefined }),
      );
      expect(text).toMatch(/sample grew/);
      expect(text).not.toMatch(/no stored text/);
    } finally {
      store.close();
    }
  });

  it('returns extracted pptx text through read_range', async () => {
    const { pptxBuffer } = await import('../../../helpers/ooxml-fixture');
    const base = tempDir('corpus-pptx-');
    const project = join(base, 'talk');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'deck.pptx'), pptxBuffer({ slides: ['Keep the queue local'] }));
    const db = join(base, 'i.db');
    await syncProject({
      git: fakeGit(),
      projectDir: project,
      dbPath: db,
      claudeDir: join(base, 'claude'),
      cursorDir: join(base, 'cursor'),
      projectType: 'presentation',
    });
    const store = new Store(db);
    try {
      const indexed = store.fileTable.indexedFile('deck.pptx');
      expect(indexed).toBeDefined();
      expect(indexed!.lines.some((l) => l.includes('queue local'))).toBe(true);
      const tools = understandTools(store);
      const text = String(
        await tools.tools.read_range.execute({ path: 'deck.pptx', start: 1, end: 20 }, { signal: undefined }),
      );
      expect(text).toMatch(/queue local/);
    } finally {
      store.close();
    }
  });
});
