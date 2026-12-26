import { type Topic } from './topic.js';

export const wordpressImport: Topic = {
  id: 'import',
  title: 'A blog moves in from WordPress',
  before: 'move a WordPress blog here, with its articles, pictures and addresses',
  text: () => `One tool brings the articles with their pictures, categories, tags and authors to the addresses that they had: \`import_wordpress\`. All of it is a
draft, and every step can be made again. Shops, forms, comments, members and the pages of the old website do not come. For the addresses of
any other website: topic \`former-website\`.

1. **Look.** \`import_wordpress\` with \`{"source":{"url":"https://www.example.com"}}\` changes nothing. While it says \`"finished":false\`, make the
   call in \`next\`. Then tell the owner what comes and what stays. Do what \`before\` says, first of all the language. Ask which pages are still
   needed (\`pagesThere\`), and whether articles may stay behind; \`littleText\` are those with nothing of their own to read. Leave them out with
   \`"skip":[8147]\` in \`next\`, once. When the API is closed, the error names the ways in: a user with an application password, or the export file.
   That is too long for a call: let the owner put it at an https address that nobody can guess, send \`"source":{"file":"https://…"}\`, and have it
   deleted there after this call. In a shell \`keelzen import wordpress <file>\` takes it from the disk; a program sends it with
   \`media_uploadChunk\`, without \`done:true\`.
2. **Move.** Make the call in \`next\`, again and again, just as it stands there: blog, articles, redirects, links, report. After \`wait\` seconds
   when the old server asks for a break. A \`hint\` says what helps. Long lists come in pages: \`nextPage\` is the call for more of them, and \`next\`
   goes on.
3. **Finish the articles.** \`report\` names in \`notHere\` the articles that did not come, each with the reason, and in \`toFinish\` what could not
   come over, article by article, with the words that it stood behind (\`changedHere\`: perhaps done since). Open the old page beside the new one
   (\`preview_render\`) and put something in its place with \`entries_update\`: a form of this website for a form, a link to the place for a map,
   \`<kz-slot name="list" …>\` on a page for a list of articles, one good picture for a slider. Of a \`block of a page builder\` only the words came:
   keep them where they tell a reader something. A line behind \`below\` announced it and went too: write it again above what you put there. Say what
   you left out. \`hidden text, probably spam\` are links to other websites that nobody could see: tell the owner that somebody may have broken in
   there. \`hidden text\` was out of sight too: look at the old page, and write it in where visitors could open it. Rewrite no text unasked; name what
   is out of date, like prices and phone numbers. Leave the \`id\` of a heading where it is: old links lead to it.
4. **Pages.** Articles link to the pages in \`toBuild\`, and \`publish\` waits for them. Make those that are still needed with the same address
   (\`pages_create\` with \`slug\` and \`parent\`). A page has only a to z, digits and hyphens there: one like \`/über-uns\` or \`/prices.html\` gets
   another address, and \`redirects_set\` leads the old one to it. Lead each of the others to the page that answers the same question, or take the
   links out (step links with \`"remove":true\`). \`removed\` names what went, also links that led nowhere there.
5. **Design.** The blog has the look of a new one: topic \`blog\` says how to change it. Look at the list, a category and at least five articles, at 390 and
   1440 px: the longest, one with a table, one with a film, one from a page builder.
6. **Addresses.** \`import_check\` with \`{"url":"https://www.example.com"}\` says where every old address leads. \`unfinished\`: go on with the import
   first. \`nowhere\` has to be empty before the domain moves; each kind comes with the call that answers it. Your judgement: an address that people
   still look for goes to the page that helps them, one without a successor is gone (\`"code":410\`). Never all of them to the home page. \`notKept\` is
   no work: this server answers there itself, as at \`/admin/…\`, and the new address stands beside the old one. Nor is \`waits\`: a short address,
   \`/?p=12\`, goes where you send the article that it meant. \`elsewhere\` is: an address leads to something else than before. A redirect, like
   \`/2019/*\`, takes articles away that are here: take it out. Or only the name fits (\`byName\`), as for an old page /oak where a category is called
   Oak: make the page, or lead its visitors on with a redirect.
   \`formerNames\` stands there when nobody has said which names the articles had before: the API does not. Import the export file too, also after the
   move; the articles stay as they are.
   No sitemap has what a plugin (Redirection, Yoast, Rank Math) or the \`.htaccess\` there leads on: ask the owner for its export, and take them
   along with \`redirects_set\`, many at once as \`redirects\`. Tell the owner what \`notCounted\` names.
7. **Move the domain.** On the day itself make everything from step 1 once more: new and changed articles come, what was changed here stays and is
   named. Show the owner those in \`changedThereToo\`: \`"replace":["/its/address"]\` takes the text from there after all; and those in \`differentThere\`,
   which the old website has taken offline or given up since: nothing goes away here by itself, each has its call. Then \`validate\`, \`import_check\` with
   \`"fresh":true\`, \`publish\` when the owner says so, and only then the domain. Its main name, with www or without, stays the one of the old website:
   \`mainName\` in that answer has the calls. The old website stays where it is for some weeks: the way back is the old setting of the domain.
8. **After it.** Send the owner to Google Search Console: the new sitemap is \`/sitemap.xml\`. The redirects stay for good.

An article keeps its date and the day of its last change. A tag, a picture or a link that you change gives it no new day; new words do.
`,
};
