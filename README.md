<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo.svg" alt="Keelzen" width="72" height="72">
</picture>

# Keelzen

[![Test](https://github.com/opsizen/keelzen/actions/workflows/test.yml/badge.svg)](https://github.com/opsizen/keelzen/actions/workflows/test.yml)

Keelzen is an open-source web platform for business websites. An AI agent (Claude, Codex or any MCP client) or a person builds and runs
the site while it is live: pages, sections, design, menus, media, SEO, forms, redirects and publishing. Nothing is rebuilt and the source
is never touched. You host it yourself, on a Node.js host, on Cloudflare Workers or in Docker.

- **One SQLite file per site** is the source of truth. Publishing stores an immutable snapshot; rollback repoints to an older one.
- **Undo**: every change can be taken back on its own, by the agent or the person who made it, without losing the others.
- **Fast pages by default**: server-rendered HTML, inline CSS, self-hosted fonts, responsive AVIF/WebP images, no client framework.
- **Safe content**: no scripts in content, CSP on every page, SSRF-guarded media fetches, scoped tokens, an action journal.
- **An access for each person**: invite the people who look after a site; they sign in with email and password, and the journal names them:
  [docs/people.md](docs/people.md).
- **Edit with your own assistant**: connect ChatGPT or Claude by signing in on your site, and decide whether it may publish:
  [docs/assistants.md](docs/assistants.md).
- **A blog** with categories, authors, paged lists, a search, an RSS feed and structured data, set up with one command: [docs/blog.md](docs/blog.md).
- **A blog on WordPress moves in** with its articles, pictures and addresses, and a check says whether every old address leads somewhere:
  [docs/move-from-wordpress.md](docs/move-from-wordpress.md).
- **Sell files with PayPal**: a price and a button on a page, a launch price for the first buyers, and an order that is paid only when PayPal
  confirms it to the server. The buyer gets a private link to the download, on the page and by email,
  and new versions for as many months as you decide. Discount codes make it cheaper or free. Try it on your computer without an account: [docs/sell.md](docs/sell.md).
- **Video and motion** without a script of your own: silent loops, parts that come in, scenes that follow the scroll; calm by default,
  and never in the way of people who want less motion: [docs/motion.md](docs/motion.md).
- **A character of its own** for each site: its typeface, and small scripts that only an admin can set, as data and not as a changed
  copy: [docs/fonts-and-scripts.md](docs/fonts-and-scripts.md).
- **Multilingual**: English by default; extra locales live under `/vi/...` style prefixes with hreflang and sitemap alternates. What Keelzen
  itself says to visitors, from the opening hours to the errors of a form, it says in nine languages: English, Spanish, French, German,
  Norwegian, Japanese, Chinese (simplified), Hindi and Vietnamese. A site in any other language works too: it gets these texts in English,
  with dates and prices the way of its language ([add yours](CONTRIBUTING.md#add-a-language)).
- **Many sites** on one Node or Docker host, chosen by the domain of the request.

[Install](#install-from-source) · [Connect an agent](#connect-an-agent) · [Blog](#blog) · [Admin](#admin) · [Cloudflare Workers](#cloudflare-workers) ·
[Small hosts](#small-hosts) · [Docker](#docker) · [Upgrade](#upgrade) · [Backup](#backup) · [Help](#get-help)

| You have | Take |
|---|---|
| your computer, or a server with Git and Node.js | [the source](#install-from-source) |
| no server | [Cloudflare Workers](#cloudflare-workers) |
| hosting with a Node panel, or too little memory to build | [the ready-made package](#small-hosts) |
| Docker | [the ready-made image](#docker) |

## Install from source

You need Git and [Node.js](https://nodejs.org/) 24 or newer; 23.4 works too, only npm warns there about vitest, which runs the tests.
The current LTS line, Node.js 26, is the best choice; Node.js 22 is too old.

```sh
git clone https://github.com/opsizen/keelzen.git
cd keelzen
npm install
npm start
```

When `npm install` reports vulnerabilities, they were found after this release in the tools for development, tests and Cloudflare. None of
them runs in a Keelzen that serves a site (`npm audit --omit=dev` finds 0).

The first `npm start` builds Keelzen, then it prints an address like this one:

```
http://localhost:8080/_kz/setup?key=...
```

Open it, name your site, choose its language and the email and password you sign in with; the page speaks the language of your browser when
it is one of the [nine](CONTRIBUTING.md#add-a-language), else English, and your site can be in any other. The next page shows your **admin
key** once, so store it, and with it the address for AI agents and the link to the admin. Your site is at `http://localhost:8080/`. Visitors
and search engines see only that it is not published yet, until you publish it for the first time: with **Publish** at the top of the admin,
on a phone at its foot, or through an agent. The admin shows you the pages before that.

The key in the address keeps strangers from setting up your installation before you do. It is printed at every start until the setup is
done. On a server, open the same address with the name of your server instead of `localhost`.

Stop Keelzen with Ctrl+C and start it again with `npm start`; it builds only when the source has changed. Everything you create is in the
folder `.data`.

If you prefer a command to the setup page, this creates the first site, not published yet, and prints the admin token:

```sh
npm run keelzen -- init --site my-site --name "My Site" --locales "en,vi"
```

In Windows PowerShell put the two hyphens in quotes, here and in every command below: `npm run keelzen "--" init ...`.

### Settings

Keelzen has no settings file. It reads environment variables, and works without any:

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | Port of the web server. `npm start -- --port 8081` does the same. |
| `HOST` | every address of the machine | Address the server listens on. `127.0.0.1` accepts only this machine, for example behind a proxy; programs then need `127.0.0.1` in the address, not `localhost`. |
| `KEELZEN_DATA` | `./.data` (`/data` in Docker) | Folder with all data. |
| `KEELZEN_SETUP_KEY` | made at the first start, kept in the data folder | Key that the first-run setup page asks for. |
| `KEELZEN_DEFAULT_SITE` | the only site | Id of the site that answers requests for an unknown domain, when there are [several](#several-websites). |
| `KEELZEN_TRUST_PROXY` | none | IP addresses of your reverse proxies, separated by commas, or `*` for any. Only they may tell the visitor's address (`X-Forwarded-For`), which limits form posts and sign-in tries per visitor. |
| `KEELZEN_IMAGES` | `sharp` | `none` switches off the smaller AVIF/WebP sizes of pictures. They are also off when the optional package `sharp` is not installed; the server says so at start. |
| `KEELZEN_ANALYTICS` | `none` | `cloudflare` lets public pages load the counter that [Cloudflare Web Analytics](docs/workers.md#web-analytics) adds when your domain runs through Cloudflare. On Workers this is the default. |
| `KEELZEN_ALLOW_PRIVATE_FETCH` | off | `1` lets the import of a blog, media imports and webhooks reach private network addresses, like those of an old website on your own computer. Leave it off on a public host. |
| `KEELZEN_PAYPAL_URL` | the real PayPal | Address of the [practice PayPal](docs/sell.md#try-it-without-an-account) on this computer, to try selling without an account. Any other address stops the start. |
| `CLOUDFLARE_API_TOKEN` | none | Only for [a static copy on Cloudflare](docs/deploy-cloudflare.md). Never stored. |
| `CLOUDFLARE_ACCOUNT_ID` | none | Only for a static copy on Cloudflare. |

For one start, in a Unix shell and in PowerShell:

```sh
PORT=3000 npm start
```

```powershell
$env:PORT = 3000; npm start
```

Write your port wherever an address in this README and the other documents has 8080. The links that a command prints have the port of the
last start by themselves, also the link of an older order that you [send again](docs/sell.md#email).

To set them for good:

- **Hosting panel**: enter them where your host asks for environment variables, with `npm install` as install or build command and
  `npm start` as start command. Most hosts set `PORT` themselves. Put `KEELZEN_DATA` on a disk that is kept when you deploy again.
- **systemd**: add lines like `Environment=PORT=3000` under `[Service]` in the unit file, with `WorkingDirectory=` set to the folder of
  Keelzen and `ExecStart=/usr/bin/npm start`.

Many hosts set `NODE_ENV=production`. npm then leaves out the tools that build Keelzen, so install with `npm install --include=dev`;
`npm start` tells you when they are missing. If the build is stopped because the host has too little memory, take the
[ready-made package](#small-hosts).

### Go live

Put a reverse proxy with HTTPS (Caddy, nginx or the one of your host) in front of the port and let it pass on the `Host` header and
`X-Forwarded-Proto`. An nginx refuses most photos until you allow requests above 1 MB: `client_max_body_size 25m;`. Then point your domain at
the server and add it in the admin: **Settings**, **Address of the website**. Point `www.example.com` there too, and tick **Send visitors of
www.example.com to example.com**. When this Keelzen has several websites, add `www.example.com` as well. If your website was online before,
the main address [stays the one that it had](docs/docker.md#go-live).

### Several websites

One Keelzen can hold several: **New site** on the screen **Sites** of the admin. While there is only one, it opens under every name that leads
to the server. From the second on each opens only at its own addresses, the first one too, and under any other name, like `localhost` or the
IP address, visitors read "Unknown site". So give every website all of its names, or name in `KEELZEN_DEFAULT_SITE` the one that is to open
under all others. On your own computer add an address like `shop.localhost`: Chrome, Edge and Firefox open it at
`http://shop.localhost:8080/`.

## Connect an agent

**ChatGPT and Claude** connect by signing in on your site, without a token to copy. They need your site on a public https address:
[docs/assistants.md](docs/assistants.md) has the steps.

**Coding agents and other clients** take a token. The address for agents is `http://localhost:8080/mcp`, on your domain
`https://example.com/mcp`. Use the admin key of the setup, or better, make one that can change and publish only one site:

```sh
npm run keelzen -- token create --name claude --scopes publish --site my-site
```

`my-site` is the id you gave the site; `npm run keelzen -- sites` lists them. Each scope includes the ones before it: `read`, `content`,
`design`, `publish`, `admin`. For Claude Code, with your token in place of `kz_...`:

```sh
claude mcp add --transport http keelzen http://localhost:8080/mcp --header "Authorization: Bearer kz_..."
```

Any other MCP client needs the same: transport *Streamable HTTP*, the address, and the header `Authorization: Bearer kz_...`. In the admin
**Assistants & keys** makes such tokens too, it calls them keys. **Connect an assistant** there, then **Another program**, has the
configuration ready to copy, for the address you opened the admin on or, once it points to your server, for your domain. With several sites
on one server, the header `X-Keelzen-Site: my-site` tells an admin token which site you mean when the address does not.

Then ask your agent to read the site guide and build your website, for example: *"Read the site guide, ask me what you need to know about my
business, then build and publish the website."* The guide leads it from the empty site to the finished one: questions, pages, design, pictures,
contact form, search engines, checks, publishing and later changes. Before it goes live, `validate` reports sample text that is still on a page,
and pages without a picture for shared links.
The guide is the tool `site_guide`, and also a page:
`http://localhost:8080/_kz/agent/SKILL.md`. What only some sites need, like a blog or a booking form, is in topics that the guide names at
its end; an agent reads one when it gets there (`site_guide {"topic":"blog"}`, or `/_kz/agent/blog.md`). The same commands are there without
MCP: over HTTP (`POST /api/cmd/<name>`, list at `GET /api/commands`) and in the shell:

```sh
npm run keelzen -- commands
npm run keelzen -- cmd pages.list --site my-site
npm run keelzen -- cmd pages.update id=about "title=About us" --site my-site
```

The input of a command stands behind its name field by field, with `:=` for what is no text (`code:=410`, `patch.trailingSlash:=false`), or as
JSON: `'{"id":"about","title":"About us"}'`. Windows PowerShell takes the double quotes out of JSON: write fields there, or put the JSON into a
file and name it in quotes, `"@input.json"`. Git leaves out the `.json` files that you put into the folder of Keelzen.

## Blog

Ask your agent: *"Set up a blog with the categories News and Guides, written by Robin Example."* One tool, `blog_setup`, makes the page
`/blog`, the pages of articles, categories and authors, and the feed `/blog/feed.xml` in every language of the site. Then have it write an
article and publish. How to write, translate and restyle: **[docs/blog.md](docs/blog.md)**.

A blog on WordPress moves in with one command, for your agent or in the shell: **[docs/move-from-wordpress.md](docs/move-from-wordpress.md)**.
One from another website [keeps its addresses](docs/blog.md#when-the-blog-comes-from-another-website) too.

## Admin

Open `http://localhost:8080/admin/` and sign in with email and password, or with a key (**Use a key**; it is kept for the tab, tick
**Remember on this device** to keep it there). On the screen **People** an admin invites others, for one site or all:
[docs/people.md](docs/people.md). What your role or the key does not allow is left out of the menu:

- **Home**, **Requests** and **Hours & contact** for every day,
- **Selling**, as soon as you have a product: **Orders** and **Products**, with your discount codes ([docs/sell.md](docs/sell.md#in-the-admin)),
- **Content**: **Pages**, **Blog**, your own lists such as prices or a team, **Pictures & files**,
- **Website**: **Design**, **Menus**, **Forms**, **Search engines**, **Redirects**,
- **Administration**: **People**, **Assistants & keys**, **History**, **Settings**.

At the top you see whether everything is live or how many changes are not; on a phone the changes that wait stand at the foot. **Publish**
beside them lists them by the person who made them, with the old and the new values, and takes them live. **View site** opens what visitors
have now. The admin speaks English, Spanish, French, German, Norwegian, Japanese, Chinese (simplified), Hindi and Vietnamese; each browser
picks its own language, and dates and times follow its region, like "8 Mar 2025, 21:46" in British English. Ctrl+K finds a page, a section
by its heading, or a price, and does things like publishing. The admin needs Safari 16.4 (March 2023) or newer: in an older one the page editor,
**Design**, **Menus** and **Hours & contact** do not open, and the preview of an article takes with it what you have not saved.

When somebody shares a link to your site, apps and social networks show a picture with it. Choose one for the whole site on the screen
**Search engines** (PNG, JPEG, WebP or GIF, best 1200 × 630 pixels; an SVG is not shown), and another one there or in the details of any page.
An article uses its cover. Without any of these a page shows its first picture that is at least 600 pixels wide.

You need no HTML to change a text: a section opens as a list of its headings, paragraphs, buttons, links and pictures next to the page,
and what you do not touch stays as it is. The second view has the HTML. Beside it you see the page with its drafts; **As a
visitor** above it leaves them out and shows what a publish makes public. On the screen **Blog** you set up a blog, write articles with
headings, lists, tables, links, pictures and videos, save them or publish them ([docs/blog.md](docs/blog.md)). The admin asks before
you leave a form or close a dialog with text that you did not save, and a tab that was open during an upgrade keeps such text and
says when you have to reload it. When somebody else saved the
same section, page, article or settings while you were writing, the admin never replaces their version unasked. A publish takes the whole draft
live, so the admin first lists everything else that is waiting. Only what the list shows goes live: when somebody saves something while
you look at it, in the admin, through an agent or in the shell, nothing is published yet, and you get the fresh list with that change
marked. New pictures wait for the publish as well:
until then only the admin and the preview show them. With several sites on one server you can edit all of them in the admin of one
address: each site shows its own pictures there.

### Opening hours, contact and the line at the top

What a shop changes most has its own screen, **Hours & contact**: the opening hours of the seven days, phone, email, address, map link and
the kind of business, and the line at the top of every page with a text per language, a link and a last day. The site shows them wherever it
names them: footer, contact page, booking forms made from the preset, and the data for search engines.

- A day is open with one or more periods, closed, or not listed; a day that is not listed does not show on the site. A period that ends after
  midnight says so. The menu of a day takes over the hours of the day before, or gives its own to every day.
- Times are written in the way of your language and count in the time zone of the site (**Settings**). Visitors read them in the way of theirs.
- On a page `<kz-slot name="hours"></kz-slot>` is a table with a row for each day. With `<kz-slot name="hours" group></kz-slot>` days that follow
  each other and have the same hours share one: "Mon – Fri, 9:30 AM – 7:00 PM". Your assistant changes it for you.
- The address goes the way of its country, so fill in **Country**, with a code like `JP`.
- **Close or change a day** writes the line at the top for a holiday, and the line goes away by itself after the last day. It
  replaces a line that stands there already; write that one again afterwards.
- A mistake is named beside its field. **Save** changes the draft; **Publish** then takes it live.

A key with the scope `content` is enough, so you can give one to the person at the desk: of the settings it can save only these, in the admin,
over HTTP and as an agent (`announcement` and, in `business`, `type`, `phone`, `phoneDisplay`, `email`, `address`, `geo`, `directionsUrl`,
`mapEmbed`, `hours` and `hoursUnlisted` of `site.update`). `mapEmbed` is meant for a map, but every https page can be embedded with it, in a
frame where the page has the slot `map`. Every other setting needs `design`. Who gets the leads by email changes with `email` only
when an admin saves it.

### Menus

The screen **Menus** has a menu **At the top** (`main`) and one **At the foot** (`footer`), per language. **Add a sub-item** puts one under an
item, and so does dragging it there:

- In the header the sub-items open below their item, with the mouse and with the Tab key, and Escape closes them; on phones the menu
  button lists them all.
- In the footer an item with sub-items becomes a column of links with its label as heading. Items without sub-items stand with your phone
  number, email and address.

An item with sub-items can do without a link; it is then only a heading. Agents send the same with `menus.set`, with the sub-items as
`children`:

```json
{"name":"footer","items":[{"label":"Workshop","children":[{"label":"Services","href":"/services"},{"label":"About","href":"/about"}]}]}
```

### Footer

The footer ends with "© 2027 Example Studio. All rights reserved." with the current year and the name of your site. Under **Settings**,
**Footer** you can write a line of your own instead, for example the license of your content, in each language of the site. `{year}` in it
stands for the current year, and an empty line prints nothing.

There you also list your pages on social networks, one address per line. GitHub, X, LinkedIn, YouTube, Facebook, Instagram,
TikTok, Mastodon, Bluesky, Discord, Zalo, Yelp and Google are shown with their icon, any other address with a globe. Screen readers say
the name of the network, or the host name of the address. A Mastodon server that Keelzen does not know has the globe too.

Agents send both with `site.update`; `"note": null` brings the standard line back:

```json
{"patch":{"footer":{"note":{"en":"© {year} Example Studio. Texts under CC BY 4.0.","es":"© {year} Example Studio. Textos bajo CC BY 4.0."}},"business":{"sameAs":["https://github.com/example","https://mastodon.social/@example"]}}}
```

### Hear of every request

What visitors send with a form is stored and listed on the screen **Requests**. **Email about new requests** on the screen **Forms** also sends
it to you: as an admin select **Set up email**, choose how it is sent, enter who gets it, save, and select **Send a test**.
When a form names an address of its own that no admin chose, for example because an assistant made the form, the dialog names form and
address and asks. Until you allow it, the requests go to the address that you entered.

| Sent through | What it needs |
|---|---|
| Cloudflare | Keelzen on Cloudflare Workers and your own domain there; free, no key: [the steps](docs/workers.md#email-for-every-request) |
| Resend | an account at [resend.com](https://resend.com/) with your domain, and its API key |
| Webhook | an `https` address that takes the request as JSON, for example of Zapier or n8n |

The card says whether email is on, off or failed, shows how the last one went, and warns when a form is on the site and nobody is told. A
failed email is tried again five times within nine hours; the request stays in the list whatever happens. A stored key is never shown again.

The visitor reads "Thank you. Your message has been sent." When you want to promise more, such as a call the same day, write it yourself:
ask your agent, or send `forms.update` and publish.

```json
{"id":"contact","patch":{"success":"Thank you. We call you back today before 6 pm."}}
```

A booking form that an older version of Keelzen made keeps the promise of a call it was given; change it the same way.

### Page not found

An address that does not exist shows "Page not found", a short text and a button to the home page. Under **Settings**, **Pages** you can write
your own heading, text and button for each language of the site. A field that you leave empty keeps the standard text, in the language of
the page. Agents send the same with `site.update`, and `"notFound": null` brings all the standard texts back:

```json
{"patch":{"notFound":{"title":{"en":"Nothing here","es":"Aquí no hay nada"},"text":{"en":"Call us, or start again from the home page."},"button":{"en":"Home"}}}}
```

A page of your website can stand there instead, with everything that you put on it, like a search field and your newest articles. Make the
page and choose it under **Settings**, **Pages**, **Page to show**. Every wrong address then shows it, in the language of the visitor when it
has a translation. It has no address of its own any more, and neither search engines nor the search of the website find it. Agents name the
page, and `null` brings the texts back:

```json
{"patch":{"notFoundPage":"not-found"}}
```

Where you say under **Redirects** that something is gone for good, visitors read "This page is gone. It was removed for good and has not moved
to another address." Your own words for it stand under **Settings**, **Pages** too, for each language. Where you chose a page for wrong
addresses, they stand in one line above it:

```json
{"patch":{"gone":{"title":{"en":"The summer sale is over"},"text":{"en":"See what is new on the home page."}}}}
```

### Take a change back

**All changes** on the screen **History** lists every change of the draft, by person. The arrow on a line shows what goes away and what
comes back, with a button for the source, and **Undo** puts that one record back; everything else stays. That is a change in the list too, so
you can undo it as well. Publish to bring it to the live site. The list that **Publish** opens has the arrow too: there
it brings back at once what visitors see now.

**Versions** on the same screen has everything you published:

- **Go back to this version** makes an older version live at once, with its pictures, and asks what happens to the changes that came later:
  the draft keeps them, or goes back too.
- **Go on working from here** brings the whole draft back to that version, and visitors see nothing of it yet. Drafts are kept with their
  text, also when that version has them as published, and the admin lists what it kept and removed. To get the published text of such a
  page back, switch it on for visitors first. The categories, authors and other entries that a kept article names stay too when that version did
  not have them; they keep their status, so a published one is in the list of the next publish. A language that a kept draft is written in stays on, also when that version did not have it yet,
  and a kept page whose parent page is gone, or is below it in that version, moves to the top level. When a restored page or article
  needs the address of a kept draft, the draft gets a new one, which the admin names, so both can be opened in the preview. The
  notification settings (who is told about new leads, and how) stay as they are now; an admin token changes them with
  `notifications.set`. That holds for the business email too: when it gets the leads because no other recipient is set, an older or
  newer address on the site does not move them until an admin token sets it. And it holds for a form with recipients of its own
  (`notify.to`): an older or newer version of the form, or a token without the scope `admin`, does not move its leads until an admin
  allows the new recipients under **Email about new requests** on the screen **Forms** or sends `forms.update` with them.

Agents have the same: `undo` for their own last changes, `revisions.revert`, `rollback` and `history.restore`.

An undo is refused, with the reason, when it would switch off a language that a draft is written in, take away a category, author or
other entry that an article names, take away an item type that a field of another type points to, put a page under one of its own
subpages, or bring back a page or article at an address that another one has now.

## Cloudflare Workers

The whole of Keelzen (site, admin, MCP, publishing and forms) also runs in one Cloudflare Worker, without a server and within the free
plan. Try it on your computer, no Cloudflare account needed:

```sh
npm install
npm run start:workers
```

The way to a live site on your own domain, with upgrade, limits and backup: **[docs/workers.md](docs/workers.md)**. One Worker holds one
site; use Node or Docker for several.

A Keelzen on Node can also put a static copy of its finished pages on Cloudflare: see [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md)
and [which of the two is for you](docs/workers.md#this-or-a-static-copy).

## Small hosts

Every release has a package that is built already, `keelzen-<version>.zip`, for hosts that cannot build Keelzen. Download it from the
[newest release](https://github.com/opsizen/keelzen/releases/latest), unpack it into an empty folder, and run there:

```sh
npm install --omit=dev
npm start
```

It prints the setup address, as after an [installation from source](#install-from-source). Which file a hosting panel has to start, where to
keep the data and how to upgrade: **[docs/small-hosts.md](docs/small-hosts.md)**. In a source checkout `npm run package` writes the
same package into `dist-package/`.

## Docker

Start the ready-made image and read the setup address in its log:

```sh
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen
docker logs keelzen
```

The data is in the volume `keelzen-data`. Settings, a server with other sites, upgrade and backup: **[docs/docker.md](docs/docker.md)**. To
build the image yourself from a source checkout, run `npm run docker:build` and use the name `keelzen` instead of `ghcr.io/opsizen/keelzen`.

## Upgrade

Make a [backup](#backup), stop Keelzen, then in its folder:

```sh
git pull
npm install
npm start
```

`npm start` sees that the source is new and builds it. Your data stays in `.data`. [CHANGELOG.md](CHANGELOG.md) says what is new.

For a version by its name, and when you cloned a version tag, where `git pull` has no branch to pull, take this instead of `git pull`, with the
number of the version for `X.Y.Z`:

```sh
git fetch --tags
git checkout vX.Y.Z
```

The same with an older number is the [way back](docs/upgrade.md#the-way-back-on-node-and-docker).

With Docker: `docker pull ghcr.io/opsizen/keelzen`, remove the old container with `docker rm -f keelzen`, and start a new one with the
same `docker run` command. The data stays in the volume ([docs/docker.md](docs/docker.md#upgrade)).

With the ready-made package: replace the program and keep the data folder, [step by step](docs/small-hosts.md#upgrade). On
Cloudflare Workers one command upgrades, checks and goes back when something fails: [docs/upgrade.md](docs/upgrade.md).

**One source for every site:** all websites run the same released files and differ only in their data and settings. Nothing of a site lives in
the source, so any site can go to a new release at any time.

## Backup

Everything is in the data folder: `.data`, or the one you set in `KEELZEN_DATA`. Stop Keelzen, copy the whole folder to a safe place, and
start it again. In a Unix shell:

```sh
tar -czf ../keelzen-backup.tar.gz .data
```

With Docker the data is in a volume: [docs/docker.md](docs/docker.md#backup) has the commands.

To restore, stop Keelzen and put the folder back in its place. It also brings back the people and tokens of its day:
[what to do then](docs/people.md#after-a-backup-is-put-back). The copy holds the data of your visitors, so keep it private.

A mistake in the content needs no backup: every change and every publish is kept, and the screen **History** of the admin
[takes them back](#take-a-change-back).

## Get help

- `npm run keelzen -- help` lists the commands and settings.
- Questions and faults: [GitHub issues](https://github.com/opsizen/keelzen/issues). Say how you run Keelzen, what `node -v` and
  `npm run keelzen -- version` print, and what you see. Leave out tokens and keys.

## Static export

```sh
npm run keelzen -- export --site my-site --out ./out --origin https://example.com
```

Writes HTML (with every page of a paged list), CSS, fonts, media and image variants, the feeds of the blog, the file of the search, `sitemap.xml`, `robots.txt`, `llms.txt`, `_redirects` and `_headers`; the output is
deterministic and can be served by any static host. `_kz/forms.json` holds the published form definitions (options resolved, no
secrets) so a small Worker can accept `POST /_kz/lead` with the same parsing and validation code (`src/core/lead-body.ts`,
`src/core/forms.ts`, `src/core/notify.ts`); without one, forms need the Keelzen server. The
[static copy on Cloudflare](docs/deploy-cloudflare.md) ships that Worker. A static host cannot follow every redirect: the command names those,
and why, as `redirectsLeft` ([more](docs/deploy-cloudflare.md#redirects)). On Windows and macOS addresses like `/Blog/old` and `/blog/new`
cannot both be in the copy: the command stops, names them, and leaves the former copy as it is. A picture whose file is damaged has no
smaller sizes: the pages show its original, and the command names it as `picturesLeft`. A static host cannot [sell](docs/sell.md): a product
shows its normal price without the button, and `warnings` names it.

## Development

```sh
npm install
npm run dev          # http://localhost:8080 with reload (data in ./.data)
npm test             # portability check + vitest
npm run check        # portability check only
npm run typecheck
npm run build        # dist/ and admin/dist/ (prints the compressed size of the Worker, fails above 3 MB)
npm run test:admin
```

`npm run smoke -- http://localhost:8080 --setup-key <key>` goes from setup to rollback on a new installation, on any host; `--wait 60` gives
the server up to 60 seconds to start. `npm run e2e:admin -- <outDir>` drives the admin of the last `npm run build` in a browser and takes
screenshots. Both use the Chromium of Playwright, or the Chrome whose path is in `CHROME_PATH`; without a browser the smoke test only
sends the requests of the admin. `npm run e2e:admin -- <outDir> webkit` drives the article editor in WebKit, the engine of Safari
(`npx playwright-core install webkit`).

Every push of a branch or a version tag runs all of this and tries each way to install on a clean Linux machine
(`.github/workflows/test.yml`).

The admin is a React + Vite app in `admin/`, built into `admin/dist` and served by the same server with a strict CSP. Develop it with
`npm run dev` at the root plus `npm --prefix admin run dev` (Vite on port 5183, API proxied to port 8080).

Layout: `src/core` (data model, publish, URLs, ports), `src/render` (HTML), `src/commands` (the one command registry), `src/import` (reading
websites that move here), `src/mcp`, `src/http` (Hono app), `src/export`, `src/i18n`, `src/adapters/node` + `src/entry` for Node-only code,
`src/adapters/workers` + `src/entry/worker.ts` for Cloudflare Workers, and `admin/` (admin UI). Only the Node adapter and the Node entry
points may use Node APIs; `scripts/check-portable.mjs` enforces it.
See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT © Opsizen
