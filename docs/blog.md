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

Shells differ in how they treat quotes; `@setup.json` in place of the text reads it from a file.

It creates, in the draft:

- the item types `article`, `category` and `author`,
- a card and a page component for each (`blog-article-card`, `blog-article`, …),
- the page `/blog` in every language of the site, with ten articles per page,
- the categories and authors you named. A name can differ per language: `{"en":"News","vi":"Tin tức"}`.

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

- Title, summary, cover and text. The text has headings, bold, italic, lists, quotes, links and pictures; no HTML is needed. Pictures come
  from the media of the site or from your computer.
- Categories and author. Type a new name to add one.
- Date: today for a new article; choose another day to move the article in the list.
- Address, and under **In Google** a title and description for search engines. Empty ones are filled from the article.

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

A text with markup that the text editor would lose, such as a `kz-` tag, a class or a table, opens as HTML, and the editor says which part
it is. If somebody else saved the article while you were writing, even in the moment you save, the admin asks before it overwrites their
version; until you agree, theirs stays and yours is still in the form. Agents get the same with `ifUpdatedAt`, the `updatedAt` of the version
they read: `entries.update` is then refused with the error `entry_changed` when the article was saved again since.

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

- `summary` is shown on cards and in the feed, and is the description for search engines unless you set one with `seo.set`.
- `cover` is on the card, on top of the article, in the feed, and the picture that is shown when somebody shares the link. Apps show no SVG
  or AVIF there: such an article is shared with the share image of the site, which is set on the screen **Search engines** or with
  `site.update {"patch":{"seo":{"image":"/media/share.jpg"}}}`.
- `body` is HTML. Pictures in it get their size and smaller AVIF/WebP versions like everywhere else, and each is loaded in the size it is
  drawn at; `sizes` on an `<img>` overrides that. `<img src="/media/room.jpg" mobile-src="/media/room-tall.jpg" alt="…">` shows another
  picture on phones (windows up to 767 pixels), for example a tall cut; it works in every section, and `mobile-sizes` says how wide it is
  drawn there when that is not the same as `sizes`. A missing file blocks publishing. A table that is wider than the screen scrolls by
  itself, also with the arrow keys, and a shadow shows at which edge it goes on.
- `categories` and `author` take the slug or id of the entries.
- `date` stands next to `title`, not in `fields`, and so do `slug` and `status`. It is a day (`2027-01-31`) or a full time with its offset
  (`2027-01-31T08:00:00-06:00`). Without it the article gets today's date in the time zone of the site. Articles are sorted by it. **A date
  in the future does not hold an article back**; keep it as `"status": "draft"` until it may go out.

Change it with `entries.update`. Descriptions and photos of categories and authors are on the screen **Blog** too, under **Categories** and
**Authors**.

A category or author that articles refer to cannot be deleted, and an undo cannot take it away; the error names those articles.

## Addresses

| Address | What it is |
|---|---|
| `/blog`, `/blog/page/2` | the list, newest first |
| `/blog/how-we-choose-our-colors` | an article |
| `/blog/category/news`, `/blog/category/news/page/2` | the articles of a category |
| `/blog/author/robin-example` | the articles of an author |
| `/blog/feed.xml` | RSS 2.0 feed of the 20 newest articles |

Other languages have their prefix: `/vi/blog`, `/vi/blog/feed.xml`. An article, category or author in another language is an entry of its own,
created with `"locale"` and `"translationOf"`. The pages then point to each other with `hreflang`. An article shows the categories and
the author that exist in its language.

No two pages or entries can have the same address, drafts included. When a page `spring` below `/blog` exists, an article with the slug
`spring` is refused with the error `address_taken`, which names the page; the same holds the other way round, and for every other change
that would lead there. On a site from before this rule, `validate` reports the ones that share an address as `duplicate_path`, and nothing
is published until one of them has another.

A page number past the end answers 404. Further pages of a list are not in the sitemap, and neither are categories without a published
article.

Search engines get `BlogPosting` data for every article: headline, dates, author, picture and publisher.

## Change the design

The look is in the components: `components.get {"name":"blog-article-card"}`, change it, `components.set`. How many articles a page shows
is `per-page` of the list in the section `blog-list` and in the components `blog-category` and `blog-author`.

A list of articles works on any page. The three newest on the home page:

```html
<kz-slot name="list" of="article" limit="3"></kz-slot>
```

More articles of the same categories, inside `blog-article`:

```html
<kz-slot name="list" of="article" where="categories={categories}; id!={id}" limit="3"></kz-slot>
```

## Types of your own

`blog.setup` uses nothing that is not open to you with `types.set`:

- `kind` of an item type: `article` gives its entries the feed, `BlogPosting` data and newest-first order; `category` and `author` mark
  what articles refer to. The feed is under the path of the type: `"url": "/news/{slug}"` has `/news/feed.xml`.
- The field type `ref` links to entries of another type: `{"name":"team","label":"Team","type":"ref","to":"member","many":true}`.
  While such a field points to a type, `types.delete` refuses to delete that type and names the field.
- `per-page` works for lists of every type.
