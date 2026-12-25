// Links between entries (field type "ref"). A ref stores the translation group of its target, so an entry in another language
// finds the target in its own language. A category can name the one above it with such a field too.
import { fail } from './errors.js';
import type { Entry, EntryOutline, ItemType } from './schema.js';
import { inLoop } from './urls.js';

/** Groups stored in a ref field: one text, or a list when the field has many: true. */
export const refGroups = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x !== '');

/** What the entries of a list are looked up by, made once for each list: a page can have hundreds of links. The first of several with one name counts. */
interface Lookup<E> { targets: Map<string, E>; names: Map<string, string> }
const lookups = new WeakMap<EntryOutline[], Lookup<EntryOutline>>();
function lookup<E extends EntryOutline>(entries: E[]): Lookup<E> {
  let x = lookups.get(entries) as Lookup<E> | undefined;
  if (!x) {
    lookups.set(entries, (x = { targets: new Map(), names: new Map() }));
    for (const e of entries) {
      const target = `${e.type}|${e.locale}|${e.group}`;
      if (!x.targets.has(target)) x.targets.set(target, e);
      for (const name of [`group|${e.type}|${e.group}`, `id|${e.type}|${e.id}`, `slug|${e.type}|${e.locale}|${e.slug}`, `slug|${e.type}|${e.slug}`]) if (!x.names.has(name)) x.names.set(name, e.group);
    }
  }
  return x;
}

/** The targets of a ref in `locale`; a target without a version in that locale is left out. */
export const refTargets = (entries: Entry[], type: string, v: unknown, locale: string): Entry[] =>
  refGroups(v).flatMap((g) => lookup(entries).targets.get(`${type}|${locale}|${g}`) ?? []);

/**
 * Refuse to take `target` away while other entries name it. A ref holds the translation group: while another language has the
 * target too, only entries in its own language use this one.
 */
export function checkUnused(target: Entry, entries: Entry[], types: Map<string, ItemType>): void {
  const { id, type, group, locale } = target;
  const translated = entries.some((x) => x.type === type && x.group === group && x.id !== id);
  const users = entries.filter((x) => x.id !== id && (!translated || x.locale === locale)
    && types.get(x.type)?.fields.some((f) => f.type === 'ref' && f.to === type && refGroups(x.fields[f.name]).includes(group)));
  if (users.length) fail('entry_in_use', `"${target.title}" is used by ${users.length === 1 ? '1 entry' : `${users.length} entries`}: ${users.slice(0, 20).map((x) => `"${x.title}" (${x.id})`).join(', ')}${users.length > 20 ? ', …' : ''}.`, 'Take it out of their fields first (entries.update {id, fields}), or delete them.', 'id',
    { title: target.title, total: users.length, users: users.slice(0, 20).map(({ id, title, type }) => ({ id, title, type })) });
}

/** Ref fields that point to an item type which is not there. */
const danglingRefs = (types: Map<string, ItemType>) => [...types].flatMap(([type, t]) => t.fields.flatMap((f) => (f.type === 'ref' && f.to && !types.has(f.to) ? [{ type, field: f.name, to: f.to }] : [])));

/** Refuse a change after which a ref field points to an item type that is not there. A field that did so before the change may stay. */
export function checkRefTypes(before: Map<string, ItemType>, after: Map<string, ItemType>): void {
  const had = new Set(danglingRefs(before).map((x) => JSON.stringify(x)));
  const lost = danglingRefs(after).filter((x) => !had.has(JSON.stringify(x)));
  if (!lost.length) return;
  const { to, type } = lost[0]!;
  const users = lost.filter((x) => x.to === to);
  fail('type_in_use', `Item type "${to}" is needed by ${users.length === 1 ? 'a ref field' : `${users.length} ref fields`}: ${users.map((x) => `"${x.field}" of type "${x.type}"`).join(', ')}.`,
    `First take the field out of "${type}", or let it point to another type ("to"): types.set with the whole definition.`, undefined, { name: before.get(to)?.name ?? to });
}

/** Translation group of the entry that a group, id or slug names; a slug of `locale` goes before one of another locale. */
export function resolveRef(entries: EntryOutline[], type: string, value: string, locale: string): string | undefined {
  const { names } = lookup(entries);
  return names.get(`group|${type}|${value}`) ?? names.get(`id|${type}|${value}`) ?? names.get(`slug|${type}|${locale}|${value}`) ?? names.get(`slug|${type}|${value}`);
}

// ---- categories below others ----
type Linked = { entries: Entry[]; types: Map<string, ItemType> };

/** Whether the entries of a type can stand below each other: categories with a ref field `parent` to their own type. */
export function nests(types: Map<string, ItemType>, type: string | undefined): boolean {
  const t = types.get(type ?? '');
  return t?.kind === 'category' && t.fields.some((f) => f.name === 'parent' && f.type === 'ref' && f.to === type && !f.many);
}
const parentOf = (e: Entry | undefined): string | undefined => refGroups(e?.fields.parent)[0];

/** A category and those above it in its language, the nearest first. Where an older release let them lead in a circle it ends. */
export function withParents(d: Linked, e: Entry): Entry[] {
  const out = [e];
  if (nests(d.types, e.type)) for (let up = refTargets(d.entries, e.type, parentOf(e), e.locale)[0]; up && !out.includes(up); up = refTargets(d.entries, e.type, parentOf(up), e.locale)[0]) out.push(up);
  return out;
}

/** The groups that an entry counts for in a ref field: those that it names, and the categories above them. The field `parent` itself names the one above alone. */
export function countsFor(d: Linked, e: Entry, f: ItemType['fields'][number]): string[] {
  const groups = refGroups(e.fields[f.name]);
  if (!nests(d.types, f.to) || (f.name === 'parent' && f.to === e.type)) return groups;
  return [...new Set(groups.flatMap((g) => { const c = refTargets(d.entries, f.to!, g, e.locale)[0]; return c ? withParents(d, c).map((x) => x.group) : [g]; }))];
}

/** Whether the parents of a category lead back to it. */
const belowItself = (d: Linked, e: Entry): boolean => nests(d.types, e.type) && inLoop(e.group, (g) => parentOf(refTargets(d.entries, e.type, g, e.locale)[0]));
/** The categories whose parents lead back to them. */
export const circled = (d: Linked): Entry[] => d.entries.filter((e) => belowItself(d, e));
/** Refuse a category that would be above its own parent. */
export function checkAbove(d: Linked, e: Entry): void {
  if (belowItself(d, e)) fail('invalid_parent', `"${e.title}" (${e.id}) would be above its own parent.`, `Choose one that is not below it, or none: entries.update {"id":"${e.id}","fields":{"parent":null}}.`, 'fields.parent', { of: 'entry' });
}
/** Entries without a circle of parents: in each the first of the list goes to the top. */
export function uncircled(d: Linked): Entry[] {
  let entries = d.entries;
  for (const e of d.entries) if (belowItself({ types: d.types, entries }, e)) entries = entries.map((x) => { const { parent: _, ...fields } = x.fields; return x === e ? { ...x, fields } : x; });
  return entries;
}
