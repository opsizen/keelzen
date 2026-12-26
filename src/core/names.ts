// The names of a schema: which of them stand at a place, the first name of a value that it does not have, and the ones that somebody may have meant.
import { isPlainObject, stableJson } from './util.js';

/** A schema of zod, of which only its own description is read. */
type Shape = { def: any };

/** What a value there can be, without what is wrapped around it, like a default: an object with names, a record that takes any, a list, a text. */
export function kindsOf(schema: Shape): Shape[] {
  const { def } = schema;
  const inside: Shape[] | undefined = def.innerType ? [def.innerType] : def.type === 'union' ? def.options : def.type === 'pipe' ? [def.in] : def.type === 'lazy' ? [def.getter()] : undefined;
  return inside ? inside.flatMap(kindsOf) : [schema];
}
const objects = (schema: Shape) => kindsOf(schema).filter((x) => x.def.type === 'object');
const under = (all: Shape[], key: string): Shape[] => all.flatMap((x) => (Object.hasOwn(x.def.shape, key) ? [x.def.shape[key] as Shape] : []));
const namesOf = (all: Shape[]) => [...new Set(all.flatMap((x) => Object.keys(x.def.shape)))];

/** The names that an object at this place of a value can have; none where it is no object, or takes any. */
export function namesAt(schema: Shape, path: PropertyKey[]): string[] {
  let at = [schema];
  for (const key of path) at = at.flatMap(kindsOf).flatMap((x) => (x.def.type === 'object' ? under([x], String(key)) : x.def.type === 'array' ? [x.def.element] : x.def.type === 'record' ? [x.def.valueType] : []));
  return namesOf(at.flatMap(objects));
}

/** Every name with the ones around it, like "business.hours". */
export const allNames = (schema: Shape, before = ''): string[] => objects(schema).flatMap((x) => Object.entries(x.def.shape as Record<string, Shape>).flatMap(([k, inside]) => [before + k, ...allNames(inside, `${before}${k}.`)]));

/** Where the first name of a value stands that the schema does not have. `was`: what is stored: a name that stands there already with the same value may stay, and null takes one away. */
export function unknownName(value: unknown, schema: Shape, was?: unknown, path: string[] = []): string[] | undefined {
  const before = (k: string) => (was as Record<string, unknown> | undefined)?.[k];
  if (Array.isArray(value)) {
    const list = kindsOf(schema).find((x) => x.def.type === 'array');
    for (const [i, x] of value.entries()) { const found = list && unknownName(x, list.def.element, before(String(i)), [...path, String(i)]); if (found) return found; }
    return undefined;
  }
  const all = objects(schema);
  if (!isPlainObject(value) || !all.length) return undefined; // the schema itself says when it wants something else
  for (const [k, v] of Object.entries(value)) {
    if (v === null || (v !== undefined && stableJson(v) === stableJson(before(k)))) continue;
    const [inside] = under(all, k), found = inside ? unknownName(v, inside, before(k), [...path, k]) : [...path, k];
    if (found) return found;
  }
  return undefined;
}

/** How many letters are wrong, missing, too many or in the place of their neighbour. */
function slips(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i], [above, two] = [rows[i - 1]!, rows[i - 2]];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (same ? 0 : 1), two && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? two[j - 2]! + 1 : Infinity);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

const last = (name: string) => name.slice(name.lastIndexOf('.') + 1);
/** Those of the names that somebody may have meant with another one, up to three: the same letters, else a slip or two, else one that stands within the other. Of "business.hours" the last part counts. */
export function nearNames(wrong: string, names: string[]): string[] {
  const plain = (x: string) => last(x).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), a = plain(wrong);
  const near = names.map((name) => {
    const b = plain(name), short = Math.min(a.length, b.length), far = a === b ? 0 : slips(a, b);
    return { name, far: far <= short / 3 ? far : short > 3 && (a.includes(b) || b.includes(a)) ? 10 + far : Infinity };
  });
  const best = Math.min(...near.map((x) => x.far));
  return best === Infinity ? [] : near.filter((x) => x.far === best).slice(0, 3).map((x) => x.name);
}
/** What to send in place of a name that is none, for the `fix` of an error: the near ones, else all that there are, which `these` begins ("entries.get takes"). `also`: names of other places. */
export function rightName(wrong: string, names: string[], these: string, also: string[] = []): string {
  const ask = (near: string[]) => (near.length ? [`Did you mean ${near.map((x) => `"${x}"`).join(' or ')}?`] : []), here = ask(nearNames(wrong, names));
  return (here.length ? here : [...ask(nearNames(wrong, also)), `${these} ${names.map(last).join(', ') || 'nothing'}.`]).join(' ');
}
