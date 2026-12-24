// What one change did to a record, as a person reads it: the lines that differ, without tags. A section is a list of its headings,
// paragraphs, links and pictures; any other record is a list of its fields, and a field with HTML is read like a section.
import { sectionTexts, type GroupKind } from './sectionText';

/** `kind` and `level`: a text in HTML. `field`: the name of a field, or none for the items of a list like a menu. */
export interface Line { kind?: GroupKind | 'href' | 'alt'; level?: number; field?: string; text: string }

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null;
/** The times of saving are not what somebody changed. */
const fieldsOf = (v: object) => Object.entries(v).filter(([k]) => k !== 'updatedAt' && k !== 'createdAt');

function htmlLines(html: string): Line[] {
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

function fieldLines(v: unknown, field?: string): Line[] {
  if (v === null || v === undefined || v === '') return [];
  if (typeof v === 'string' && /<\/?[a-z][^>]*>/i.test(v)) return htmlLines(v);
  if (!isObject(v)) return String(v).split('\n').map((text) => ({ field, text }));
  const under = (k: string) => (field ? `${field}.${k}` : k);
  if (!Array.isArray(v)) return fieldsOf(v).flatMap(([k, x]) => fieldLines(x, under(k)));
  if (!v.some(isObject)) return v.length ? [{ field, text: v.join(' · ') }] : [];
  // One line for each item, so that a changed address still says which link it belongs to.
  return v.flatMap((item) => {
    if (!isObject(item) || Array.isArray(item)) return fieldLines(item, field);
    const [plain, nested] = [false, true].map((n) => fieldsOf(item).filter(([, x]) => isObject(x) === n)) as [[string, unknown][], [string, unknown][]];
    return [...(plain.length ? [{ field, text: plain.map(([k, x]) => `${k}: ${x}`).join(' · ') }] : []), ...nested.flatMap(([k, x]) => fieldLines(x, under(k)))];
  });
}

function linesOf(record: string): Line[] {
  try { const v: unknown = JSON.parse(record); if (isObject(v)) return fieldLines(v); } catch { /* HTML */ }
  return htmlLines(record);
}

/** The lines before and after a change that the other side does not have; null: the record was not there. */
export function changedLines(before: string | null, after: string | null): { before: Line[] | null; after: Line[] | null } {
  if (before === null || after === null) return { before: before === null ? null : linesOf(before), after: after === null ? null : linesOf(after) };
  let a = linesOf(before), b = linesOf(after);
  const key = (l: Line) => JSON.stringify([l.kind, l.level, l.field, l.text]);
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
