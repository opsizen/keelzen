import { EXAMPLE_AUTHOR } from '../../core/starter.js';
import { call, slotLines, type Topic } from './topic.js';

const setup = call('blog_setup', { categories: ['News'], authors: [EXAMPLE_AUTHOR], tags: ['Winter'] });
const below = call('entries_create', { type: 'category', title: 'Tires', fields: { parent: 'news' } });
const article = call('entries_create', { type: 'article', title: 'When to change your tires', fields: { summary: 'One or two sentences.', cover: '/media/home/workshop.png', body: '<p>…</p><h2>…</h2>', categories: ['tires'], tags: ['winter'], author: 'robin-example' } });
const dated = call('entries_create', { type: 'article', title: 'Why brakes squeal', date: '2026-05-04', fields: { body: '<p>…</p>' } });

export const blog: Topic = {
  id: 'blog',
  title: 'Blog',
  before: 'set up a blog or write an article',
  text: () => `1. \`${setup}\` makes the item types \`article\`, \`category\`, \`author\`, their
   components (\`blog-article\`, \`blog-article-card\`, …: restyle them with \`components_set\`) and the page \`/blog\` in every site
   language. It can be run again: it adds what is missing, like the field \`parent\` for a blog from before 1.0.6, and changes nothing
   that is there. Never invent an author: ask who signs the articles. \`tags\` only when the owner wants them. A category can stand below
   another one, whose page then has its articles too: \`${below}\`.
2. Pictures first (\`media_upload\`), then the article:
   \`${article}\`.
   \`body\` is HTML without \`<h1>\` (the title is the \`<h1>\`); give each \`<img>\` an \`alt\`. Each heading gets an \`id\` from its words, so
   \`#what-you-need\` leads to it. \`categories\`, \`tags\` and \`author\` take slugs or ids.
   \`date\` (\`YYYY-MM-DD\` or a full time with offset) stands next to \`title\`, not in \`fields\`; without it the article gets today's date:
   \`${dated}\`.
   A date in the future does not delay anything: keep the article \`"status":"draft"\` until it may go out.
3. Addresses: \`/blog/<slug>\`, \`/blog/category/<slug>\`, \`/blog/tag/<slug>\`, \`/blog/author/<slug>\`, further pages \`/blog/page/2\`, feed
   \`/blog/feed.xml\`; other languages with their prefix (\`/vi/blog/…\`). An article from another website keeps its old one: topic
   \`former-website\`. Feed, BlogPosting data, share picture (the cover, unless it is an SVG), breadcrumbs and sitemap are automatic.
4. Another language: \`entries_create\` with \`locale\` and \`translationOf\`, for categories and authors too; an article shows only those
   that exist in its language.
5. Lists anywhere, for example on Home: \`<kz-slot name="list" of="article" limit="3"></kz-slot>\`.
   Picked by hand, in your order: \`where="slug=first,second,third" sort="given"\`. For learning paths make an item type with a ref field
   \`steps\` to \`article\` (\`many\`), and write \`where="id={steps}" sort="given"\` in its template. A list of that type with
   \`where="steps={id}"\` in \`blog-article\` shows the paths that an article is part of.
6. Add \`/blog\` to the menu, \`validate\`, and \`publish\` when asked.

**What leads a reader on.** A new blog has all of this in the component \`blog-article\`. One from before 1.0.6 keeps its own: read it with
\`components_get\`, put in what is wanted and save it with \`components_set\`. Each prints nothing when there is nothing to show.

${slotLines('blog')}
- \`<kz-field name="minutes"></kz-field>\` — "5 min read". \`<kz-field name="updated"></kz-field>\` — "Updated May 4, 2026", from the second
  day after its date on: when its words changed last, not its tags or pictures. \`"changedAt":"keep"\` in \`entries_update\` leaves that
  day: for a correction that brings nothing new to a reader.
- \`<kz-field name="summary" else="body"></kz-field>\` — where an entry has no summary, the first sentence or two of its text. A new blog
  has it in its card.
- \`<kz-field name="cover" unless="body"></kz-field>\` — nothing where the text begins with the same picture.
- A picture in the text opens large where its file is clearly larger than the screen shows it, or when the text links it to a larger one:
  \`<a href="/media/plan-large.png"><img src="/media/plan.png"></a>\`. \`<kz-field name="body" zoom="off"></kz-field>\` switches that off;
  \`zoom\` alone switches it on for another item type. In \`theme_setCss\` it is \`.kz-zoom\`.
- \`<div class="kz-gallery tight">\` around several \`<img>\` of the text, also in links or in \`<figure>\` — side by side, two in a row on a phone.
- \`<kz-field name="count"></kz-field>\` in \`blog-category\` or a card of categories, tags or authors — how many articles it has, with those
  of the categories below it; \`own\`: without them.
- \`<kz-field name="categories" as="chips"></kz-field>\` — links side by side, for tags too; a word that is both stands there once.
  When \`blog_setup\` with \`tags\` finds a blog, put the same with \`tags\` into \`blog-article\`.
- \`<div class="kz-read">\` in a \`kz-container\`, instead of the class \`narrow\`: on a wide screen the contents stand beside
  the text. Its children are the head (\`<header class="kz-stack">\`), the cover, the contents and the text.
- \`kz-meta\` on a row of facts (author, date, minutes), \`kz-more\` on a section that goes away when no link is in it.
`,
};
