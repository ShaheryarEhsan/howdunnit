// User-visible Cursor history flows on the built app (HOWDUNNIT_E2E=1, unpackaged only).
// Discovery, parsing, WAL handling, holding incomplete chats and redaction are covered by main-process unit tests.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { encodeProjectPath } from '../../src/main/brain/index/paths';
import { createCursorFixture } from '../helpers/cursor-fixture';
import { createFixtureProject } from '../helpers/fixture-project';
import { tempDir } from '../helpers/temp';
import { built, launchApp, mainPage, removeTempDir, showAsk, showProject } from './helpers';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as {
  DatabaseSync: new (location: string, options?: { readOnly?: boolean }) => SqliteDatabase;
};

test.skip(process.platform !== 'win32', 'Cursor folder URIs are drive paths; Windows CI runs this file');
test.skip(!built && !process.env.CI, 'run `npm run build` first');
test.beforeAll(() => {
  if (!built && process.env.CI) throw new Error('out/main/index.js is missing: run `npm run build` before test:e2e');
});

async function prepare(main: Page): Promise<void> {
  await main.evaluate(() =>
    window.howdunnit.settingsSet({ setupDone: true, llm: { provider: 'fake', model: 'fake-model' } }),
  );
  await showProject(main);
  await main.evaluate(() => window.howdunnit.projectPick());
  await main.getByTestId('read-project').click();
  await main.getByTestId('prepare-project').click();
  await expect(main.getByTestId('card-status')).toHaveText('Ready', { timeout: 90_000 });
  await expect(main.getByTestId('stop-build')).toHaveCount(0, { timeout: 90_000 });
}

async function openCoverage(main: Page): Promise<ReturnType<Page['getByTestId']>> {
  await showProject(main);
  await main.getByTestId('card-menu').click();
  await main.getByTestId('menu-coverage').click();
  const coverage = main.getByTestId('coverage');
  await expect(coverage).toBeVisible();
  return coverage;
}

async function ask(main: Page, question: string): Promise<void> {
  await showAsk(main);
  await expect(main.getByTestId('ask-cancel')).toHaveCount(0);
  await main.getByTestId('ask-input').fill(question);
  await main.getByTestId('ask-submit').click();
}

test.describe('cursor history', () => {
  test('answers a question with Cursor evidence and cites that chat', async () => {
    test.setTimeout(180_000);
    const base = tempDir('e2e-cursor-ask-');
    const fx = createFixtureProject(join(base, 'fixture'));
    const userData = join(base, 'userData');
    const cursor = join(base, 'cursor');
    const claude = join(base, 'claude-empty');
    mkdirSync(userData, { recursive: true });
    mkdirSync(claude, { recursive: true });
    createCursorFixture(cursor, [
      {
        id: 'chat-retry',
        name: 'Retry policy',
        folder: fx.project,
        bubbles: [
          { role: 'user', text: 'Why did we choose a five retry cap?', createdAt: '2026-09-15T10:00:00.000Z' },
          {
            role: 'assistant',
            text: 'Five covers a blip and still fails a real outage.',
            createdAt: '2026-09-15T10:00:05.000Z',
          },
        ],
      },
    ]);
    const app = await launchApp(userData, {
      HOWDUNNIT_E2E: '1',
      HOWDUNNIT_E2E_PICK_FOLDER: fx.project,
      CLAUDE_CONFIG_DIR: claude,
      HOWDUNNIT_E2E_CURSOR_DIR: cursor,
    });
    try {
      const main = await mainPage(app);
      await prepare(main);
      await ask(main, 'Why did we choose a five retry cap?');
      await expect(main.getByTestId('answer-text')).toContainText('Fake answer from', { timeout: 30_000 });
      await expect(main.getByTestId('answer-text')).toContainText('Retry policy');
      await expect(main.getByTestId('not-found')).toHaveCount(0);
    } finally {
      await app.close();
      removeTempDir(base);
    }
  });

  test('shows a one-time notice with the added Cursor chat count on an existing index, then drops it after delivery', async () => {
    test.setTimeout(180_000);
    const base = tempDir('e2e-cursor-notice-');
    const fx = createFixtureProject(join(base, 'fixture'));
    const userData = join(base, 'userData');
    const cursor = join(base, 'cursor');
    mkdirSync(userData, { recursive: true });
    mkdirSync(cursor, { recursive: true });
    const app = await launchApp(userData, {
      HOWDUNNIT_E2E: '1',
      HOWDUNNIT_E2E_PICK_FOLDER: fx.project,
      CLAUDE_CONFIG_DIR: fx.claudeDir,
      HOWDUNNIT_E2E_CURSOR_DIR: cursor,
    });
    try {
      const main = await mainPage(app);
      await prepare(main);
      const dbFile = readdirSync(join(userData, 'projects')).find((f) => f.endsWith('.db')) as string;
      const index = new DatabaseSync(join(userData, 'projects', dbFile));
      try {
        index.prepare("DELETE FROM meta WHERE key = 'cursor-notice'").run();
      } finally {
        index.close();
      }
      createCursorFixture(cursor, [
        {
          id: 'chat-n1',
          name: 'First ledger chat',
          folder: fx.project,
          bubbles: [{ role: 'user', text: 'Why keep a local audit?', createdAt: '2026-09-15T10:00:00.000Z' }],
        },
        {
          id: 'chat-n2',
          name: 'Second ledger chat',
          folder: fx.project,
          bubbles: [{ role: 'user', text: 'Why cap queue workers?', createdAt: '2026-09-16T10:00:00.000Z' }],
        },
      ]);
      const id = (await main.evaluate(() => window.howdunnit.projectList()))[0].id as string;
      await main.evaluate((pid) => window.howdunnit.projectCatchUp(pid), id);
      await expect(main.getByTestId('card-status')).toHaveText('Ready', { timeout: 90_000 });
      await expect(main.getByTestId('stop-build')).toHaveCount(0, { timeout: 90_000 });

      const coverage = await openCoverage(main);
      const notices = await main.evaluate(async () => {
        const listed = await window.howdunnit.projectList();
        return listed[0]?.summary?.notices ?? [];
      });
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatch(/\b2\b/);
      expect(notices[0]).not.toContain(cursor);
      await expect(coverage).toContainText(notices[0]);

      // A catch-up after delivery drops the notice.
      await main.evaluate((pid) => window.howdunnit.projectCatchUp(pid), id);
      await expect(main.getByTestId('card-status')).toHaveText('Ready', { timeout: 90_000 });
      await expect(main.getByTestId('stop-build')).toHaveCount(0, { timeout: 90_000 });
      const after = await main.evaluate(async () => {
        const listed = await window.howdunnit.projectList();
        return listed[0]?.summary?.notices ?? [];
      });
      expect(after).toEqual([]);
      await expect(coverage).not.toContainText(notices[0]);
    } finally {
      await app.close();
      removeTempDir(base);
    }
  });

  test('reports a held Cursor problem without exposing paths while Claude history still indexes', async () => {
    test.setTimeout(180_000);
    const base = tempDir('e2e-cursor-bad-');
    const fx = createFixtureProject(join(base, 'fixture'));
    const memory = join(fx.claudeDir, 'projects', encodeProjectPath(fx.project), 'memory');
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, 'note.md'), 'A memory note about the queue.\n');
    const userData = join(base, 'userData');
    const cursor = join(base, 'cursor');
    mkdirSync(userData, { recursive: true });
    createCursorFixture(cursor, [
      {
        id: 'chat-a',
        name: 'Retry policy',
        folder: fx.project,
        bubbles: [{ role: 'user', text: 'Why five retries?', createdAt: '2026-09-15T10:00:00.000Z' }],
      },
    ]);
    writeFileSync(join(cursor, 'globalStorage', 'state.vscdb'), 'not a database'.repeat(40));
    const app = await launchApp(userData, {
      HOWDUNNIT_E2E: '1',
      HOWDUNNIT_E2E_PICK_FOLDER: fx.project,
      CLAUDE_CONFIG_DIR: fx.claudeDir,
      HOWDUNNIT_E2E_CURSOR_DIR: cursor,
    });
    try {
      const main = await mainPage(app);
      await prepare(main);
      const coverage = await openCoverage(main);
      const dbFile = readdirSync(join(userData, 'projects')).find((f) => f.endsWith('.db')) as string;
      const index = new DatabaseSync(join(userData, 'projects', dbFile), { readOnly: true });
      let stored: { historyProblem?: string; historyProblemSource?: string };
      try {
        const raw = index.prepare("SELECT value FROM meta WHERE key = 'coverage'").get() as { value: string };
        stored = JSON.parse(raw.value) as { historyProblem?: string; historyProblemSource?: string };
      } finally {
        index.close();
      }
      expect(stored.historyProblemSource).toBe('cursor');
      expect(stored.historyProblem).toEqual(expect.any(String));
      const summary = await main.evaluate(async () => (await window.howdunnit.projectList())[0]?.summary);
      expect(summary?.problems).toHaveLength(1);
      expect(summary?.sessions).toBe(fx.sessions);
      expect(summary?.memoryNotes).toBe(1);
      await expect(coverage).toContainText(summary!.problems[0]);
      await expect(coverage).toContainText(String(fx.sessions));
      const body = await main.locator('body').innerText();
      expect(body).not.toContain('state.vscdb');
      expect(body).not.toContain('globalStorage');
      expect(body).not.toContain(cursor);
    } finally {
      await app.close();
      removeTempDir(base);
    }
  });
});
