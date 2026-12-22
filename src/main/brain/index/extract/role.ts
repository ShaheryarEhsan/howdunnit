import type { CorpusRole } from '../../../../shared/project-profiles';

/** Role of a corpus file from its path and name. */
export function corpusRoleOf(rel: string): CorpusRole {
  const lower = rel.replaceAll('\\', '/').toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (/(^|\/)(drafts?|archive)\//.test(lower) || /_v\d+/.test(base) || /(^|[._-])draft([._-]|$)/.test(base))
    return 'draft';
  if (/(^|\/)(refs?|references?|bibliography)\//.test(lower) || base.endsWith('.bib')) return 'reference';
  if (/(^|\/)notes?\//.test(lower) || /^notes?\./.test(base)) return 'notes';
  return 'deliverable';
}
