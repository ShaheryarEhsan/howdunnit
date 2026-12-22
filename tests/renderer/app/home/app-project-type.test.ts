import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmptyHome } from '../../../../src/renderer/app/home/EmptyHome';
import { HomeView } from '../../../../src/renderer/app/home/Home';
import { PrepareSheet } from '../../../../src/renderer/app/home/PrepareSheet';
import { IDLE_CARD_UI, ProjectCardView, type CardHandlers } from '../../../../src/renderer/app/home/ProjectCardView';
import { cardView } from '../../../../src/renderer/app/home/project-card';
import { summaryLines } from '../../../../src/renderer/app/home/coverage-lines';
import { progressView } from '../../../../src/renderer/app/home/progress-rows';
import { prepareDisclosure } from '../../../../src/main/services/project/consent-text';
import { homeProject, notesStatus } from '../../../helpers/home-fixtures';
import type { CoverageSummary } from '../../../../src/shared/types';

const noop = (): void => undefined;
const NO_HANDLERS: CardHandlers = {
  toggleMenu: noop,
  showCoverage: noop,
  askRemove: noop,
  confirmYes: noop,
  confirmNo: noop,
  fix: noop,
  stop: noop,
  stopFocus: noop,
  ask: noop,
  startMeeting: noop,
  keyDown: noop,
};

describe('project type picker', () => {
  it('offers Codebase, Research, Presentation and Documents, with Codebase selected', () => {
    const html = renderToStaticMarkup(
      React.createElement(EmptyHome, {
        onConnect: noop,
        connecting: false,
        projectType: 'codebase',
        onProjectType: noop,
      }),
    );
    expect(html).toContain('Codebase');
    expect(html).toContain('Research');
    expect(html).toContain('Presentation');
    expect(html).toContain('Documents');
    expect(html).toMatch(/checked[^>]*value="codebase"|value="codebase"[^>]*checked/);
  });

  it('does not describe a Research folder as code and coding-assistant history', () => {
    const html = renderToStaticMarkup(
      React.createElement(EmptyHome, {
        onConnect: noop,
        connecting: false,
        projectType: 'research',
        onProjectType: noop,
      }),
    );
    expect(html).not.toMatch(/reads the code and your Claude Code and Cursor history/);
    expect(html.toLowerCase()).toMatch(/document|research|paper/);
  });

  it('shows the same picker on Home when projects already exist', () => {
    const html = renderToStaticMarkup(
      React.createElement(HomeView, {
        projects: [homeProject()],
        notes: { p1: notesStatus() },
        progress: null,
        connecting: false,
        connectError: null,
        onConnect: noop,
        onChanged: noop,
        onAsk: noop,
        onPrepare: noop,
        projectType: 'codebase',
        onProjectType: noop,
      }),
    );
    expect(html).toContain('Research');
    expect(html).toContain('Documents');
  });
});

describe('project type on the card and prepare sheet', () => {
  it('shows the project type on the card', () => {
    const p = homeProject({ type: 'research' });
    const html = renderToStaticMarkup(
      React.createElement(ProjectCardView, {
        project: p,
        notes: notesStatus(),
        view: cardView(p, notesStatus(), null, false, Date.now()),
        ui: IDLE_CARD_UI,
        on: NO_HANDLERS,
      }),
    );
    expect(html).toContain('Research');
  });

  it('shows the project type on the prepare sheet', () => {
    const disclosure = prepareDisclosure({
      projectName: 'papers',
      providerId: 'anthropic',
      providerName: 'Anthropic',
      pricing: 'known',
      fingerprint: 'abcd1234abcd1234',
      notes: { consent: null, blocked: null },
      projectType: 'documents',
    });
    const html = renderToStaticMarkup(
      React.createElement(PrepareSheet, {
        disclosure,
        error: null,
        submitting: false,
        onPrepare: noop,
        onCancel: noop,
      }),
    );
    expect(html).toContain('Documents');
  });
});

describe('corpus coverage and progress', () => {
  const corpusSummary = {
    codeFiles: 6,
    skipped: [],
    tooLarge: 0,
    commits: 0,
    sessions: 0,
    sessionsKeptFromDeleted: 0,
    subagentRuns: 0,
    memoryNotes: 0,
    historyAvailable: false,
    sessionsNotUsed: 0,
    problems: [],
    tookMs: 10,
    projectType: 'research',
    documentFiles: 6,
    documentFormats: ['.md', '.csv'],
  } as CoverageSummary;

  it('lists document counts and formats and leaves coding-history lines out', () => {
    const lines = summaryLines(corpusSummary);
    const text = lines.join('\n');
    expect(text).toMatch(/\b6\b/);
    expect(text).toContain('.md');
    expect(text).not.toMatch(/Git:/);
    expect(text).not.toMatch(/Claude Code/);
  });

  it('names truncated PDF pages and pages with no text layer', () => {
    const lines = summaryLines({
      ...corpusSummary,
      truncatedPages: 2,
      pagesWithoutText: 3,
    });
    const text = lines.join('\n');
    expect(text).toMatch(/\b2\b/);
    expect(text).toMatch(/\b3\b/);
  });

  it('skips coding-history progress rows for a corpus project', () => {
    const p = homeProject({ type: 'research', indexing: true, indexed: false, summary: null });
    const view = progressView(
      p,
      notesStatus({ running: false, notes: [] }),
      { projectId: 'p1', phase: 'code' },
      Date.now(),
    );
    const labels = view?.rows.map((r) => r.label).join('\n') ?? '';
    expect(labels.toLowerCase()).toMatch(/document/);
    expect(labels).not.toMatch(/git history/i);
    expect(labels).not.toMatch(/Claude Code/);
  });

  it('lists corpus build rows without a history stage or codebase page labels', () => {
    const p = homeProject({ type: 'research', indexing: true, indexed: false, summary: null });
    const view = progressView(
      p,
      notesStatus({ running: false, notes: [] }),
      { projectId: 'p1', phase: 'code', thenBuild: true },
      Date.now(),
    );
    const labels = view?.rows.map((r) => r.label) ?? [];
    expect(labels.some((l) => /history/i.test(l))).toBe(false);
    expect(labels.join('\n')).not.toMatch(/feature page/i);
    expect(labels.join('\n')).not.toMatch(/system page/i);
    expect(view?.rows.map((r) => r.key)).toEqual(['index', 'map', 'pages', 'system']);
  });
});
