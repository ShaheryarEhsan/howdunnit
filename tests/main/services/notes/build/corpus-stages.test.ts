import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Store } from '../../../../../src/main/brain/index/store';
import { buildNotes } from '../../../../../src/main/services/notes/build/orchestrator';
import { planPages } from '../../../../../src/main/services/notes/build/page-plan';
import { NoteTree } from '../../../../../src/main/brain/understand/tree';
import { buildDeps, newStore, seedMap, stagedAgent } from '../../../../helpers/staged-agent';
import type { BuildRun } from '../../../../../src/main/services/notes/build/build-run';

let store: Store;
beforeEach(() => {
  store = newStore();
});
afterEach(() => store.close());

describe('corpus build stages', () => {
  it('does not mine decisions or read later history for a corpus project', async () => {
    store.meta.set('project-type', 'research');
    const agent = stagedAgent();
    const r = await buildNotes(buildDeps(store, { run: agent.run }));
    expect(r.reason).toBe('finished');
    expect(agent.kinds()).not.toContain('mining');
    expect(agent.kinds().some((k) => k === 'settings-trace' || k === 'settings-final')).toBe(false);
  });

  it('does not queue a settings page for a corpus project', () => {
    store.meta.set('project-type', 'documents');
    seedMap(store);
    const run = { store, tree: new NoteTree(store) } as unknown as BuildRun;
    const plan = planPages(run);
    expect(plan?.queue.some((j) => j.id === 'settings')).toBe(false);
  });
});
