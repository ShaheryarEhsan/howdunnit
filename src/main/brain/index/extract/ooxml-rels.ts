import { localName, parseXml } from './xml-stream';
import type { ExtractSkip } from './result';

export interface Relationship {
  id: string;
  target: string;
  type: string;
  external: boolean;
}

/** Read an OOXML .rels part. External targets are ignored by the caller. */
export function parseRelationships(xml: string): { rels: Relationship[]; skip?: ExtractSkip } {
  const rels: Relationship[] = [];
  const parsed = parseXml(xml, {
    open(name, attrs) {
      if (localName(name) !== 'Relationship') return;
      const id = attrs.Id ?? attrs.id ?? '';
      const target = attrs.Target ?? attrs.target ?? '';
      if (id === '' || target === '') return;
      rels.push({
        id,
        target,
        type: attrs.Type ?? attrs.type ?? '',
        external: (attrs.TargetMode ?? attrs.targetMode ?? '').toLowerCase() === 'external',
      });
    },
  });
  return { rels, skip: parsed.skip };
}

/** Resolve a relationship target against the directory of the part that owns the .rels file. */
export function resolveTarget(fromDir: string, target: string): string {
  const raw = target.replaceAll('\\', '/');
  const joined = raw.startsWith('/') ? raw.slice(1) : `${fromDir.replace(/\/+$/, '')}/${raw}`;
  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}
