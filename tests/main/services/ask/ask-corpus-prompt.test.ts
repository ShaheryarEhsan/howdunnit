import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { syncProject } from '../../../../src/main/brain/sync-project';
import { fakeGit } from '../../../helpers/fake-git';
import { createFixtureProject } from '../../../helpers/fixture-project';
import { markPrepared } from '../../../helpers/mark-prepared';
import { tempDir } from '../../../helpers/temp';
import type { LlmProvider } from '../../../../src/main/services/llm/provider';
import type { LlmEvent, LlmRequest, ProjectType } from '../../../../src/shared/types';
import { RULES_LABELLED, RULES_NATIVE } from '../../../../src/main/brain/answer/prompt';
import { profileOf } from '../../../../src/shared/project-profiles';

vi.mock('electron', () => ({
  app: { getPath: () => '', isPackaged: false },
  safeStorage: {},
  dialog: {},
  shell: {},
  ipcMain: { handle: vi.fn() },
  BrowserWindow: class {},
}));

import { askQuestion, type AskDeps, type AskSink } from '../../../../src/main/services/ask/ask';
import { runAnswer } from '../../../../src/main/services/ask/answer-runner';

function stub(seen: LlmRequest[], native: boolean): LlmProvider {
  return {
    id: 'stub',
    displayName: 'stub',
    needsApiKey: false,
    capabilities: {
      nativeCitations: native,
      promptCaching: false,
      streaming: true,
      toolUse: true,
      strictTools: false,
      cachedAgentSteps: false,
      storeOptOut: false,
    },
    listModels: async () => [],
    verify: async () => ({ ok: true }),
    async *stream(req): AsyncIterable<LlmEvent> {
      seen.push(req);
      yield { type: 'delta', text: 'The sample grew.' };
      yield { type: 'usage', inputTokens: 1, outputTokens: 1 };
      yield { type: 'done', end: 'complete' };
    },
  };
}

async function askCorpus(type: ProjectType, native: boolean): Promise<string> {
  const base = tempDir(`ask-${type}-`);
  const project = join(base, 'papers');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'notes.md'), '# Findings\n\nThe sample grew in March.\n');
  const dbPath = join(base, 'index.db');
  await syncProject({
    git: fakeGit(),
    projectDir: project,
    dbPath,
    claudeDir: join(base, 'claude'),
    cursorDir: join(base, 'cursor'),
    projectType: type,
  });
  markPrepared(dbPath);
  const seen: LlmRequest[] = [];
  const provider = stub(seen, native);
  const deps: AskDeps = {
    project: (id) => (id === 'p1' ? { path: project } : undefined),
    indexPath: () => dbPath,
    settings: () => ({ llm: { provider: provider.id, model: 'm', maxTokens: 700 } }),
    capabilities: () => provider.capabilities,
    cancel: () => {},
    isIndexing: () => false,
    run: (sink, request) =>
      runAnswer(sink, request, {
        providerId: provider.id,
        getProvider: () => provider,
        contextFor: () => ({ apiKey: null }),
        stallMs: 15_000,
        stallCheckMs: 3_000,
      }),
  };
  const sink: AskSink = { delta: () => {}, reference: () => {}, done: () => {}, error: () => {} };
  await askQuestion({ projectId: 'p1', question: 'When did the sample grow?', sink }, deps);
  expect(seen).toHaveLength(1);
  return seen[0]!.system[0]!.text;
}

describe('askQuestion sends the project type with the answer request', () => {
  it.each(['research', 'presentation', 'documents'] as const)(
    'sends the %s answer brief, not the codebase brief',
    async (type) => {
      const text = await askCorpus(type, true);
      expect(text.startsWith(profileOf(type).prompts.answerRole)).toBe(true);
      expect(text).not.toBe(RULES_NATIVE);
      expect(text).not.toContain(RULES_NATIVE.slice(0, 40));
    },
  );

  it('keeps the codebase brief when the project is a codebase', async () => {
    const fx = createFixtureProject(tempDir('ask-codebase-'));
    const dbPath = join(fx.base, 'index.db');
    await syncProject({ git: fakeGit(), projectDir: fx.project, dbPath, claudeDir: fx.claudeDir });
    markPrepared(dbPath);
    const seen: LlmRequest[] = [];
    const provider = stub(seen, false);
    const deps: AskDeps = {
      project: (id) => (id === 'p1' ? { path: fx.project } : undefined),
      indexPath: () => dbPath,
      settings: () => ({ llm: { provider: provider.id, model: 'm', maxTokens: 700 } }),
      capabilities: () => provider.capabilities,
      cancel: () => {},
      isIndexing: () => false,
      run: (sink, request) =>
        runAnswer(sink, request, {
          providerId: provider.id,
          getProvider: () => provider,
          contextFor: () => ({ apiKey: null }),
          stallMs: 15_000,
          stallCheckMs: 3_000,
        }),
    };
    const sink: AskSink = { delta: () => {}, reference: () => {}, done: () => {}, error: () => {} };
    await askQuestion({ projectId: 'p1', question: 'Where do we claim jobs from the queue?', sink }, deps);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.system[0]!.text).toBe(RULES_LABELLED);
  });
});
