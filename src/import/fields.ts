// What an old website says is not always of the form that WordPress gives it: a plugin, an old database or another program puts a number where a title belongs,
// null for a text, a list for a name. Everything from the REST API and from a file comes in here. A field of another form is missing from then on: so one odd
// article stops nobody, and nothing after this has to ask once more what a thing is.
import { sha256Hex } from '../core/sha256.js';

type Fields = Record<string, unknown>;
type Form = (x: unknown) => unknown;
const object = (x: unknown): Fields | undefined => (x && typeof x === 'object' && !Array.isArray(x) ? x as Fields : undefined);
/** Some websites write each text that is a number as one: an article with the title "2024". */
const text: Form = (x) => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : undefined);
const short: Form = (x) => (text(x) as string | undefined)?.slice(0, 1000);
const number = (x: unknown): number | undefined => { const n = typeof x === 'string' && x.trim() ? Number(x) : x; return Number.isFinite(n) ? n as number : undefined; };
/** The number of a thing there; 0 stands for none. */
const id = (x: unknown): number | undefined => { const n = number(x); return Number.isSafeInteger(n) && n! > 0 ? n : undefined; };
const list = (form: Form): Form => (x) => (Array.isArray(x) ? x.flatMap((i) => form(i) ?? []) : undefined);
const each = (form: Form): Form => (x) => { const o = object(x); return o && Object.fromEntries(Object.entries(o).flatMap(([k, i]) => { const v = form(i); return v === undefined ? [] : [[k, v]]; })); };
const of = (forms: Record<string, Form>): Form => (x) => {
  const o = object(x), out: Fields = {};
  if (o) for (const k of Object.keys(o)) { const v = Object.hasOwn(forms, k) ? forms[k]!(o[k]) : undefined; if (v !== undefined) out[k] = v; }
  return o && out;
};
const either = (...forms: Form[]): Form => (x) => { for (const f of forms) { const v = f(x); if (v !== undefined) return v; } return undefined; };

const words = either(of({ rendered: text, raw: text, protected: Boolean }), text), terms = list((x) => (typeof x === 'string' ? x : id(x)));
const head = of({ title: text, description: text, canonical: text, canonical_url: text, primary: text, noindex: Boolean, robots: either(each(text), list(text), text) });
/** Each field of a thing, whatever kind of thing it is: the same name means the same for all. */
const thing = of({
  id, slug: text, link: text, status: text, date: text, date_gmt: text, modified_gmt: text, guid: words, title: words, content: words, excerpt: words, author: id, featured_media: id, categories: terms, tags: terms,
  yoast_head_json: head, aioseo_head_json: head, head, old_slugs: list(text), built_by: short, name: text, first_name: text, last_name: text, parent: (x) => (typeof x === 'string' ? x : id(x)), description: text, count: number,
  avatar_urls: each(text), source_url: text, alt_text: text, rest_base: text,
});
/** One thing: an article, a page, a category, a tag, somebody who writes, a file. What is none has no field. */
export const thingIn = <T>(x: unknown): T => (thing(x) ?? {}) as T;

const index = of({
  name: short, description: short, home: text, url: text, language: text, timezone_string: text, timezone: text, page_for_posts: id, posts_per_page: id, articles: id,
  gmt_offset: (x) => { const n = number(x); return n !== undefined && Math.abs(n) <= 14 ? n : undefined; },
});
/** What a website says of itself. */
export const indexIn = <T>(x: unknown): T => (index(x) ?? {}) as T;
/** What stands beside the lists of things in a file. */
export const besideIn = of({ index, blocks: each(text), comments: number, other: each(number), end: Boolean }) as (x: unknown) => Fields;

/** The number of a thing that has none, or that shares it with another one. It is the same in the next file. */
export const numberFor = (words: string): number => 1e9 + parseInt(sha256Hex(words).slice(0, 8), 16);
