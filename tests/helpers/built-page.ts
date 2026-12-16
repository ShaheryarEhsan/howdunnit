import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface BuiltPage {
  /** Absolute renderer folder for this operating system. */
  rendererDir: string;
  /** `file:` URL of one page inside that folder. A query or hash on `page` stays on the URL. */
  pageUrl: string;
}

/**
 * A built renderer folder and the `file:` URL of one page inside it, for this operating system.
 * `page` is a slash-separated path under `rendererDir` and may end with a query or a hash.
 */
export function builtPage(rendererDir: string, page: string): BuiltPage {
  const cut = page.search(/[?#]/);
  const rel = cut < 0 ? page : page.slice(0, cut);
  const suffix = cut < 0 ? '' : page.slice(cut);
  return { rendererDir, pageUrl: pathToFileURL(join(rendererDir, rel)).href + suffix };
}
