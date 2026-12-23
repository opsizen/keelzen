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
- \`locales\` is always the full list; \`defaultLocale\` has no prefix in its addresses, the others do (\`/vi/gioi-thieu\`).
- A page and its translations share a group: \`hreflang\` and the alternates in the sitemap are automatic.
- Alt texts, labels of forms and settings like \`tagline\` and \`description\` (not \`name\`) take a text per language: \`{"en":"…","vi":"…"}\`.
- Entries: \`entries_create\` with \`locale\` and \`translationOf\`.
`,
};
