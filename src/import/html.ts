// The HTML of an old website as a tree, within bounds: what the rules for broken HTML make of a text can have a thousand times its size, and while one text is
// read nobody else gets an answer from this server.
import { defaultTreeAdapter, parse, parseFragment } from 'parse5';
import { fail } from '../core/errors.js';

type Node = any;
/** So deep browsers put elements into each other, and no deeper. So many elements or lines one text may have, which is some hundred times what a long article has. */
const DEEP = 512, MANY = 200_000;
const FIX = 'Open it on the old website in the editor and save it, which closes what stands open.';
const tooLong = (what: string) => fail('broken_html', `It has more than ${MANY} ${what}.`, 'Divide it on the old website into several articles.');
export const checkLines = (text: string): void => { if (text.split('\n', MANY + 1).length > MANY) tooLong('lines'); };

/** `page`: a whole page, as a browser reads it that runs scripts. Else a part of one, with what stands there for browsers without them. */
export function treeOf(html: string, page = false): Node {
  // What nobody has closed begins again in every paragraph behind it. No element has less than two letters.
  const most = html.length / 2 + 1000;
  let n = 0;
  const treeAdapter: typeof defaultTreeAdapter = {
    ...defaultTreeAdapter,
    createElement: (...x) => (++n > most ? fail('broken_html', 'Its HTML is broken: hundreds of elements are never closed.', FIX) : n > MANY ? tooLong('elements') : defaultTreeAdapter.createElement(...x)),
  };
  const root: Node = page ? parse(html, { treeAdapter }) : parseFragment(html, { treeAdapter, scriptingEnabled: false });
  for (let level: Node[] = [root], deep = 0; level.length; deep++) {
    if (deep > DEEP) fail('broken_html', `Its HTML is broken: more than ${DEEP} elements stand inside each other.`, FIX);
    level = level.flatMap((n) => n.childNodes ?? []);
  }
  return root;
}
