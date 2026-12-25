import { call, slotLines, type Topic } from './topic.js';

const slot = '<kz-slot name="search"></kz-slot>';
const page = [
  call('pages_create', { id: 'search', slug: 'search', title: 'Search' }),
  call('sections_create', { id: 'search-field', page: 'search', html: `<section class='kz-section'><div class='kz-container kz-stack'><h1>Search</h1>${slot.replaceAll('"', "'")}<p>Looking for a price? <a href='/services'>See our services</a>.</p></div></section>` }),
];
const before = JSON.stringify({ op: 'insertHTML', path: '0.1', position: 'before', html: slot.replaceAll('"', "'") });

export const search: Topic = {
  id: 'search',
  title: 'Search',
  before: 'let visitors search the website',
  text: () => `${slotLines('search')}

A new blog has it on \`/blog\`. For any other site, a page of its own:
\`\`\`
${page.join('\n')}
\`\`\`
- **On a page that is there**, also a blog that has no search yet: put the slot after the heading, with this operation of \`sections_patch\`
  (\`path\`: of the list that it goes before): \`${before}\`.
- **What follows the slot in the same element** is the way on: a list of categories, the newest articles, a sentence. It makes room for the
  results and is there again when nothing is found.
- **Only the field**, on the home page or in a column beside the articles: \`<kz-slot name="search" results="/search"></kz-slot>\`. A search
  has an address to share: \`/search?q=tires\`.
- **In the header** of every page: \`${call('site_update', { patch: { header: { search: '/search' } } })}\`. Where there is no room, as on a phone, it is
  an icon that opens the field; the button of the header shows on a phone only when it fits too, so let \`dock\` carry an important one.
- **At wrong addresses** a page with the slot, and with what people look for most, helps more than the standard text: make a second page for it, and
  give its id to \`site_update\` as \`notFoundPage\`. It has no address of its own then.
- **Found** are the pages and entries that visitors can open, by the beginnings of words, without regard to accents, capitals and order;
  Chinese, Japanese and Thai by any part of the text. Up to three words must all be there; a longer question finds what fits it best. Where
  nothing is found, one wrong letter in a word of four or more is forgiven. Left out: drafts, what \`seo_set\` hides with \`noindex\`, categories
  without an article. Entries without a page of their own, like prices, are found on the page that lists them.
- **Look:** it takes the colors and fonts of the site. For \`theme_setCss\`: \`.kz-search\` around it all, \`.kz-search-form\` (its \`input\` and
  \`button\`), \`.kz-search-said\` ("Results: 12"), \`.kz-search-list\` with \`.kz-search-title\`, \`.kz-search-where\`, \`.kz-search-text\` and \`mark\`.
- There is nothing to build: the browser searches, in a small file that is made anew with each publish. A preview searches the draft, and the
  static export has it all. Without JavaScript the page says so and shows what follows the slot.
`,
};
