import { call, type Topic } from './topic.js';

const redirect = (from: string, to?: string) => call('redirects_set', { from, ...(to ? { to } : { code: 410 }) });

export const formerWebsite: Topic = {
  id: 'former-website',
  title: 'A website that was somewhere else before',
  before: 'move a website here, so that its old addresses go on working',
  text: () => `Other websites, emails and search engines have links to the old addresses. Best is an address that stays the same, second best a
redirect. Begin with \`import_check\` and \`{"url":"https://www.example.com"}\`: it takes the addresses from the sitemaps of the old website and says
which of them lead nowhere here. Add what its menus link to, the most visited pages, which the owner sees in Google Search Console, and the
redirects that it has itself, from a plugin like Redirection, Yoast or Rank Math or in its \`.htaccess\`. Do all of this before the domain leads here. A blog on WordPress comes with one tool, which does most of what follows: topic \`import\`.

1. **The slash at the end.** Did the old addresses end with one, like \`/about/\`? Then begin with
   \`${call('site_update', { patch: { trailingSlash: true } })}\`. All links get it by themselves; in commands you can leave it out.
2. **Articles, categories, authors and other entries with a page keep their address** with \`path\`, in \`entries_create\` and \`entries_update\`:
   \`${call('blog_setup', { categories: ['Guides'] })}\`
   \`${call('entries_create', { type: 'article', title: 'First steps', path: '/guides/web/first-steps', fields: { body: '<p>…</p>', categories: ['guides'] } })}\`
   Any number of parts, letters of every alphabet; in a language that is not the main one with its prefix (\`/vi/…\`). \`"path":null\` goes back
   to the address of the type. A page gets its address from \`slug\` and \`parent\`.
3. **Nothing to do** for an address that still ends with the slug of one article (\`/2018/09/first-steps/\`) or page, for one in capital
   letters or with \`/feed\`, \`/embed\`, \`/amp\`, \`/trackback\`, \`/comment-page-2\` or \`/page/9\` behind it, nor for one that you change
   here later: all lead on.
4. **Redirects** for the rest (they go before what 3 says, a folder only after \`/feed\` and the others there), up to 1,000 at once as \`redirects\`:
   - one address: \`${redirect('/prices.html', '/services')}\`
   - a folder, each address to the same one in another folder: \`${redirect('/news/*', '/blog/*')}\`; or all of it to one page, with a
     \`to\` without \`/*\`
   - gone for good, nothing takes its place: \`${redirect('/summer-sale')}\`. Search engines forget it, so ask the owner first.
   - a short address of WordPress (\`p\`, which is for \`page_id\` too, or \`cat\` with a number, or \`/?feed=rss2\`; of a blog in a folder \`/blog/?p=14907\`): \`${redirect('/?p=14907', '/about')}\`
   - its pictures, when you upload them under their old folders (\`"path":"2019/02/photo.jpg"\`): \`${redirect('/wp-content/uploads/*', '/media/*')}\`.
     Upload only the big one: smaller copies, like photo-300x200.jpg, lead to it.

   Pages and files go before all redirects, the redirect of one address before a folder, the longest folder before the others. Visitors get
   to the end in one step.
5. **One name**, the main one of the old website, which \`import_check\` says (\`mainName\`), with the calls that an admin makes for both names:
   \`${call('site_update', { patch: { primaryDomain: 'example.com', redirectToPrimary: true } })}\` leads www.example.com to example.com. Never the other
   way round than before: browsers remember it, and would go in a circle. When the server has other sites too, an admin adds both names first:
   \`${call('site_domains_add', { domain: 'www.example.com' })}\`.
6. **Search Console and others** know the owner by a tag on the old home page. Take its code along:
   \`${call('site_update', { patch: { seo: { verification: { google: 'code-of-the-tag' } } } })}\` (also \`bing\`, \`pinterest\`, \`yandex\`, \`facebook\`).
7. Call \`import_check\` again: nothing is missing, and nothing leads \`elsewhere\`: to something that has the name of an old page and is another one, or
   by a redirect for a whole folder away from what is here. \`validate\` names links and redirects that lead to nothing. After the publish ask for some
   twenty old addresses: each answers 200, or 301 once and then 200.
`,
};
