// The names that Keelzen gives to what it makes itself, like the parts of a blog (blog.setup). The site stores them in English; a person reads them
// in the language of the admin. A name that somebody changed is shown as it is.
const PARTS: Record<string, string> = {
  Article: 'blog.tab.article', Category: 'blog.tab.category', Author: 'blog.tab.author',
  'Card of an article in a list': 'part.articleCard', 'Page of an article': 'part.article',
  'Card of a category in a list': 'part.categoryCard', 'Page of a category with its articles': 'part.category',
  'Card of an author in a list': 'part.authorCard', 'Page of an author with their articles': 'part.author',
};
const FIELDS: Record<string, string> = { Summary: 'blog.field.summary', 'Cover picture': 'blog.field.cover', Text: 'blog.field.body', Categories: 'blog.field.categories', Author: 'blog.field.author' };
type T = (key: string) => string;

/** The key of the name of a list or a shared part; undefined for one that somebody gave it. */
export const partKey = (name: string | undefined): string | undefined => PARTS[name ?? ''];
/** The name of a list or a shared part. */
export const partName = (t: T, name: string): string => (PARTS[name] ? t(PARTS[name]) : name);
/** The name of a field of a list. */
export const fieldName = (t: T, label: string): string => (FIELDS[label] ? t(FIELDS[label]) : label);
