# Move a blog from WordPress to Keelzen

One command brings the articles of a WordPress blog here, with their pictures, categories, tags and authors, to the addresses that they had.
Links from other websites and places in search results stay. Your agent makes the calls, or you type one line in a shell.

Nothing changes on the old website: Keelzen only reads there. Everything arrives as a draft, and visitors see it after you publish. Take the
time that you need; the old website stays online until you move the domain, and one more run brings what was written there in the meantime.

1. [What comes and what stays](#what-comes-and-what-stays)
2. [Before you begin](#before-you-begin)
3. [Move with your agent](#move-with-your-agent)
4. [Move in the shell](#move-in-the-shell)
5. [When the old website lets nobody read](#when-the-old-website-lets-nobody-read)
6. [Look through the articles](#look-through-the-articles)
7. [Check the addresses](#check-the-addresses)
8. [Move the domain](#move-the-domain)
9. [The way back](#the-way-back)
10. [After the move](#after-the-move)
11. [When something does not work](#when-something-does-not-work)

## What comes and what stays

| Comes | Stays there |
|---|---|
| Every published article, with its date and the day of its last change. A day on which at least ten articles and one in ten of all changed is left out, and the report names it: that was a plugin, not somebody who wrote | Drafts, private articles and those with a password |
| Headings, lists, quotes, tables, code, links, pictures with captions, videos from YouTube and Vimeo. Pictures stand side by side where a gallery, a slider or the columns of a page builder showed them so | Forms, maps, sliders with words on them, polls, lists of products: you read article by article what was there |
| The pictures that the articles use, each in its biggest size | Files that no article uses |
| Categories with those below them, tags, authors. A tag that says no more than the category of its articles goes, and its address leads there. The report says how many tags only one article has | Pages. You get a list of them and [make those that you still need](#make-the-pages) |
| Title, description and `noindex` for search engines, of articles and of categories, also from Yoast, Rank Math and other plugins | Comments, members, orders, products, entries of forms |
| Redirects from the feed, the sitemaps, short addresses like `/?p=123` and the pictures | The design, menus and what plugins do |
| The few words about each author, from the list of users or from what the pages say to search engines | Such words when only the design shows them. The report says whose they may be, and you write them under **Blog**, **Authors** |

Page builders such as WPBakery, Elementor, Divi and the blocks of WordPress leave a lot of code in a text. It goes, and the words stay in their
order. The result is a plain article that you edit in the admin like any other. Share buttons, ads and tables of contents go too, also those
that somebody typed with links: your new blog makes the contents of a long article itself. A heading keeps the name that links lead to, and so does
a step in bold letters that becomes one, so an old link to one part of an article, like `/tips/bikes/#tires`, still opens that part.

What visitors opened with a click, or saw below the mouse or only on a phone, comes over: the answer to a question, the parts of tabs, the rest of a long
text. Words that nobody could see stay there. Most often they are links that a stranger has hidden in a text for search engines. The report names them
as "hidden text, probably spam", with their first words. If nobody of yours wrote them, somebody has broken into the old website. Other words that were
out of sight it names as "hidden text": look at the old page whether visitors could open them, and write them into the article where they could.

## Before you begin

- **A website on Keelzen in the language of the blog.** Without a prefix the addresses belong to the main language of a website, so that has to be
  the one of the old blog. When it is another one, the first call says what to do. It also says when the same language is written otherwise there: a
  British blog has "29 April 2023" where a website in `en` has "April 29, 2023", and one in `en-GB` keeps the days as they were. The setup page has
  no `en-GB`: take English there, and the first answer of the import, in a shell that of `--look`, brings the command that keeps the days.
- **One language.** The import is made for a blog in one language, and does not know which article is the translation of another one.
- **The list of the articles.** Every article keeps its address, in whatever folder it lies. The page that lists them keeps its own too; in a folder, like
  `/company/news`, only where a page stands at `/company` here. The first call says so, and how to make that page. Without it the list goes elsewhere, and
  its old address leads there.
- **The old website is online.** The pictures come from there.
- **A website that people visit already.** The import sets two things for all of it: whether addresses end with `/`, as those of the old blog do, and the
  time zone where you have chosen none. The first call says so before anything changes. The addresses that your own pages had until now go on working.
  To leave both as they are, add `--keep-settings`; an agent sends `"keepSettings":true`. The old addresses find their pages then too.
- **Room for the pictures.** They take the most space, some hundred megabytes for a few hundred articles, and their
  [smaller sizes](docker.md#pictures) as much again. A container needs [some memory](docker.md#a-blog-moves-in) too while the blog moves in.
  On Cloudflare Workers one installation has [1 GB](workers.md#limits-of-the-free-plan), and gets [smaller sizes for phones](workers.md#pictures)
  for about 1,000 pictures a month.
- **A place for the shop, the forms and the members**, if the old website has them. A form is quickly made here; a shop needs another service.

## Move with your agent

[Connect your agent](../README.md#connect-an-agent) with a key that may publish, or leave publishing to yourself. Then write, for example:

> Move the blog of https://www.example.com to this website. Read the topic `import` of the guide first, tell me what comes and what stays, and ask
> me about pages and articles that we do not need any more. Do not publish before I say so.

It calls the tool `import_wordpress`, which does the work in small steps. Each answer names the next call, so the agent only follows:

| Step | What happens |
|---|---|
| `look` | Reads what there is and changes nothing: numbers, addresses, pages, and articles with no text of their own |
| `blog` | Sets up the blog at the old addresses, with authors, categories and tags |
| `articles` | Brings the articles with their pictures, as many as fit into one call, until all are here |
| `redirects` | Leads the other old addresses on |
| `links` | Lets links between the articles lead to their new place. One to something that the old website does not have either is taken out, and named |
| `report` | Says what is left to do, article by article |

The decisions are yours: which pages are still needed, which articles may stay behind, and what takes the place of a form or a map.

On a server each call brings some dozen articles. Cloudflare allows fewer requests in one call on its free plan: a blog of 300 articles with 4,000
pictures takes about 120 calls there. The agent makes them one after the other.

An old website that is slow, or that counts requests and asks for a break, takes more calls, in the first look too. Each of them goes on where the one
before it stopped, so the import comes to its end all the same. What the old website does not give in time is named at the end, with the reason, and
does not keep the rest waiting.

## Move in the shell

`keelzen` stands here for `npm run keelzen --` in a source checkout (in Windows PowerShell `npm run keelzen "--"`), for
`node dist/entry/cli.js` in the ready-made package, and for `docker exec keelzen node dist/entry/cli.js` with Docker. The website can stay online
meanwhile. `--look` changes nothing:

```sh
keelzen import wordpress https://www.example.com --site my-site --look
keelzen import wordpress https://www.example.com --site my-site
```

The second line runs all steps to the end and prints what it does. When it is interrupted, type it again: it goes on where it stopped. At its end it
says how many of the articles are here. Those that did not come stand under `MISSING`, each with the reason and with what helps, and the program
ends with the code 1 as long as there is one. The quotes in the commands that it prints are right for sh, bash, zsh and PowerShell; in place of
`keelzen` at their beginning write what it stands for with you. In Git Bash on Windows type `export MSYS_NO_PATHCONV=1` first, else it makes a
folder of Windows out of an address like `/old`.

| Option | What it is for |
|---|---|
| `--skip 8147,old-news` | Articles that stay behind, by number, slug or address. It counts for later runs too, and a further list adds to it. One that is here already stays here: the run names it, with the command that takes it away. It also says when no article there has that name |
| `--bring old-news` | Articles that are to come after all, whether you have left them out or deleted them here. The run names them |
| `--list /our-blog` | The address of the page with all articles, when it was not found |
| `--keep-settings` | Leaves the time zone of your website, and whether its addresses end with `/`, as they are |
| `--no-pictures` | Only the texts. A later run without it brings the pictures |
| `--remove-dead-links` | Takes links out of the articles that lead to pages which are not here, and says which and from where. Those to an article that could not come yet stay, and so do those in an article that somebody has changed here |
| `--user`, `--key` | For a website that lets nobody read, see below |

Keelzen on Cloudflare Workers has no shell. Your agent does the move there, or a program that calls
[`/api/cmd/import.wordpress`](../README.md#connect-an-agent).

## When the old website lets nobody read

Keelzen reads through the REST API that every WordPress has. Security plugins often close it. There are three ways in:

1. **Open it** for the time of the move, in the settings of the plugin.
2. **An application password.** In WordPress under **Users**, **Profile**, **Application passwords**, give it a name and copy it. It is not the
   password of the user, and you can delete it after the move. In the shell add `--user robin --key -`, then paste the password and press Enter and
   Ctrl+D (in Windows Ctrl+Z and Enter; with Docker it is `docker exec -i`). An agent sends `"user"` and `"key"` in `source`. Keelzen sends the
   password to the old website and to nobody else, also when its address leads somewhere else by now.
3. **The export file.** In WordPress choose **Tools**, **Export**, **All content**. Then:

   ```sh
   keelzen import wordpress export.xml --site my-site
   ```

   The pictures are not in the file. They come from the old website, which has to be online. The file also knows
   [what an article was called before](#check-the-addresses), which the API does not say.

   With [WP-CLI](https://wp-cli.org) on the old server `wp export --max_file_size=-1` writes the same file. When there are several files, name all
   of them.

   With Docker bring the file into the container first. In Windows type this at the Command Prompt, because PowerShell does not know `<`:

   ```sh
   docker exec -i keelzen sh -c "cat > /tmp/export.xml" < export.xml
   docker exec keelzen node dist/entry/cli.js import wordpress /tmp/export.xml --site my-site
   ```

An export file has the texts as they are stored, with the codes of plugins like `[table id=3]` in place of what visitors see. Of an article with such
codes, or from a page builder, the import reads the page as long as the old website answers. It is quicker and more certain to let the old server
write the texts as it shows them. Save this there as `old-blog.php` and run
`wp --user=1 eval-file old-blog.php > old-blog.json`, with the number of an administrator. It takes some minutes. Then import `old-blog.json` in
the same way. The file has what the import reads and nothing else: of all accounts only those that wrote articles.

```php
<?php
if ( method_exists( 'WPBMap', 'addAllMappedShortcodes' ) ) WPBMap::addAllMappedShortcodes(); // WPBakery shows its texts only on pages.
$say = function ( $x ) { echo wp_json_encode( $x ), "\n"; };
$say( [ 'index' => [
	'name' => get_bloginfo( 'name' ), 'description' => get_bloginfo( 'description' ), 'home' => home_url(), 'language' => get_bloginfo( 'language' ),
	'timezone_string' => get_option( 'timezone_string' ), 'gmt_offset' => get_option( 'gmt_offset' ),
	'page_for_posts' => (int) get_option( 'page_for_posts' ), 'posts_per_page' => (int) get_option( 'posts_per_page' ),
	'articles' => (int) wp_count_posts()->publish, // The import says when the file has fewer.
] ] );
$stays = []; // What does not come is counted.
foreach ( get_post_types( [ '_builtin' => false ] ) as $type ) $stays[ $type ] = (int) wp_count_posts( $type )->publish;
foreach ( [ 'draft', 'private', 'future' ] as $status ) $stays[ "article: $status" ] = (int) wp_count_posts()->$status;
$say( [ 'other' => array_filter( $stays ), 'comments' => (int) wp_count_comments()->approved ] );
$writers = [];
foreach ( [
	'categories' => 'id,slug,name,parent,description,link,yoast_head_json,aioseo_head_json',
	'tags' => 'id,slug,name,description,link,yoast_head_json,aioseo_head_json',
	'pages' => 'id,link,title,excerpt',
	'posts' => 'id,guid,slug,link,date,date_gmt,modified_gmt,title,content,excerpt,author,featured_media,categories,tags,yoast_head_json,aioseo_head_json',
	'media' => 'id,source_url,alt_text',
	'users' => 'id,name,link,description,avatar_urls',
] as $list => $fields ) {
	$only = [ 'per_page' => 50, 'orderby' => 'id', 'order' => 'asc', '_fields' => $fields ];
	if ( $list === 'users' ) $only['include'] = array_keys( $writers ) ?: [ 0 ];
	for ( $page = 1; ; $page++ ) {
		$ask = new WP_REST_Request( 'GET', "/wp/v2/$list" );
		$ask->set_query_params( $only + [ 'page' => $page ] );
		$answer = rest_filter_response_fields( rest_do_request( $ask ), rest_get_server(), $ask );
		if ( $answer->is_error() || ! $answer->get_data() ) break;
		foreach ( $answer->get_data() as $one ) {
			if ( $list === 'posts' ) {
				$writers[ $one['author'] ] = true;
				$one['old_slugs'] = get_post_meta( $one['id'], '_wp_old_slug' ); // Addresses that it had before.
			}
			$say( [ $list => [ $one ] ] );
		}
	}
}
$say( [ 'end' => true ] );
```

An agent without a shell cannot put such a big file into a call. Put the file where Keelzen can load it: at an https address that nobody can guess,
for example in a folder with a long random name on the old server. Give your agent this address, and delete the file there after the first call.

The export file of WordPress (XML) holds the email addresses of your authors. Keelzen does not keep them; delete all these files when you are done.

## Look through the articles

The import ends with a report: in a shell the command prints it last, and your agent gets it with the last answer. Each further run brings it again,
without what is done: pages that you have made, names of authors that you have written. Articles that somebody has changed here since stand apart.
It names every article in which something could not come over, with the words that it stood behind. Open these articles under **Blog** in the admin and
put something in its place: a form of this website, a link to the map, one good picture for a slider. A short line that announced it, like "Here is the
map:", went too where nothing else stands below it. The report has its words, so that you can write it again. It also names a title that was too long and
got shorter, a date that no calendar has, an article whose old address belongs to another one, and a picture of which the old website has only a small copy
left ("bike-300x200.jpg in place of bike.jpg").

An old editor had no button for a caption, a list or a heading, so people used what there was. The import reads what they meant: a short line in the
middle below a picture is its caption, and lines that begin with the same sign or with numbers are a list, but not what people say to each other. A
short line is a heading when its letters are larger than those of the text, when it is bold with a number and the next numbers stand further down, or
right above a film as its title. A guide with hardly any headings gets its steps as headings ("Step 1: …"), and with them its contents; the report
names two steps with the same number. The title written once more above the text goes when it says nothing more, like a caption that only repeats the
heading above it. Of a block of a page builder, like a counter or a price, the words come in their order, and the report names it, also a button that
led nowhere and went. So it is with the box that a plugin put around some words, like `[tip]` or `[members_only]`: look whether everybody may read
these. What is not certain stays as it was. Where the import guessed wrong, change that article: the button in the editor that makes a heading or a
list also takes it off.

Then look at some more, on a phone too: the longest article, one with a table, one with a video, one from a page builder. Articles link to pages of
the old website that are not here yet; `validate` names them, and publishing waits until each of them is made, led on, said to be gone or taken out.

What you change is safe. When you run the import again, it leaves an article that somebody has changed here as it is, and names it. One that you have
deleted does not come back until you name it with `--bring`. A redirect of the import that you delete does come back with the next run: lead its
address elsewhere instead, or say that it is gone, and that stays. After an undo, or an older version from the history, the next run brings everything
again. An article that has moved on the old website moves here too, and its former address leads to the new one.

Nothing goes away here because it went there. When the old website takes an article offline, gives it a password or gives up a category, the report
says so, with the command that does the same here.

### Make the pages

Pages like "About us" do not come by themselves. Make those that you still need under **Pages**, with the address that they had: `/about-us` stays
`/about-us`. A page has only the letters a to z, digits and hyphens there. Give one that stood at `/über-uns`, `/about_us` or `/prices.html` another
address, and lead the old one to it on the screen **Redirects**. Articles and categories keep every letter.

## Check the addresses

Before the domain moves, every old address should lead to what stood there, or to what takes its place:

```sh
keelzen import check https://www.example.com --site my-site
```

An agent calls `import_check`. Keelzen reads all sitemaps of the old website and compares them with your draft:

- **same**: the same address is here
- **redirect**: it leads in one step to where that is now, or to where you have said
- **gone**: you have said that nothing takes its place
- **draft**: it is here, but only as a draft
- **empty**: a category or a tag that no published article here has. Its page is there and shows nothing; the check has the commands that take it away
- **not kept**: this server needs the address itself. The new one stands beside it, and there is nothing to do
- **elsewhere**: it leads to something else than what stood there. Mostly a redirect of yours for a whole folder, like `/2019/*`, takes articles away that
  are here: take it out, and they are found by their names. Or an old page is not here, but a category or an article has its name: make the page, or say
  with a redirect where its visitors are to go, also when they are right there
- **waits**: the short address, like `/?p=123`, of an article or a page that is not here, and the further ones of such an article, like its name below a
  date. They go wherever the address goes that it had, so what you say of that one counts for all of them
- **MISSING**: a visitor would read "Page not found", or at a short address see the home page
- **NOT READ**: a sitemap, or the list of the articles, did not answer, and nobody knows which addresses stand in it. Look at it in a browser,
  and run the check with `--fresh`. The list of a blog that you moved with an application password opens to nobody else: import the
  [export file](#when-the-old-website-lets-nobody-read) too, which names all articles, then run the check with `--fresh`

Run it when the import has come to its end. Before that, the check says at which step the import has stopped and how it goes on, and gives no advice yet:
most of what is missing is still to come.

For missing ones it says how to answer them, a whole folder at once where that is possible. Lead an address to the page that helps the same visitor.
When there is none, say that it is gone (`"code":410`). Do not lead all of them to the home page: search engines take that for a missing page. Short
addresses that are missing need one call for all of them, which the check names.
More about redirects: [When the blog comes from another website](blog.md#when-the-blog-comes-from-another-website).

The answer is about a running Keelzen. A static copy [does less of this](deploy-cloudflare.md#redirects).

**Redirects that the old website has itself.** A plugin like Redirection, Yoast or Rank Math, or the file `.htaccess`, can lead further addresses on.
The import keeps those that an article links to. No sitemap names the others, so the check cannot know them: export them there, copy all lines, also
the first one with the names of the columns, and put them into **Redirects**, **Paste many**. A line that cannot be kept, like one for
`/page.php?id=7`, says why. An agent takes them along with `redirects.set`, up to 1,000 at once.

**Names that articles had before.** WordPress leads a link on that still has the former name of an article. Its API does not say these names; the
export file does, and so does the file of [`old-blog.php`](#when-the-old-website-lets-nobody-read). When the check says that nobody knows them,
import one of these files too. The articles that are here stay as they are, only a picture that was missing is asked for again, and from then on a former name leads to its article, whatever stands
before it: a date, another category or nothing.

**Articles that stayed behind.** Each had further addresses there: the short one, and its name below a date or alone. What you say of its address, that it is
gone or where to go instead, counts for all of them, whether you say it before the import or after it. It is the same with an article that you delete here,
and with one that was written there after the import: of that one the check names the short address too, with the call that lets it go along. A name that an
article here has stays with that one.

**Addresses that this server needs itself.** At `/admin`, `/mcp` and `/healthz` it answers whatever you write, and below `/api/` it takes commands. An
article or a category that stood there comes to another address, and the report of the import names both. Links to an old address below `/api/` go
on working. Those to one below `/admin/` do not: change the ones that are in your hands. Below `/media/` only pictures and files have their addresses,
so an article or a category called "media" stays where it was.

**What has no place here.** The check does not count the first two of these, and says so at its end:

- Pictures and files that no article here uses. Visitors read "Page not found" there. Upload those that people still open, like a price list, and lead the
  old address to the new file.
- The short addresses of pictures, tags, authors and months, `/?attachment_id=12`, `/?tag=winter`, `/?author=1` and `/?m=201903`, and the search of
  the old website, `/?s=bike`. They show the home page. Change the links that are in your hands.
- The lists of a single year, month or day, like `/2019/03/`: they lead to the list of all articles.
- Whole articles in the feed: it carries the summary or the beginning of each, where WordPress may have sent the whole text. Whoever reads the feed at
  an old address, `/feed/`, `/?feed=rss2` or `/wp-rss2.php`, gets to it, and their program shows no old article as new: the feed begins with the ten
  newest, as in WordPress when nobody has chosen another number, each with the mark that it had there, and grows to twenty with what you write. A blog
  that an older version of Keelzen has brought gets these marks when you run the import once more, before you give the website its domain. Where it
  stays under another domain than the old blog, those who read its feed already see up to ten articles once more after that run.
- The feeds of a single category, tag or author, and that of the comments: `/category/guides/feed/` leads to the page of the category.
- A category or a tag that no article here has: often the "Uncategorized" of WordPress, or one whose only article you have left behind. It does not come,
  so that nobody opens an empty page: its address leads to your blog, and the report names it. It comes with the first article that has it.

The list of old addresses is kept. You can ask again after each change, and also when the old website is gone; if it was gone before the first check, that goes
by what the import has read. `--fresh` reads the list once more.

## Move the domain

1. A day before, set the time that other computers remember your domain (TTL) at your domain provider to five minutes.
2. Run the import once more. It brings new and changed articles.
3. Run the check with `--fresh`. Nothing is missing, and everything could be read.
4. Publish, and look at the website under its present address. On a server `keelzen pictures` says, also before you publish, how far the
   [smaller sizes](docker.md#pictures) of the pictures are. Until they are there, phones load bigger files.
5. Give the website its domain: **Settings**, **Address of the website**. Add it with `www.` and without. The main address stays the one that it was
   on the old website: the first call of the import names it, and the check has the commands that set it and says when a name is missing. Let the other one
   lead there, and publish. Never turn the two round. The old website led one to the other and browsers remember that, so such visitors would go in
   a circle and see no page.
6. Change the domain at your provider, so that it leads to Keelzen: [on a server](docker.md#go-live),
   [on Cloudflare](workers.md#use-your-own-domain). When the old website runs on the same server, nothing changes at the provider:
   [its proxy leads the domain on](docker.md#take-the-address-over-from-the-site-that-has-it-now).
7. Open ten old links from a search engine. Each shows its article.

Emails go on arriving when you leave the MX records of the domain as they are.

## The way back

Leave the old website as it is for some weeks. If something is wrong, set the domain back to the old address at your provider; after the TTL
everybody sees the old website again. Write nothing on both at the same time.

## After the move

- **Google Search Console**: add the domain if it is not there, and send the sitemap `https://www.example.com/sitemap.xml`. Bing has the same. If
  Google knew you by a code in the old home page, the first call of the import has named it, with the command that keeps it.
- **Keep the redirects** for good. They cost nothing, and links live long.
- Look at **Pages** in Search Console for two or three weeks. A dip of some days is normal.
- Delete the application password and the export files. Close the old website when nobody needs it any more, and keep a backup.

## When something does not work

| You read | Do this |
|---|---|
| The API is closed to visitors | One of the [three ways](#when-the-old-website-lets-nobody-read) |
| The old website has more tags, categories or pages than one call can read | Take its [export file](#when-the-old-website-lets-nobody-read), which is read piece by piece. When it does not have so many, a plugin there answers every further page of a list with something: switch it off for the time of the move |
| The check leaves out `more addresses` | The old website names more than can be checked here (300,000 on your own server), and those that the import has read come first. No blog has so many: look for a plugin there that makes up sitemaps |
| The address leads to another website | When the old website has that name now, send that one. When it belongs to somebody else, the old website is no longer there: take its export file. Your password was not sent there |
| Keelzen answers there by now | Your domain leads here already. Send another address under which the old website still opens, or take its export file. What has come keeps its address, and the check still knows the old ones |
| Its certificate has run out, or is for another name | Let it be repaired on the old website, or send the address with `http://` if the website opens like that |
| The old website shows the same articles on each page of its list | Most often a cache there does not look at what stands behind the `?` of an address. Switch it off for the time of the move, and run the import again |
| Not everything could be read there | The first call names what did not answer, with the reason. Run the import once more later: it brings what is still missing |
| A firewall there looks at each visitor first | It shows a page of its own ("One moment, please") in place of yours, and only a browser gets past it. Let this server in there for the time of the move, and run the import again |
| Another page stands at its address | The old website shows everybody the same page, like "Coming soon". The articles come all the same, without the titles and descriptions that they have for search engines. Open the website for the time of the move, and run the import again |
| The address is in a private network | The old website runs on your own computer or in your own network, and Keelzen asks nobody there by itself. Start it with `KEELZEN_ALLOW_PRIVATE_FETCH=1` for the time of the move, and make the same call again |
| The old website asks for a break, or does not answer | Nothing. The import waits as long as the old website says, from 15 seconds to five minutes, half a minute when it does not say, and a minute when nobody answers. Then it goes on |
| The old website refuses so many requests at the moment | Run the same command once more later, in some minutes or tomorrow. The import has stopped, because the old website refused the same request three times, with a break after the first and the second, or because ten breaks in a row brought nothing. What has come is kept, and it needs no key and no export file |
| The old website is written in another language | Make a website with that main language, or change this one: the message has the calls |
| "Changed here and on the old website" | Somebody has edited the article in both places, and the text here stays. To take the other one, an agent sends its address in `"replace"` |
| Files did not come | Run the import again: each run asks once more for all of them. `HTTP 403`, or a page in place of a file, means that a firewall, or a guard against pictures on other websites, keeps them back: let this server in there for the time of the move. What is `gone on the old website too` (`HTTP 404`) comes no more: put another picture in where it stood, or leave it |
| An article is refused, and stands under `MISSING` at the end | The line says why: another page has its address, only visitors with a password can read it, or its text is too odd to be read. All others came. Copy it by hand, or leave it out with `--skip` |
| The file is cut off | Write it once more. When the old server stops in the middle again, let WP-CLI write it, as [above](#when-the-old-website-lets-nobody-read), or export the articles of one year after the other (**Tools**, **Export**, **Posts**) and name all files together |
| Articles name another website as the one where their original stands | Their pages tell search engines so (`canonical`), and those show that website in their place. That is right for a text that you have taken from there. When it is an old name of your own website, take it away: the line has the command for the first one |
| `AUTHORS WITHOUT A NAME` | The old website does not say what its authors are called. Each has an entry here all the same, with the name of the old website. Write their names under **Blog**, **Authors**, or let the import read them there, for example with an application password, and run it again |
