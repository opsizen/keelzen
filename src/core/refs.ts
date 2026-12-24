// Links between entries (field type "ref"). A ref stores the translation group of its target, so an entry in another language
// finds the target in its own language.
import { fail } from './errors.js';
import type { Entry, ItemType } from './schema.js';

/** Groups stored in a ref field: one text, or a list when the field has many: true. */
export const refGroups = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x !== '');

/** The targets of a ref in `locale`; a target without a version in that locale is left out. */
export const refTargets = (entries: Entry[], type: string, v: unknown, locale: string): Entry[] =>
  refGroups(v).flatMap((g) => entries.find((e) => e.type === type && e.group === g && e.locale === locale) ?? []);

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
export function resolveRef(entries: Entry[], type: string, value: string, locale: string): string | undefined {
  const all = entries.filter((e) => e.type === type);
  return (all.find((e) => e.group === value) ?? all.find((e) => e.id === value)
    ?? all.find((e) => e.slug === value && e.locale === locale) ?? all.find((e) => e.slug === value))?.group;
}
