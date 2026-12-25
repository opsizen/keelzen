// The form of an article: entry → form, form → input of entries.create and entries.update with only what changed.
import { coerceField, dayIn, mergeTyped, refValues, same, today, type Entry, type ItemType } from '../screens/shared';
import { statusOf, type Shown } from './records';

export interface ArticleForm {
  title: string;
  slug: string;
  /** All of its address, for an entry that has one of its own; else empty. */
  path: string;
  status: Shown;
  /** YYYY-MM-DD in the time zone of the site. */
  date: string;
  seoTitle: string;
  seoDescription: string;
  /** Text of each field; refs are lists of translation groups, bool is a boolean. */
  fields: Record<string, unknown>;
}

export function articleForm(type: ItemType, e: Entry | null, tz: string): ArticleForm {
  return {
    title: e?.title ?? '', slug: e?.slug ?? '', path: (e?.ownPath && e.path) || '', status: e?.status ?? 'draft', date: e ? (e.date ? dayIn(e.date, tz) : '') : today(tz),
    seoTitle: e?.seo?.title ?? '', seoDescription: e?.seo?.description ?? '',
    fields: Object.fromEntries(type.fields.map((f) => {
      const v = e?.fields[f.name];
      return [f.name, f.type === 'ref' ? refValues(v) : f.type === 'bool' ? !!v : v === undefined || v === null ? '' : String(v)];
    })),
  };
}

export const sameForm = (a: ArticleForm, b: ArticleForm) => same(a, b);

/** Input for the server. With `base` (an existing article) only what differs from it; an emptied value deletes the stored one. */
export function articleInput(type: ItemType, f: ArticleForm, base: ArticleForm | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const changed = (k: Exclude<keyof ArticleForm, 'fields'>) => !base || f[k] !== base[k];
  if (changed('title')) out.title = f.title.trim();
  if (changed('slug') && f.slug.trim()) out.slug = f.slug.trim();
  if (changed('path') && (f.path.trim() || base)) out.path = f.path.trim() || null;
  if (!base || statusOf(f.status) !== base.status) out.status = statusOf(f.status);
  // A stored date may hold a time; it stays unless another day is chosen.
  if (changed('date') && (f.date || base)) out.date = f.date || null;
  const seo: Record<string, unknown> = {};
  if (changed('seoTitle') && (f.seoTitle || base)) seo.title = f.seoTitle.trim() || null;
  if (changed('seoDescription') && (f.seoDescription || base)) seo.description = f.seoDescription.trim() || null;
  if (Object.keys(seo).length) out.seo = seo;
  const fields: Record<string, unknown> = {};
  for (const t of type.fields) {
    const v = f.fields[t.name];
    if (base && same(v, base.fields[t.name])) continue;
    const typed = t.type === 'ref' ? ((v as string[]).length ? (t.many ? v : (v as string[])[0]) : null) : coerceField(t, v as string | boolean);
    if (typed !== null || base) fields[t.name] = typed;
  }
  if (Object.keys(fields).length) out.fields = fields;
  return out;
}

/** After a save the form shows what the server stored, except where somebody typed on since the button was pressed, when it was `was`. */
export const mergeForm = (now: ArticleForm, was: ArticleForm, stored: ArticleForm): ArticleForm =>
  ({ ...mergeTyped(now, was, stored), fields: mergeTyped(now.fields, was.fields, stored.fields) });
