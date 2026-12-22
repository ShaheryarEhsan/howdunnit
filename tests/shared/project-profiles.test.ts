import { describe, expect, it } from 'vitest';
import { PROJECT_TYPES, profileOf, projectTypeOf } from '../../src/shared/project-profiles';
import { projectTypeSchema } from '../../src/shared/settings-schema';
import { sanitizeStoredSettings } from '../../src/shared/settings-schema';

describe('project type profiles', () => {
  it('names the four types and defaults a missing type to codebase', () => {
    expect(PROJECT_TYPES).toEqual(['codebase', 'research', 'presentation', 'documents']);
    expect(projectTypeOf(undefined)).toBe('codebase');
    expect(projectTypeOf({})).toBe('codebase');
    expect(projectTypeOf({ type: 'research' })).toBe('research');
  });

  it('keeps codebase on the code ingestion path with development history', () => {
    const p = profileOf('codebase');
    expect(p.ingestionMode).toBe('code');
    expect(p.includeDevHistory).toBe(true);
    expect(p.label).toBe('Codebase');
  });

  it.each(['research', 'presentation', 'documents'] as const)(
    '%s uses corpus ingestion, skips development history, and allows the corpus formats',
    (type) => {
      const p = profileOf(type);
      expect(p.ingestionMode).toBe('corpus');
      expect(p.includeDevHistory).toBe(false);
      expect(p.maxFileBytes).toBe(25 * 1024 * 1024);
      expect(p.extensions).toEqual(
        expect.arrayContaining(['.md', '.txt', '.csv', '.tsv', '.tex', '.bib', '.pdf', '.docx', '.pptx', '.xlsx']),
      );
      expect(p.buildStages).not.toEqual(expect.arrayContaining(['decisions', 'history', 'settings']));
    },
  );

  it('accepts only the four type names', () => {
    expect(projectTypeSchema.safeParse('codebase').success).toBe(true);
    expect(projectTypeSchema.safeParse('research').success).toBe(true);
    expect(projectTypeSchema.safeParse('notes').success).toBe(false);
    expect(projectTypeSchema.safeParse('C:\\Windows').success).toBe(false);
  });
});

describe('stored projects without a type', () => {
  it('loads a settings.json project that has no type, so it can default to codebase', () => {
    const stored = sanitizeStoredSettings({
      projects: [{ id: 'abcd1234abcd1234', name: 'legacy', path: '/tmp/legacy' }],
    });
    expect(stored.projects).toHaveLength(1);
    expect(stored.projects?.[0]?.type).toBeUndefined();
    expect(projectTypeOf(stored.projects?.[0])).toBe('codebase');
  });

  it('keeps a stored research type', () => {
    const stored = sanitizeStoredSettings({
      projects: [{ id: 'abcd1234abcd1234', name: 'papers', path: '/tmp/papers', type: 'research' }],
    });
    expect(stored.projects?.[0]?.type).toBe('research');
  });
});
