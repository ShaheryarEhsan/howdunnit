import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { built, launchApp, mainPage, showAsk, showProject, removeTempDir } from './helpers';
import { tempDir } from '../helpers/temp';
import { pptxBuffer } from '../helpers/ooxml-fixture';
import { pdfWithText } from '../helpers/pdf-fixture';

test.describe('presentation corpus flow', () => {
  test.skip(!built && !process.env.CI, 'run `npm run build` first');
  test.beforeAll(() => {
    if (!built && process.env.CI) throw new Error('out/main/index.js is missing: run `npm run build` before test:e2e');
  });

  test('connects a Presentation folder, prepares it, and cites a document locator', async () => {
    test.setTimeout(180_000);
    const base = tempDir('howdunnit-corpus-');
    const project = join(base, 'talk');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'outline.md'), '# Takeaway\n\nThe queue stays local.\n');
    writeFileSync(join(project, 'figures.csv'), 'item,n\nlocal,3\n');
    writeFileSync(join(project, 'deck.pptx'), pptxBuffer({ slides: ['Keep the queue local'], notes: ['Say local'] }));
    writeFileSync(join(project, 'handout.pdf'), pdfWithText(['Handout: the queue stays local']));
    const userData = join(base, 'userData');
    mkdirSync(userData, { recursive: true });
    const app = await launchApp(userData, {
      HOWDUNNIT_E2E: '1',
      HOWDUNNIT_E2E_PICK_FOLDER: project,
    });
    try {
      const main = await mainPage(app);
      await main.evaluate(() =>
        window.howdunnit.settingsSet({ setupDone: true, llm: { provider: 'fake', model: 'fake-model' } }),
      );
      await showProject(main);
      await main.getByRole('radio', { name: 'Presentation' }).check();
      await main.evaluate(() => window.howdunnit.projectPick('presentation'));
      await expect(main.getByTestId('project-card')).toBeVisible();
      await main.getByTestId('read-project').click();
      await main.getByTestId('prepare-project').click();
      await expect(main.getByTestId('card-status')).toHaveText('Ready', { timeout: 90_000 });
      await showAsk(main);
      await main.getByTestId('ask-input').fill('Where does the queue stay?');
      await main.getByTestId('ask-submit').click();
      await expect(main.getByTestId('answer-text')).toBeVisible({ timeout: 30_000 });
      const sources = main.getByTestId('source-file');
      await expect(sources.first()).toBeVisible();
      await expect(sources.first()).toContainText(/outline\.md|figures\.csv|deck\.pptx|handout\.pdf/);
      const cited = (await sources.allTextContents()).join('\n');
      expect(cited).toMatch(/§|Slide |p\. |Sheet /);
      expect(cited).not.toMatch(/\b(?:sec|sheet|slide|page):/);
      const system = await app.evaluate(
        () => (globalThis as { __howdunnitAnswerSystem?: string }).__howdunnitAnswerSystem ?? '',
      );
      expect(system.length).toBeGreaterThan(0);
      expect(system).not.toContain('You are one of the people who built this software project');
    } finally {
      await app.close();
      removeTempDir(base);
    }
  });
});
