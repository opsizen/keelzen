// The form of an article: entry → form, form → input of entries.create and entries.update with only what changed.
import { tryDecode } from '../../../src/core/util';
import { coerceField, dayIn, refValues, today, type Entry, type ItemType } from '../screens/shared';

export interface ArticleForm {
  title: string;
  slug: string;
  status: 'draft' | 'published';
  /** YYYY-MM-DD in the time zone of the site. */
  date: string;
  seoTitle: string;
  seoDescription: string;
  /** Text of each field; refs are lists of translation groups, bool is a boolean. */
  fields: Record<string, unknown>;
}

export function articleForm(type: ItemType, e: Entry | null, tz: string): ArticleForm {
  return {
    title: e?.title ?? '', slug: e?.slug ?? '', status: e?.status ?? 'draft', date: e ? (e.date ? dayIn(e.date, tz) : '') : today(tz),
    seoTitle: e?.seo?.title ?? '', seoDescription: e?.seo?.description ?? '',
    fields: Object.fromEntries(type.fields.map((f) => {
      const v = e?.fields[f.name];
      return [f.name, f.type === 'ref' ? refValues(v) : f.type === 'bool' ? !!v : v === undefined || v === null ? '' : String(v)];
    })),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const sameForm = (a: ArticleForm, b: ArticleForm) => same(a, b);

/** Input for the server. With `base` (an existing article) only what differs from it; an emptied value deletes the stored one. */
export function articleInput(type: ItemType, f: ArticleForm, base: ArticleForm | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const changed = (k: Exclude<keyof ArticleForm, 'fields'>) => !base || f[k] !== base[k];
  if (changed('title')) out.title = f.title.trim();
  if (changed('slug') && f.slug.trim()) out.slug = f.slug.trim();
  if (changed('status')) out.status = f.status;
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

/**
 * Paths of the media files that the article uses: in its picture and address fields, and the pictures and links of its text. Whole
 * addresses only: "cover.svg.png" is not "cover.svg", and an address that is only mentioned in a text is no use of the file.
 */
export function articleFiles(type: ItemType, f: ArticleForm): Set<string> {
  const addresses = type.fields.flatMap((t) => {
    const v = String(f.fields[t.name] ?? '');
    if (t.type === 'image' || t.type === 'url') return [v];
    if (t.type !== 'richtext') return [];
    const tpl = document.createElement('template');
    tpl.innerHTML = v;
    return [...tpl.content.querySelectorAll('img[src], a[href]')].map((el) => el.getAttribute(el.localName === 'img' ? 'src' : 'href')!);
  });
  return new Set(addresses.flatMap((a) => tryDecode(/^\/media\/([^?#]+)/.exec(a)?.[1] ?? '') || []));
}

/** After saving `sent`, the form shows what the server stored, except where somebody typed on while it was saved. */
export function mergeForm(now: ArticleForm, sent: ArticleForm, stored: ArticleForm): ArticleForm {
  const pick = <T extends object>(n: T, s: T, d: T): T => Object.fromEntries(Object.keys(d).map((k) => [k, same(n[k as keyof T], s[k as keyof T]) ? d[k as keyof T] : n[k as keyof T]])) as T;
  // The status is chosen by the button that saved.
  return { ...pick(now, sent, stored), status: stored.status, fields: pick(now.fields, sent.fields, stored.fields) };
}
