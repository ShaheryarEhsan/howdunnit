import type { ProjectType } from './types';

export const PROJECT_TYPES: readonly ProjectType[] = ['codebase', 'research', 'presentation', 'documents'];

export type IngestionMode = 'code' | 'corpus';

export type CorpusRole = 'deliverable' | 'reference' | 'draft' | 'notes';

export interface DisclosureCopy {
  /** What is read, naming this Mac or this PC. */
  read: (computer: 'Mac' | 'PC') => string;
  /** Extra sentence for corpus projects: coding history is not read. */
  history?: string;
}

export interface ProjectTypeProfile {
  type: ProjectType;
  label: string;
  description: string;
  ingestionMode: IngestionMode;
  includeDevHistory: boolean;
  extensions: readonly string[];
  maxFileBytes: number;
  buildStages: readonly string[];
  disclosureCopy: DisclosureCopy;
}

const CORPUS_EXT = ['.md', '.txt', '.csv', '.tsv', '.tex', '.bib', '.pdf', '.docx', '.pptx', '.xlsx'] as const;
const CORPUS_MAX = 25 * 1024 * 1024;
const CODE_MAX = 8 * 1024 * 1024;
const CORPUS_STAGES = ['map', 'pages', 'system'] as const;
const CODE_STAGES = ['map', 'decisions', 'pages', 'system', 'history', 'settings'] as const;

const corpusCopy = (kind: string): DisclosureCopy => ({
  read: (computer) => `Read on this ${computer}: the ${kind} documents of this folder (${CORPUS_EXT.join(', ')}).`,
  history: 'Git history and coding-assistant history are not read for this project.',
});

const PROFILES: Record<ProjectType, ProjectTypeProfile> = {
  codebase: {
    type: 'codebase',
    label: 'Codebase',
    description: 'Source code, Git history and coding-assistant history.',
    ingestionMode: 'code',
    includeDevHistory: true,
    extensions: [],
    maxFileBytes: CODE_MAX,
    buildStages: CODE_STAGES,
    disclosureCopy: {
      read: (computer) =>
        `Read on this ${computer}: the code, the git history and the Claude Code and Cursor history of this folder.`,
    },
  },
  research: {
    type: 'research',
    label: 'Research',
    description: 'Papers, notes and data tables.',
    ingestionMode: 'corpus',
    includeDevHistory: false,
    extensions: CORPUS_EXT,
    maxFileBytes: CORPUS_MAX,
    buildStages: CORPUS_STAGES,
    disclosureCopy: corpusCopy('research'),
  },
  presentation: {
    type: 'presentation',
    label: 'Presentation',
    description: 'Talk notes, outlines and source documents.',
    ingestionMode: 'corpus',
    includeDevHistory: false,
    extensions: CORPUS_EXT,
    maxFileBytes: CORPUS_MAX,
    buildStages: CORPUS_STAGES,
    disclosureCopy: corpusCopy('presentation'),
  },
  documents: {
    type: 'documents',
    label: 'Documents',
    description: 'A folder of documents and notes.',
    ingestionMode: 'corpus',
    includeDevHistory: false,
    extensions: CORPUS_EXT,
    maxFileBytes: CORPUS_MAX,
    buildStages: CORPUS_STAGES,
    disclosureCopy: corpusCopy('document'),
  },
};

export function isProjectType(value: unknown): value is ProjectType {
  return typeof value === 'string' && (PROJECT_TYPES as readonly string[]).includes(value);
}

/** A missing or unknown type is a codebase: that is how every project behaved before types existed. */
export function projectTypeOf(entry: { type?: unknown; projectType?: unknown } | null | undefined): ProjectType {
  if (isProjectType(entry?.type)) return entry.type;
  if (isProjectType(entry?.projectType)) return entry.projectType;
  return 'codebase';
}

export function profileOf(type: ProjectType | undefined): ProjectTypeProfile {
  return PROFILES[type ?? 'codebase'];
}

export function isCorpusExtension(rel: string, profile: ProjectTypeProfile = profileOf('research')): boolean {
  const base = rel.split('/').pop() ?? rel;
  const dot = base.lastIndexOf('.');
  if (dot < 0) return false;
  return profile.extensions.includes(base.slice(dot).toLowerCase());
}
