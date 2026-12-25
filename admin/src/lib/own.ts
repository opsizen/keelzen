// Names for a person. What Keelzen makes itself, like the parts of a blog (blog.setup), the site stores in English: it is read in the language of the
// admin, and a name that somebody changed as it is. What has only an id is called by the words in it.
import type { ItemType } from '../screens/shared';

const PARTS: Record<string, string> = {
  Article: 'blog.tab.article', Category: 'blog.tab.category', Tag: 'blog.tab.tag', Author: 'blog.tab.author',
  'Card of an article in a list': 'part.articleCard', 'Page of an article': 'part.article',
  'Card of a category in a list': 'part.categoryCard', 'Page of a category with its articles': 'part.category', 'Page of a tag with its articles': 'part.tag',
  'Card of an author in a list': 'part.authorCard', 'Page of an author with their articles': 'part.author',
};
const FIELDS: Record<string, string> = {
  Summary: 'blog.field.summary', 'Cover picture': 'blog.field.cover', Text: 'blog.field.body', Categories: 'blog.field.categories', Tags: 'blog.tab.tag', Author: 'blog.field.author',
  'Parent category': 'blog.field.parent', Description: 'blog.field.description', Photo: 'blog.field.photo', 'Short bio': 'blog.field.bio',
};
type T = (key: string) => string;

/** The key of the name of a list or a shared part; undefined for one that somebody gave it. */
export const partKey = (name: string | undefined): string | undefined => PARTS[name ?? ''];
/** The name of a list or a shared part. */
export const partName = (t: T, name: string): string => (PARTS[name] ? t(PARTS[name]) : name);
/** The lists of the site as a person reads them: those of a blog and their fields in the language of the admin. Every screen has them from here (lib/session). */
export const namedTypes = (t: T, types: ItemType[]): ItemType[] => types.map((x) => (x.kind ? { ...x, name: partName(t, x.name), fields: x.fields.map((f) => ({ ...f, label: FIELDS[f.label] ? t(FIELDS[f.label]!) : f.label })) } : x));

/** "tattoo-request" is "Tattoo request". */
export const idAsWords = (id: string): string => { const s = id.replace(/[-_\s]+/g, ' ').trim(); return s.slice(0, 1).toUpperCase() + s.slice(1); };
/** A form of a usual kind has the name of its kind. */
export const formName = (t: T, id: string, kind?: string): string => (kind && kind !== 'custom' ? t(`forms.kind.${kind}`) : idAsWords(id));
/** A shared part has a description at most, which can be long. */
export const componentName = (t: T, name: string, description?: string): string => (description ? inShort(partName(t, description)) : idAsWords(name));
export const inShort = (s: string): string => (s.length > 80 ? `${s.slice(0, 79)}…` : s);
