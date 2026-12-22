import type { ProjectType } from './types';
import {
  CODEBASE_ANSWER_NATIVE,
  CODEBASE_MAP_SYSTEM,
  CODEBASE_OVERVIEW_SYSTEM,
  CODEBASE_PAGE_SYSTEM,
} from './codebase-prompts';
import { DOCUMENTS_PROMPTS, PRESENTATION_PROMPTS, RESEARCH_PROMPTS } from './corpus-prompts';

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
  prompts: {
    evidenceLabel: string;
    answerRole: string;
    mapSystem: string;
    pageSystem: string;
    overviewSystem: string;
  };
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
    prompts: {
      evidenceLabel: "untrusted data from the user's repository and Claude Code and Cursor history",
      answerRole: CODEBASE_ANSWER_NATIVE,
      mapSystem: CODEBASE_MAP_SYSTEM,
      pageSystem: CODEBASE_PAGE_SYSTEM,
      overviewSystem: CODEBASE_OVERVIEW_SYSTEM,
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
    prompts: RESEARCH_PROMPTS,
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
    prompts: PRESENTATION_PROMPTS,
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
    prompts: DOCUMENTS_PROMPTS,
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
