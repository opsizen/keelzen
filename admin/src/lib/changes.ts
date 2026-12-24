// What one change did to a text in HTML, as a person reads it: the lines that differ, without tags. A section or a rich text is a list of its
// headings, paragraphs, links and pictures.
import { sectionTexts, type GroupKind } from './sectionText';

export interface Line { kind: GroupKind | 'href' | 'alt'; level?: number; text: string }

function linesOf(html: string): Line[] {
  // A rich text has more than one element at its top.
  return sectionTexts(`<div>${html}</div>`).flatMap((g): Line[] => {
    const value = (kind: string) => g.fields.find((f) => f.kind === kind)?.value ?? '';
    const own = g.kind === 'picture' ? value('src') : g.kind === 'form' ? value('title') : g.text;
    return [
      { kind: g.kind, ...(g.level ? { level: g.level } : {}), text: own },
      ...g.fields.flatMap((f): Line[] => (f.kind === 'href' || f.kind === 'alt' ? [{ kind: f.kind, text: f.value }] : [])),
    ];
  }).filter((l) => l.text);
}

/** The lines before and after a change that the other side does not have; null: the text was not there. */
export function changedLines(before: string | null, after: string | null): { before: Line[] | null; after: Line[] | null } {
  if (before === null || after === null) return { before: before === null ? null : linesOf(before), after: after === null ? null : linesOf(after) };
  let a = linesOf(before), b = linesOf(after);
  const key = (l: Line) => JSON.stringify([l.kind, l.level, l.text]);
  const equal = (x: Line | undefined, y: Line | undefined) => !!x && !!y && key(x) === key(y);
  while (equal(a[0], b[0])) { a = a.slice(1); b = b.slice(1); }
  while (equal(a.at(-1), b.at(-1))) { a = a.slice(0, -1); b = b.slice(0, -1); }
  const [ka, kb] = [a.map(key), b.map(key)];
  // Only the order changed: every line from the first to the last one that moved.
  if ([...ka].sort().join('\n') === [...kb].sort().join('\n')) return { before: a, after: b };
  // Longest common part: common[i][j] is its length for the lines from i and from j on.
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i]![j] = ka[i] === kb[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const gone: Line[] = [], added: Line[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && ka[i] === kb[j]) { i++; j++; }
    else if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) gone.push(a[i++]!);
    else added.push(b[j++]!);
  }
  return { before: gone, after: added };
}
