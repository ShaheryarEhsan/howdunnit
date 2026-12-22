import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../../helpers/temp';
import { fakeGit } from '../../../helpers/fake-git';
import { Store } from '../../../../src/main/brain/index/store';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { EXTRACTED_TEXT_MAX } from '../../../../src/main/brain/index/extract/limits';
import { docxBuffer, pptxBuffer, xlsxBuffer } from '../../../helpers/ooxml-fixture';
import { pdfWithText } from '../../../helpers/pdf-fixture';

const sync = (project: string, db: string, type: 'research' | 'presentation' | 'documents' | 'codebase' = 'research') =>
  syncProject({
    git: fakeGit(),
    projectDir: project,
    dbPath: db,
    claudeDir: join(project, '..', 'claude'),
    cursorDir: join(project, '..', 'cursor'),
    projectType: type,
  });

describe('corpus indexing', () => {
  it('indexes md, txt, csv, tsv, tex and bib, stores doc-chunk rows, and skips git and coding history', async () => {
    const base = tempDir('corpus-');
    const project = join(base, 'papers');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'notes.md'), '# Findings\n\nThe sample grew.\n');
    writeFileSync(join(project, 'plain.txt'), 'A plain note.\n');
    writeFileSync(join(project, 'table.csv'), 'name,n\r\napple,1\r\n');
    writeFileSync(join(project, 'table.tsv'), 'name\tn\nrow\t1\n');
    writeFileSync(join(project, 'paper.tex'), '\\section{Method}\nWe measured.\n');
    writeFileSync(join(project, 'refs.bib'), '@article{doe2020,\n  title={A Study}\n}\n');
    writeFileSync(join(project, 'code.ts'), 'export const n = 1;\n');
    const db = join(base, 'i.db');
    const coverage = await sync(project, db, 'research');

    const store = new Store(db);
    try {
      expect(store.meta.get('project-type')).toBe('research');
      expect(store.docs.count('doc-chunk')).toBeGreaterThan(0);
      expect(store.docs.count('commit')).toBe(0);
      expect(store.docs.count('message')).toBe(0);
      expect(coverage.commits).toBe(0);
      expect(coverage.sessions.included).toBe(0);
      const docs = store.docs.search('Findings', 10, ['doc-chunk']);
      expect(
        docs.some((d) => d.locator === 'sec:Findings' && d.source.replaceAll('\\', '/').endsWith('/notes.md')),
      ).toBe(true);
      const csv = store.docs.search('apple', 10, ['doc-chunk']);
      expect(csv.some((d) => d.locator.startsWith('sheet:table.csv:'))).toBe(true);
      const tex = store.docs.search('measured', 10, ['doc-chunk']);
      expect(tex.some((d) => d.locator === 'sec:Method')).toBe(true);
      const bib = store.docs.search('Study', 10, ['doc-chunk']);
      expect(bib.some((d) => d.locator === 'bib:doe2020')).toBe(true);
    } finally {
      store.close();
    }
  });

  it('tags a draft from its path and keeps secret files out', async () => {
    const base = tempDir('corpus-role-');
    const project = join(base, 'docs');
    mkdirSync(join(project, 'drafts'), { recursive: true });
    writeFileSync(join(project, 'drafts', 'chapter_v01.md'), '# Draft\n\nNot final.\n');
    writeFileSync(join(project, '.env'), 'TOKEN=should-not-index\n');
    writeFileSync(join(project, 'server.pem'), '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n');
    writeFileSync(join(project, 'credentials.json'), '{"token":"nope"}\n');
    writeFileSync(join(project, 'final.md'), '# Final\n\nReady.\n');
    const db = join(base, 'i.db');
    await sync(project, db, 'documents');
    const store = new Store(db);
    try {
      const draft = store.files.all('repo').find((f) => f.path.endsWith('chapter_v01.md'));
      expect(draft?.info).toContain('draft');
      const chunks = store.docs.search('Not', 10, ['doc-chunk']);
      expect(chunks.some((d) => d.locator.includes('draft') || d.text.includes('Not final'))).toBe(true);
      expect(store.docs.search('should-not-index', 5).length).toBe(0);
      expect(store.files.all('repo').some((f) => f.path.endsWith('.env'))).toBe(false);
      expect(store.files.all('repo').some((f) => f.path.endsWith('.pem'))).toBe(false);
      expect(store.files.all('repo').some((f) => f.path.endsWith('credentials.json'))).toBe(false);
    } finally {
      store.close();
    }
  });

  it('caps extracted text at 512 KiB per file', async () => {
    const base = tempDir('corpus-cap-');
    const project = join(base, 'big');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'huge.md'), `# Title\n\n${'word '.repeat(200_000)}`);
    const db = join(base, 'i.db');
    await sync(project, db);
    const store = new Store(db);
    try {
      const hits = store.docs.search('word', 50, ['doc-chunk']);
      const total = hits.reduce((n, h) => n + h.text.length, 0);
      expect(total).toBeLessThanOrEqual(EXTRACTED_TEXT_MAX);
      const stored = store.files.all('repo').find((f) => f.path.endsWith('huge.md'));
      expect(stored).toBeDefined();
    } finally {
      store.close();
    }
  });

  it('skips a symlink that leaves the project and never reads a LaTeX input outside the root', async () => {
    const base = tempDir('corpus-link-');
    const project = join(base, 'paper');
    const outside = join(base, 'outside');
    mkdirSync(project, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.md'), '# Outside\n\nleaked-token-xyz\n');
    writeFileSync(join(outside, 'secret.tex'), '\\section{Leak}\nleaked-latex-xyz\n');
    symlinkSync(join(outside, 'secret.md'), join(project, 'escape.md'));
    writeFileSync(join(project, 'main.tex'), '\\section{Inside}\nVisible.\n\\input{../outside/secret}\n');
    const db = join(base, 'i.db');
    await sync(project, db);
    const store = new Store(db);
    try {
      expect(store.docs.search('leaked-token-xyz', 5).length).toBe(0);
      expect(store.docs.search('leaked-latex-xyz', 5).length).toBe(0);
      expect(store.docs.search('Visible', 5, ['doc-chunk']).length).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });

  it('indexes pptx, docx, xlsx and pdf for a corpus project', async () => {
    const base = tempDir('corpus-office-');
    const project = join(base, 'docs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'deck.pptx'), pptxBuffer({ slides: ['Deck claim'], notes: ['Note claim'] }));
    writeFileSync(join(project, 'memo.docx'), docxBuffer({ heading: 'Scope', paragraphs: ['Memo body text'] }));
    writeFileSync(join(project, 'table.xlsx'), xlsxBuffer({ sheetName: 'Data', rows: [['item'], ['pear']] }));
    writeFileSync(join(project, 'paper.pdf'), pdfWithText(['Pdf body text']));
    const db = join(base, 'i.db');
    await sync(project, db, 'documents');
    const store = new Store(db);
    try {
      expect(store.docs.search('Deck', 5, ['doc-chunk']).some((d) => d.locator === 'slide:1')).toBe(true);
      expect(store.docs.search('Memo', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('pear', 5, ['doc-chunk']).length).toBeGreaterThan(0);
      expect(store.docs.search('Pdf', 5, ['doc-chunk']).some((d) => d.locator === 'page:1')).toBe(true);
    } finally {
      store.close();
    }
  });

  it('still indexes a codebase project as code and skips markdown documentation', async () => {
    const base = tempDir('corpus-code-');
    const project = join(base, 'app');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'README.md'), '# App\n');
    writeFileSync(join(project, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(project, 'paper.pdf'), pdfWithText(['Should stay unread']));
    writeFileSync(join(project, 'memo.docx'), docxBuffer({ heading: 'Hidden', paragraphs: ['Office unread'] }));
    const db = join(base, 'i.db');
    const coverage = await sync(project, db, 'codebase');
    expect(coverage.repo.skipped.documentation ?? 0).toBeGreaterThan(0);
    const codeStore = new Store(db);
    try {
      expect(codeStore.docs.search('unread', 5).length).toBe(0);
    } finally {
      codeStore.close();
    }
    const store = new Store(db);
    try {
      expect(store.meta.get('project-type')).toBe('codebase');
      expect(store.docs.count('code')).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });
});
