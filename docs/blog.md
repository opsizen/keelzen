# A blog on Keelzen

Keelzen has a blog with a list, articles, categories, authors and an RSS feed. You write in it in the admin, or an agent does through MCP,
while the site is live; nothing is rebuilt. Everything stays a draft until it is published, and a rollback brings the older text back on the
article, the lists and the feed at once.

## Set it up

In the admin: **Blog**, then **Set up a blog**. Or ask your agent, for example: *"Set up a blog with the categories News and Guides. Robin
Example writes the articles."* It calls the tool `blog_setup`. From the shell the same is:

```sh
npm run keelzen -- cmd blog.setup '{"categories":["News","Guides"],"authors":["Robin Example"]}' --site my-site
```

Shells differ in how they treat quotes; `"@setup.json"` in place of the text reads it from a file.

It creates, in the draft:

- the item types `article`, `category` and `author`,
- a card and a page component for each (`blog-article-card`, `blog-article`, …),
- the page `/blog` in every language of the site, with a search field and ten articles per page,
- the categories and authors you named. A name can differ per language: `{"en":"News","vi":"Tin tức"}`,
- tags, when you want them: `"tags":["Winter"]`, or `[]` to add them later, makes the item type `tag`, its page and the field `tags` of
  articles.

A blog that was at other addresses before keeps them with `paths`, and `perPage` keeps the further pages of its lists the same:
`{"paths":{"list":"/news","article":"/{slug}","category":"/topic/{slug}"},"perPage":12}`. What is left out stands below `list`. For a blog on
WordPress there is a command that brings its articles too: [Move from WordPress](move-from-wordpress.md).

You can run it again at any time, for example after adding a language: it adds what is missing and leaves the rest alone, also what you
have changed. If the site already has an item type `article`, `category` or `author` that does not fit, it changes nothing and says what
to do.

If the site already has a page at `/blog`, that page becomes the blog and keeps its content. When no list of articles is on it, neither in
its sections nor in their components, a section `blog-list` with the list is added at its end, and the answer names it and says how to move
it. A list of articles that you placed there yourself stays as it is. A page with the status Draft stays a draft; publish it when it is ready.
If articles do not show on a `/blog` page that was there before the blog, run `blog.setup` again: it adds the list.

Then add `/blog` to the menu and publish.

## Write an article in the admin

The screen **Blog** lists the articles of a language with date and categories, and the drafts apart. **New article** opens the editor:

- Title, summary, cover and text. The text has headings, bold, italic, lists, quotes, links, tables, pictures and videos; no HTML is needed.
  Pictures come from the media of the site or from your computer. Click one to describe it, give it a caption or put a link on it. For a video
  paste its link from YouTube or Vimeo. With the cursor in a table there are buttons for its rows and columns.
- Categories, tags and author. Type a new name to add one.
- Date: today for a new article; choose another day to move the article in the list.
- Under **In Google** the address, and a title and description for search engines. Empty ones are filled from the article. An article that comes
  from another website [keeps its address](#when-the-blog-comes-from-another-website).

With **On the website** switched off the article is a draft: **Save** keeps it, and visitors never see it. An article that is already
published keeps its live version until the next publish. **Publish** takes the whole draft of the site live, not only this article; when
other changes are waiting, it lists every one of them and asks first. The files that the article itself uses are not in this question; every
other new file is, also one with a similar name. **Publish** at the top of the admin, on a phone at its foot, opens the same list, and
agents get it with `publish.pending`.

A picture you upload is part of the draft too: until the next publish its address answers 404 to visitors, and only the admin and the
preview show it. A publish takes every new picture of the media live, also one that so far only an article with the status Draft uses; the
list names it as a file.

A picture you replace under the same name shows at once after the publish: on the pages, as a background in the stylesheet, as the picture
of shared links and in the feed. A rollback brings the old one back in all of these places. An app that has already stored a shared link
keeps its own copy of the picture until it reads the page again.

Only what you saw in the list goes live. When an agent, another person or a command in the shell saves something while you look at it,
nothing is published: the list comes again, with the new change marked "just saved", and you decide again. When that happens in the very
moment you publish, your article is saved already, but it is not live either until you agree. Agents get the same with the `review` of
`publish.pending`: sent with `publish`, it is refused with the error `draft_changed` and the fresh list when anything was saved since. To
save an article and publish it in one go, they send a `batch`: `publish.pending` with the `review`, `entries.update`, `publish`.

A text with markup that the text editor would lose, such as a `kz-` tag or a class, opens as HTML, and the editor says which part it is. If
somebody else saved the article while you were writing, even in the moment you save, the admin asks before it overwrites their version;
until you agree, theirs stays and yours is still in the form. Agents get the same with `ifUpdatedAt`, the `updatedAt` of the version they
read: `entries.update` is then refused with the error `entry_changed` when the article was saved again since.

A change you regret has an **Undo** on the screen **History**, under **All changes**. Going back to an older version with the draft keeps
the articles with the status Draft and their text, also those that were published in that version. Their categories and author stay as well,
even when that version did not have them yet. If a restored page needs the address of such an article, the article gets a new address and
the admin names it.

## Write an article through MCP

`entries.create`:

```json
{
  "type": "article",
  "title": "How we choose our colors",
  "date": "2027-01-31",
  "fields": {
    "summary": "Three questions we ask before every season.",
    "cover": "/media/blog/colors.jpg",
    "body": "<p>It starts with the light in the room.</p><h2>Light</h2><img src=\"/media/blog/room.jpg\" alt=\"The room at noon\">",
    "categories": ["news"],
    "author": "robin-example"
  }
}
```

- `summary` is shown on cards and in the feed, and is the description for search engines unless you set one with `seo.set`. Without one
  the feed, search engines and the cards of a new blog show the beginning of the text.
- `cover` is on the card, on top of the article unless the text [begins with the same picture](#what-leads-a-reader-on), in the feed, and the picture that is shown when somebody shares the link. Apps show no SVG
  or AVIF there: such an article is shared with the share image of the site, which is set on the screen **Search engines** or with
  `site.update {"patch":{"seo":{"image":"/media/share.jpg"}}}`.
- `body` is HTML. Pictures in it get their size and smaller AVIF/WebP versions like everywhere else, and each is loaded in the size it is
  drawn at; `sizes` on an `<img>` overrides that. `<img src="/media/room.jpg" mobile-src="/media/room-tall.jpg" alt="…">` shows another
  picture on phones (windows up to 767 pixels), for example a tall cut; it works in every section, and `mobile-sizes` says how wide it is
  drawn there when that is not the same as `sizes`. A missing file blocks publishing. A table that is wider than the screen scrolls by
  itself, also with the arrow keys, and a shadow shows at which edge it goes on.
- `categories`, `tags` and `author` take the slug or id of the entries.
- `date` stands next to `title`, not in `fields`, and so do `slug`, [`path`](#when-the-blog-comes-from-another-website) and `status`. It is a
  day (`2027-01-31`) or a full time with its offset (`2027-01-31T08:00:00-06:00`). Without it the article gets today's date in the time zone of
  the site. Articles are sorted by it. **A date in the future does not hold an article back**; keep it as `"status": "draft"` until it may go out.

Change it with `entries.update`. Descriptions and photos of categories and authors are on the screen **Blog** too, under **Categories** and
**Authors**.

A category or author that articles refer to cannot be deleted, and an undo cannot take it away; the error names those articles.

## Categories below others

A category can stand below another one. In the admin: **Blog**, **Categories**, **Open all fields** in the menu of its row, **Parent category**.
Through MCP it is the field `parent`, with the slug or id of the one above; `null` puts it on top again:

```json
{ "type": "category", "title": "Tires", "fields": { "parent": "guides" } }
```

An article in **Tires** then stands on the page of **Guides** too, and its breadcrumb is Home / Blog / Guides / Tires / Article. Name only
**Tires** in the article. The page of a category shows those right below it. A category that would stand below itself is refused with the
error `invalid_parent`.

Tags are for what goes across the categories, like a season or a material. They have pages of their own, but no place in the breadcrumb.

## Addresses

| Address | What it is |
|---|---|
| `/blog`, `/blog/page/2` | the list, newest first |
| `/blog/how-we-choose-our-colors` | an article |
| `/blog/how-we-choose-our-colors#light` | the part of it under the heading "Light" |
| `/blog/category/news`, `/blog/category/news/page/2` | the articles of a category, and of those below it |
| `/blog/tag/winter` | the articles with a tag |
| `/blog/author/robin-example` | the articles of an author |
| `/blog/feed.xml` | RSS 2.0 feed of the 20 newest articles. After a move from WordPress it begins with those that stood in the old feed, and grows with what you write |

Other languages have their prefix: `/vi/blog`, `/vi/blog/feed.xml`. An article, category or author in another language is an entry of its own,
created with `"locale"` and `"translationOf"`. The pages then point to each other with `hreflang`. An article shows the categories and
the author that exist in its language.

No two pages or entries can have the same address, drafts included. When a page `spring` below `/blog` exists, an article with the slug
`spring` is refused with the error `address_taken`, which names the page; the same holds the other way round, and for every other change
that would lead there. On a site from before this rule, `validate` reports the ones that share an address as `duplicate_path`, and nothing
is published until one of them has another.

The part behind `#` is the `id` that every heading in the text of an article has. It is made of the words of the heading and stays while they
stay; an `id` that you write yourself is kept.

A page number past the end leads to the beginning of the list. Further pages of a list are not in the sitemap, and neither are categories and
tags without a published article, nor what names another address as the right one (`canonical` in `seo.set`). A category counts the articles of
those below it.

Search engines get `BlogPosting` data for every article: headline, dates, author, picture, publisher, categories, and tags as keywords. They
get its breadcrumb too, the same that visitors see.

### When the blog comes from another website

Other websites, emails and search engines have links to your old articles. An address that stays the same goes on working and keeps its place in
search results. An address that changes needs a redirect. Both go live with the next publish. For a blog on WordPress one command does this:
[Move from WordPress](move-from-wordpress.md).

**Keep the address of an article.** Open it in the admin and choose **Write the whole address yourself** under **In Google**, **Address**. Write it
from the first slash, like `/guides/web/first-steps`, or paste it from the address bar of the browser. The link below the field takes you back to the
usual address. An agent sends it as `path` with `entries.create` or `entries.update`, and `"path": null` to go back:

```json
{ "type": "article", "title": "First steps", "path": "/guides/web/first-steps", "fields": { "body": "<p>Begin here.</p>" } }
```

- Categories, authors and all other entries with a page can have an address of their own too. The next pages of a category are then under it:
  `/topics/web/page/2`.
- Letters of every alphabet are fine: `/ja/ガイド/はじめに`. In a language that is not the main one the address starts with its prefix, here `/ja/`.
- The whole website uses the address, also the sitemap, the feed and `hreflang`. It stays when you change the title or the slug. When you change the
  address itself, the old one leads to the new one.

**The slash at the end.** For search engines `/about` and `/about/` are two addresses. Both show the same page, which tells search engines which of the
two is its address. If those of the old website ended with a slash, switch on **Addresses end with a slash** in **Settings**, **Address of the
website**, or send `site.update {"patch":{"trailingSlash":true}}`. The address of every page has it then, and so has each link to a page,
however you write it. A link to an address that a page had before stays as you wrote it, and the redirect leads on. The address of a file, like
`/blog/feed.xml`, never ends with a slash.

An address without the first slash, such as `href="team"` or `src="media/plan.png"`, would lead a browser to another place from each of the two. Keelzen
writes it on the page from the first slash: it means what stands beside the page, and when nothing is there, what stands at `/team` or `/media/plan.png`.
What you typed stays as it is, and `validate` names one that leads to nothing. A picture typed so is as large as you have made it, with one file for every
screen; with `/media/plan.png` it has the shape and the size that fit its place.

**What leads on by itself**, in one step and without a redirect:

- An address that you changed in Keelzen. An article is also found by the name that it had there, below a date or in another folder. A page, a
  category and a redirect that you made yourself count for their own old address only. When you give a page its former address back, it opens at the
  one that it had in between too, and at every other address that leads to it: browsers remember for good that the former one led there, and would go
  in a circle if that one led back. The links on your website, also those written with the address in between, name the one that the page has.
- An old address that still ends with the slug of an article or page: `/2018/09/first-steps/`, `/news/first-steps` and `/first-steps` all lead to the
  article `first-steps`. `/category/news/` leads to the category `news` and `/tag/news/` to the tag, whatever else has that slug. `/news/` leads to
  the category too, unless an article or page has that slug; when your articles stand below their categories, like `/news/first-steps`, it is the
  category in any case. A category goes before a tag or an author. If two could still be meant, nobody is led anywhere.
- An address in capital letters, like `/Guides/Web/First-Steps`.
- An article or category with something behind it that WordPress adds: `/feed/`, `/embed/`, `/amp/`, `/trackback/` or `/comment-page-2/`. `/page/9/`
  leads to that page of the list, or to its beginning when the list is shorter now. `/feed/` of the whole website leads to the feed of the blog.
- The day of a month that you lead on: with a redirect for `/2019/01` the address `/2019/01/10/` goes there too.

**Redirects** are for the rest, and go before all of these. Make them on the screen **Redirects**, where **Paste many** takes a whole list, or with
`redirects.set`:

| Old address | `redirects.set` |
|---|---|
| a page or a file | `{"from":"/prices.html","to":"/services"}` |
| a folder, each address to the same one in another folder | `{"from":"/old/*","to":"/new/*"}` |
| a folder, all of it to one page | `{"from":"/shop/*","to":"/services"}` |
| gone for good, a page or a folder | `{"from":"/summer-sale","code":410}` |
| a short address of WordPress (`p`, `page_id` or `cat` with a number, or `/?feed=rss2`), of a blog in a folder `/blog/?p=14907` | `{"from":"/?p=14907","to":"/guides/web/first-steps"}` |
| the pictures of WordPress | `{"from":"/wp-content/uploads/*","to":"/media/*"}` |

- Many go at once, up to 1,000: `{"redirects":[{"from":"/prices.html","to":"/services"},{"from":"/summer-sale","code":410}]}`. All of them are saved, or none.
- Pages and files go first, then the redirect of one address, then the longest folder. A folder leaves alone what WordPress adds behind a page that is
  in it, like `/feed/`.
- Everybody gets to the last address in one step, with what stands behind the `?`, such as the name of a campaign.
- For what is gone for good visitors read "This page is gone", or your own words from **Settings**, **Pages**, and search engines forget the address
  (status 410).
- WordPress opens an article and a page by `p` and by `page_id`, so a redirect for one of the two counts for the other too.
- WordPress keeps each picture in several sizes, such as `photo-300x200.jpg` beside `photo.jpg`. Bring only `photo.jpg`: Keelzen makes the sizes it
  needs, and the old addresses of the others lead to it.

**Which old addresses are still missing** says `import.check {"url":"https://www.example.com"}`, in the shell
`npm run keelzen -- import check https://www.example.com --site my-site`. It takes every address from the sitemaps of the old website, looks where each leads
in your draft, and names a redirect for those that lead nowhere. That works for every website with a sitemap, before its domain moves.

**Check them** on the screen **Redirects** tries every redirect on the live website, and `validate` names the links on your pages that lead to nothing
or to something that is gone. The list also says which redirects need nothing from you: one that starts where its page stands again, kept for
browsers that remember it, and one of an article that stayed behind in a move, "Not decided yet", until you say what becomes of its address. In
`redirects.list` they have the `state` `back` and `waiting`.

**One name.** `example.com` and `www.example.com` are two websites for search engines. Let both lead to your server, add both in **Settings**,
**Address of the website**, choose the **Main address** there, and tick the line below it that sends visitors there. Agents send
`site.domains.add` for each name and `site.update {"patch":{"primaryDomain":"example.com","redirectToPrimary":true}}`. The admin and assistants
still work under each name, and so does the whole website under `localhost` or the IP address of the server, unless that holds
[several websites](../README.md#several-websites). After a move the main address has to be the one of the old website, because browsers remember
where the other one led: `import.check` says which it was.

**Show that the website is yours.** Google Search Console, Bing, Pinterest, Yandex and Facebook can recognize the owner by a tag on the home page. Take it
over from the old website, or get a new one from them, and paste it in **Search engines**, **For all pages**, **Codes of Google, Bing and other
services**. Agents send the tag, or only what stands in its `content`: `site.update {"patch":{"seo":{"verification":{"google":"…"}}}}`; the other
names are `bing`, `pinterest`, `yandex` and `facebook`.

## What leads a reader on

Many readers come from a search engine, right into a long text. The page of an article in a new blog shows them where they are and where to go
next:

- the breadcrumb, with the first category of the article and those above it,
- the minutes that it takes to read, and the day of the last change when that is more than a day after the date of the article,
- the contents, made of its headings: closed at first on a phone, where a small button opens them again from anywhere in the text; beside the
  text on a wide screen, where they mark the part being read. A heading that is only "Step 3" stands there with the first words below it,
- its categories and tags, the articles before and after it by date, and three related ones.

What has nothing to show is not there: no contents for fewer than three headings, no article after the newest one.

The day of the last change is the one on which the words changed: the title, the summary or the text. A new tag, category or picture, a link or
another order leaves it as it is. Readers, search engines (`dateModified`) and the sitemap are told the same day, that of your time zone. An older text
that you bring in with its own date is of that date until somebody writes in it. `entries.get` has the moment as `textAt` where it is not that of the
last save, `updatedAt`.

A correction that brings nothing new to a reader, like a heading or a caption put right, need not make an article look new: an agent sends
`"changedAt":"keep"` with it in `entries.update`, and the day stays. `"changedAt":"2019-03-05"` sets the day, alone or with a change, from the date
of the article until now. It is a change like every other: the list before a publish names it, and an undo takes it back. Whoever saves other words
later gives the article a new day, as before.

A picture in the text opens large with a click, a tap or the Enter key where its file is clearly larger than the screen shows it: a picture of 700
pixels on a phone, but not on a computer that has room for all of it. When you link it to a larger one, it opens that one everywhere:
`<a href="/media/plan-large.png"><img src="/media/plan.png" alt="The plan"></a>`. A link to the same picture in another format, such as `plan.webp`
to `plan.png`, opens it only where it would open by itself. Another click shows every pixel. Small signs in a line of text, less than 80 pixels wide and
high, do not open, and a link to a drawing (SVG) leads to it as before.

Write an `alt` text for each picture: people who hear the page know by it which one opens. A picture without one is called by its caption, or by its
number and the heading above it: "Enlarge picture 2: Step 3".

Each picture stands where it would without all this, in every design. What opens has the class `kz-zoom`, for a sign of your own in your stylesheet:
`.kz-zoom{position:relative}` with `.kz-zoom::after{…}`.

Small pictures stand side by side in `<div class="kz-gallery tight">`, each an `<img>`, one in a link, or a `<figure>` with a caption: two in a row on a
phone, more on a wide screen. One that is higher than wide shows its beginning, the others all of it.

A blog from before 1.0.6 keeps the design that it has. Only the category in the breadcrumb, the large pictures and the look of tables, code and
captions for which your stylesheet has no rule are new there by themselves. Put the rest into the component `blog-article` where you want it:
read it with `components.get`, change it, save it with `components.set`.

| What | Write |
|---|---|
| The contents | `<kz-slot name="toc" of="body" float></kz-slot>` before the text. `float`: with the button that opens them from anywhere. `min="5"`: only from five headings on. They have the `h2` and `h3` of the text, and its `h4` where a single `h2` stands above all of them |
| The articles before and after by date | `<kz-slot name="previous"></kz-slot><kz-slot name="next"></kz-slot>`. `same="categories"`: only those with the same first category, the one in the breadcrumb. `card="blog-article-card"`: as cards |
| Related articles | `<kz-slot name="list" of="article" related limit="3" heading></kz-slot>`: those that share most categories and tags, and of those that share as much the nearest in date, or the newest on a page without a date, like a product. What stands above them as previous or next comes only where too few others fit. `heading="Read on"`: words of your own above them |
| Minutes, last change | `<kz-field name="minutes"></kz-field>`, `<kz-field name="updated"></kz-field>` |
| A cover that is also the first picture of the text only once | `<kz-field name="cover" unless="body"></kz-field>`: nothing stands above a text that begins with the same picture, before its first heading. Lists, feeds and shared links keep the cover. Where it does stand above the text, it has its own alt text from **Media**, and the title of the article only when it has none |
| A text for articles without a summary | `<kz-field name="summary" else="body"></kz-field>` in `blog-article-card`, the card in a list: the first sentence or two of the text, without headings and lists |
| How many articles there are | `<kz-field name="count"></kz-field>` in `blog-category`, `blog-tag`, `blog-author` or in a card of these: the published ones, with those of the categories below. `own`: without those |
| Categories or tags as buttons | `<kz-field name="categories" as="chips"></kz-field>`, `<kz-field name="tags" as="chips"></kz-field>`. A word that is a category and a tag of the article stands there once |
| No large pictures | `<kz-field name="body" zoom="off"></kz-field>`. In the component of another item type `zoom` switches them on |

For contents that stand beside the text, wrap the article like this. The class `kz-read` keeps the text in a readable width:

```html
<div class="kz-container">
  <div class="kz-read">
    <header class="kz-stack">… breadcrumb, title, summary …</header>
    <div class="kz-media"><kz-field name="cover" unless="body"></kz-field></div>
    <kz-slot name="toc" of="body" float></kz-slot>
    <div class="kz-prose"><kz-field name="body"></kz-field></div>
  </div>
</div>
```

Run `blog.setup` once more for the field `parent` of categories, and with `"tags":[]` for tags.

## Search

Visitors find your articles and pages with a search field. A new blog has one on its list page: the results appear under it while somebody
types, with the words marked, and when nothing is found the articles are still there. A search has an address, like `/blog?q=tires`, so it
can be shared, and the back button leads from an article to the results again.

A blog that was set up without a search gets one with a single command. It puts the field between the heading and the list:

```sh
npm run keelzen -- cmd sections.patch '{"id":"blog-list","ops":[{"op":"insertHTML","path":"0.1","position":"before","html":"<kz-slot name=\"search\"></kz-slot>"}]}' --site my-site
```

`path` is the place in the section; `sections.get {"id":"blog-list"}` lists the places when yours looks different. The tag works on every
page and in every component:

- `<kz-slot name="search"></kz-slot>` is the field with the results under it. What follows it in the same element, such as a list of the
  categories or the newest articles, gives way to the results and is there again when nothing is found.
- `<kz-slot name="search" results="/blog"></kz-slot>` is the field alone, for the home page or a column beside the articles. It leads to the
  page that you name there, in the language of the reader.
- `label="Find a guide"` is another text for the field.

### At the top of every page

Choose the page with the results in **Settings**, **Buttons and search**, **Search at the top**, or name its address:

```sh
npm run keelzen -- cmd site.update '{"patch":{"header":{"search":"/blog"}}}' --site my-site
```

The header then has a field that leads to this page, for each reader in their language. Where there is no room for it, as on a phone, it is an
icon that opens the field. On a phone the button of the header stays when it fits beside the name; else the bar at the bottom can carry it
(`dock`). `{"search":null}` takes the field away.

### At wrong addresses

Whoever follows an old link finds more with a search than with a sentence. Make a page with the field and your newest articles, and let it
stand at every address that is not there: [Page not found](../README.md#page-not-found).

### What it finds

- Words by their beginning, without regard to accents, capitals and order: `tao web` finds "Tạo Website". Chinese, Japanese and Thai texts
  are found by any part of them.
- Of one, two or three words each must be there, and every page that has them is found. Only a [large website](#how-it-works) is no longer known word for word.
- Four words or more are taken for a question, and the pages that fit it best come first, also when they do not have every word: "how often should I
  water my tomatoes" finds "How to grow tomatoes on a balcony". The search goes by the words of a question, not by their meaning. A word counts the more
  the fewer pages have it, and most in a title; on a website of fewer than 300 pages it counts less when no title has it, like "often". So an article is
  found best that has a title in the words of its readers. A question about something that your website does not have finds little or nothing, and so
  can one whose words stand only here and there in the texts: one or two of them find more then.
- Pages with the words in the title come first, then those with them in a heading, then in the summary or the text; among equals the newest.
- One typing error: when no page has a word, a word of your website that differs by one letter counts, `websie` for "website", and the page
  says so. When there are several, like "line" and "link" for `linr`, it offers them. Only for words of four letters or more (of five in a
  question of four words or more), and not in Chinese, Japanese or Thai.
- Published pages, articles, categories and authors, and entries of every other type that has pages. An entry without a page of its own, like
  a price, is found on the page that lists it.
- Not found are drafts, categories without an article, and each page or article that is hidden from search engines: **Search engines should
  not show this page** in the settings of a page, or `seo.set {"entry":"…","patch":{"noindex":true}}`. The preview searches the draft.

### How it works

The browser of the visitor searches, in a small file for each language that is made anew with every publish. It is loaded when somebody goes
into the field, so it slows no page down, and works the same on a server, on Cloudflare and in a static export. The file holds of each page the
title, the start of the summary, all headings, and every word of its text. For 30 articles of 1,200 words the browser loads 25 KB, for 100 of
them 65 KB.

The words of the texts weigh 100 KB at most, which is enough for about 250 such articles. On a larger website the file leaves out first where
the words stand that are on most pages, such as "you" and "with", down to those on a quarter of them. Then it holds of each text the words
that tell most about it. What is left out there is still found in titles, headings and summaries, and the search says that there may be more
pages than it shows, and that another word helps. For 300 articles the browser loads 160 KB, for 1,000 of them 340 KB.

On a website with thousands of articles their headings would weigh most. So the file holds 400,000 letters of headings in all, which is every
heading of about 2,000 articles. Beyond that it holds the first headings of each article, at least 120 letters, and the browser loads about
560 KB for 3,000 articles.

Without JavaScript the page says that the search needs it, and shows its lists as before.

### Change the look

The search takes the colors, fonts and corners of your website. For more there are classes for your stylesheet (`theme.setCss`), for example
`.kz-search-form input{border-radius:2rem}`:

| Class | What it is |
|---|---|
| `kz-search` | the whole search; it is at most 46rem wide |
| `kz-search-form` | the field (`input`) and its button (`button`) |
| `kz-search-said` | how many results there are, that there may be more, or that nothing was found |
| `kz-search-list` | the results, each with `kz-search-title`, `kz-search-where` (category and date) and `kz-search-text`; a `mark` is a word that was found |
| `kz-search-more` | the button for more than ten results |
| `kzh-find` | the search in the header, around its `kz-search-form` |

## Change the design

The look is in the components: `components.get {"name":"blog-article-card"}`, change it, `components.set`. How many articles a page shows
is `per-page` of the list in the section `blog-list` and in the components `blog-category`, `blog-tag` and `blog-author`.

A list of articles works on any page. The three newest on the home page:

```html
<kz-slot name="list" of="article" limit="3"></kz-slot>
```

More articles of the same categories, inside `blog-article`:

```html
<kz-slot name="list" of="article" where="categories={categories}; id!={id}" limit="3"></kz-slot>
```

Articles that you pick yourself, in your order, like a way to learn something step by step:

```html
<kz-slot name="list" of="article" where="slug=the-right-pot,first-seeds,watering" sort="given"></kz-slot>
```

For several such ways make an item type with a field that names the articles, `{"name":"steps","label":"Steps","type":"ref","to":"article","many":true}`,
and write `where="id={steps}" sort="given"` in its component. Each language shows its own version of them.

The links to the articles before and after go by date, so another article of the category can stand between two steps. To show the whole way on the
page of each of its articles, put `<kz-slot name="list" of="path" where="steps={id}" card="path-steps"></kz-slot>` into `blog-article`: `path` is the
item type, and the component `path-steps` holds the list of its steps.

The categories as buttons, one beside the other. `where="parent="` shows only those that stand below no other:

```html
<kz-slot name="list" of="category" as="chips"></kz-slot>
```

## Types of your own

`blog.setup` uses nothing that is not open to you with `types.set`:

- `kind` of an item type: `article` gives its entries the feed, `BlogPosting` data and newest-first order; `category` and `author` mark
  what articles refer to. The feed is under the path of the type: `"url": "/news/{slug}"` has `/news/feed.xml`.
- Categories stand below others when their type has a field `parent` that leads to itself:
  `{"name":"parent","label":"Parent category","type":"ref","to":"category"}`. A second type of the kind `category` serves as tags, in the field
  `tags` of articles.
- The field type `ref` links to entries of another type: `{"name":"team","label":"Team","type":"ref","to":"member","many":true}`.
  While such a field points to a type, `types.delete` refuses to delete that type and names the field.
- `per-page` works for lists of every type.
