import { EXAMPLE_AUTHOR } from '../../core/starter.js';
import { call, type Topic } from './topic.js';

const setup = call('blog_setup', { categories: ['News'], authors: [EXAMPLE_AUTHOR] });
const article = call('entries_create', { type: 'article', title: 'When to change your tires', fields: { summary: 'One or two sentences.', cover: '/media/home/workshop.png', body: '<p>…</p><h2>…</h2>', categories: ['news'], author: 'robin-example' } });
const dated = call('entries_create', { type: 'article', title: 'Why brakes squeal', date: '2026-05-04', fields: { body: '<p>…</p>' } });

export const blog: Topic = {
  id: 'blog',
  title: 'Blog',
  before: 'set up a blog or write an article',
  text: () => `1. \`${setup}\` makes the item types \`article\`, \`category\`, \`author\`, their
   components (\`blog-article\`, \`blog-article-card\`, …: restyle them with \`components_set\`) and the page \`/blog\` in every site
   language. It can be run again and changes nothing that is there. Never invent an author: ask who signs the articles.
2. Pictures first (\`media_upload\`), then the article:
   \`${article}\`.
   \`body\` is HTML without \`<h1>\` (the title is the \`<h1>\`); give each \`<img>\` an \`alt\`. \`categories\` and \`author\` take slugs or ids.
   \`date\` (\`YYYY-MM-DD\` or a full time with offset) stands next to \`title\`, not in \`fields\`; without it the article gets today's date:
   \`${dated}\`.
   A date in the future does not delay anything: keep the article \`"status":"draft"\` until it may go out.
3. Addresses: \`/blog/<slug>\`, \`/blog/category/<slug>\`, \`/blog/author/<slug>\`, further pages \`/blog/page/2\`, feed \`/blog/feed.xml\`; other
   languages with their prefix (\`/vi/blog/…\`). Feed, BlogPosting data, share picture (the cover, unless it is an SVG), breadcrumbs and
   sitemap are automatic.
4. Another language: \`entries_create\` with \`locale\` and \`translationOf\`, for categories and authors too; an article shows only those
   that exist in its language.
5. Lists anywhere, for example on Home: \`<kz-slot name="list" of="article" limit="3"></kz-slot>\`.
6. Add \`/blog\` to the menu, \`validate\`, and \`publish\` when asked. An entry that others refer to cannot be deleted; the error names them.
`,
};
