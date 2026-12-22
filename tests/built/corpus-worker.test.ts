import { tempDir } from '../helpers/temp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import type { IndexJobMessage } from '../../src/main/brain/index-job';
import { Store } from '../../src/main/brain/index/store';
import { builtFile } from '../helpers/built';
import { docxBuffer, pptxBuffer, xlsxBuffer } from '../helpers/ooxml-fixture';
import { pdfWithText } from '../helpers/pdf-fixture';

const built = builtFile('main/brain-worker.js');

describe('built index worker corpus formats', () => {
  it('indexes pdf, pptx, docx, xlsx, md and tex through the compiled worker', async () => {
    const base = tempDir('worker-corpus-');
    const project = join(base, 'docs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'notes.md'), '# Findings\n\nThe sample grew.\n');
    writeFileSync(join(project, 'paper.tex'), '\\section{Method}\nWe measured.\n');
    writeFileSync(join(project, 'deck.pptx'), pptxBuffer({ slides: ['Slide claim'], notes: ['Speaker aside'] }));
    writeFileSync(join(project, 'memo.docx'), docxBuffer({ heading: 'Scope', paragraphs: ['The memo body.'] }));
    writeFileSync(join(project, 'table.xlsx'), xlsxBuffer({ sheetName: 'Data', rows: [['item'], ['pear']] }));
    writeFileSync(join(project, 'paper.pdf'), pdfWithText(['Pdf claim on page one']));
    const dbPath = join(base, 'i.db');
    const messages: IndexJobMessage[] = [];
    const worker = new Worker(built, {
      workerData: {
        projectDir: project,
        dbPath,
        claudeDir: join(base, 'claude'),
        cursorDir: join(base, 'cursor'),
        projectType: 'research',
      },
    });
    await new Promise<void>((done, fail) => {
      worker.on('message', (m: IndexJobMessage) => {
        messages.push(m);
        if (m.type !== 'progress') done();
      });
      worker.on('error', fail);
      worker.on('exit', () => fail(new Error('worker exited before posting done or error')));
    });
    await worker.terminate();
    expect(messages.at(-1)).toMatchObject({ type: 'done' });
    const store = new Store(dbPath);
    try {
      expect(store.docs.search('Findings', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('measured', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('Slide', 5, ['doc-chunk']).some((d) => d.locator === 'slide:1')).toBe(true);
      expect(store.docs.search('memo', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('pear', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('Pdf', 5, ['doc-chunk']).some((d) => d.locator === 'page:1')).toBe(true);
    } finally {
      store.close();
    }
  }, 30_000);
});
