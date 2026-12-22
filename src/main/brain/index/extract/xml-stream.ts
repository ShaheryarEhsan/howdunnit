import { SaxesParser } from 'saxes';
import { MAX_XML_DEPTH, type ExtractSkip } from './result';

export interface XmlHandlers {
  open?(name: string, attrs: Record<string, string>): void;
  close?(name: string): void;
  text?(text: string): void;
}

/** Stream-parse XML. A DOCTYPE, a parse error, or depth past 64 aborts as unsafe or corrupt. */
export function parseXml(xml: string, handlers: XmlHandlers): { skip?: ExtractSkip } {
  const parser = new SaxesParser({ xmlns: false });
  let depth = 0;
  let skip: ExtractSkip | undefined;
  parser.on('doctype', () => {
    skip = 'unsafe-archive';
    throw new Error('doctype');
  });
  parser.on('error', () => {
    skip ??= 'corrupt';
  });
  parser.on('opentag', (tag) => {
    if (skip) return;
    depth++;
    if (depth > MAX_XML_DEPTH) {
      skip = 'unsafe-archive';
      return;
    }
    handlers.open?.(tag.name, tag.attributes as Record<string, string>);
  });
  parser.on('closetag', (tag) => {
    if (skip) return;
    handlers.close?.(tag.name);
    depth = Math.max(0, depth - 1);
  });
  parser.on('text', (text) => {
    if (!skip) handlers.text?.(text);
  });
  try {
    parser.write(xml).close();
  } catch {
    skip ??= 'corrupt';
  }
  return skip ? { skip } : {};
}

/** Local name of a possibly prefixed tag (`a:t` stays `a:t` when xmlns is off). */
export const localName = (name: string): string => {
  const cut = name.indexOf(':');
  return cut >= 0 ? name.slice(cut + 1) : name;
};
