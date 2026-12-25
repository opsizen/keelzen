import { uiLocales } from '../../i18n/index.js';
import { call, type Topic } from './topic.js';

const calls = [
  call('site_update', { patch: { locales: ['en', 'vi'] } }),
  call('pages_translate', { id: 'about', locale: 'vi', slug: 'gioi-thieu', title: 'Giới thiệu' }),
  call('media_update', { path: 'home/workshop.png', alt: { vi: 'Hai chiếc xe trên cầu nâng trong xưởng' } }),
];

export const languages: Topic = {
  id: 'languages',
  title: 'More than one language',
  before: 'add a language to a site or translate a page',
  text: () => `Add the language, translate each page, rewrite the copied texts with \`sections_patch\`, and set the menu with \`locale\`:
\`\`\`
${calls.join('\n')}
\`\`\`
- \`locales\` is always the full list; \`defaultLocale\` has no prefix in its addresses, the others do (\`/vi/gioi-thieu\`). With another one the
  addresses change: the links in the site go along, and the next publish leads the old addresses to the new ones.
- **The one language is the wrong one**: send the right one alone as \`locales\` and as \`defaultLocale\`. All that is written counts as that
  language then, so translate it where it is.
- A language in which something is written leaves \`locales\` only with \`formerLocales\` beside \`patch\`, which says what becomes of that:
  \`{"nb":"hide"}\` keeps it unseen until the site has the language again, and its addresses lead to the same pages in the main language;
  \`{"nb":"en"}\` makes it English. The refusal names what it is; ask the owner.
- A page and its translations share a group: \`hreflang\` and the alternates in the sitemap are automatic.
- Alt texts, labels of forms and settings like \`tagline\` and \`description\` (not \`name\`) take a text per language: \`{"en":"…","vi":"…"}\`.
- Entries: \`entries_create\` with \`locale\` and \`translationOf\`.
- Keelzen's own texts (names of the days, errors of forms, "Page not found", emails) come in ${uiLocales().map((x) => `\`${x}\``).join(', ')}, regions like
  \`en-GB\` included. Any other language gets them in English, with its own dates and prices: tell the owner before you choose it, and write
  what you can yourself (\`notFound\`, \`footer.note\`, labels and messages of forms). \`zh\` is simplified Chinese; for traditional
  characters take \`zh-TW\` or \`zh-HK\`, whose built-in texts are English.
- Pages in Arabic, Hebrew, Persian and Urdu run from right to left, and Keelzen's own styles are turned round there. In the site's stylesheet
  write \`margin-inline-start\` instead of \`margin-left\`, so that it turns too, and in a text \`<bdi dir="ltr">\` around a phone number.
- Slugs and ids are Latin letters and digits. For a title in another script send a slug that says it (\`guan-yu\`, \`ryokin\`); without one the
  page gets \`page-2\`, an entry its type with a number.
- A search engine has room for half as many Chinese or Japanese characters: about 30 in a title and 80 in a description.
`,
};
