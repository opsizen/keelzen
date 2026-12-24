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
- **A blog** with categories, authors, paged lists, an RSS feed and structured data, set up with one command: [docs/blog.md](docs/blog.md).
- **Video and motion** without a script of your own: silent loops, parts that come in, scenes that follow the scroll; calm by default,
  and never in the way of people who want less motion: [docs/motion.md](docs/motion.md).
- **A character of its own** for each site: its typeface, and small scripts that only an admin can set, as data and not as a changed
  copy: [docs/fonts-and-scripts.md](docs/fonts-and-scripts.md).
- **Multilingual**: English by default; extra locales live under `/vi/...` style prefixes with hreflang and sitemap alternates.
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

You need Git and [Node.js](https://nodejs.org/) 23.4 or newer. The current LTS line, Node.js 26, is the best choice; Node.js 22 is too
old.

```sh
git clone https://github.com/opsizen/keelzen.git
cd keelzen
npm install
npm start
```

`npm install` may report vulnerabilities: they are in the tools for development, tests and Cloudflare, and none of them runs in a Keelzen
that serves a site (`npm audit --omit=dev` finds 0).

The first `npm start` builds Keelzen, then it prints an address like this one:

```
http://localhost:8080/_kz/setup?key=...
```

Open it, name your site and choose the email and password you sign in with; the page speaks English or Vietnamese, as your browser asks
for. The next page shows your **admin token** once, so store it, and with it the address for AI agents and the link to the admin. Your
site is at `http://localhost:8080/`. Visitors and search engines see only that it is not published yet, until you publish it for the
first time: in the admin on the **Publish** screen, or through an agent. The preview in the admin shows it before that.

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
| `HOST` | every address of the machine | Address the server listens on. `127.0.0.1` accepts only this machine, for example behind a proxy. |
| `KEELZEN_DATA` | `./.data` (`/data` in Docker) | Folder with all data. |
| `KEELZEN_SETUP_KEY` | made at the first start, kept in the data folder | Key that the first-run setup page asks for. |
| `KEELZEN_DEFAULT_SITE` | the only site | Id of the site that answers requests for an unknown domain. |
| `KEELZEN_TRUST_PROXY` | none | IP addresses of your reverse proxies, separated by commas, or `*` for any. Only they may tell the visitor's address (`X-Forwarded-For`), which limits form posts and sign-in tries per visitor. |
| `KEELZEN_IMAGES` | `sharp` | `none` switches off the smaller AVIF/WebP sizes of pictures. They are also off when the optional package `sharp` is not installed; the server says so at start. |
| `KEELZEN_ANALYTICS` | `none` | `cloudflare` lets public pages load the counter that [Cloudflare Web Analytics](docs/workers.md#web-analytics) adds when your domain runs through Cloudflare. On Workers this is the default. |
| `KEELZEN_ALLOW_PRIVATE_FETCH` | off | `1` lets media imports and webhooks reach private network addresses. Leave it off on a public host. |
| `CLOUDFLARE_API_TOKEN` | none | Only for [a static copy on Cloudflare](docs/deploy-cloudflare.md). Never stored. |
| `CLOUDFLARE_ACCOUNT_ID` | none | Only for a static copy on Cloudflare. |

For one start, in a Unix shell and in PowerShell:

```sh
PORT=3000 npm start
```

```powershell
$env:PORT = 3000; npm start
```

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
`X-Forwarded-Proto`. Then point your domain at the server and add the domain on the **Sites** screen of the admin.

## Connect an agent

**ChatGPT and Claude** connect by signing in on your site, without a token to copy. They need your site on a public https address:
[docs/assistants.md](docs/assistants.md) has the steps.

**Coding agents and other clients** take a token. The address for agents is `http://localhost:8080/mcp`, on your domain
`https://example.com/mcp`. Use the admin token of the setup, or better, make one that can change and publish only one site:

```sh
npm run keelzen -- token create --name claude --scopes publish --site my-site
```

`my-site` is the id you gave the site; `npm run keelzen -- sites` lists them. Each scope includes the ones before it: `read`, `content`,
`design`, `publish`, `admin`. For Claude Code, with your token in place of `kz_...`:

```sh
claude mcp add --transport http keelzen http://localhost:8080/mcp --header "Authorization: Bearer kz_..."
```

Any other MCP client needs the same: transport *Streamable HTTP*, the address, and the header `Authorization: Bearer kz_...`. The
**Agents & tokens** screen of the admin makes tokens too and has the configuration ready to copy, for the address you opened the admin on
or, once it points to your server, for your domain. With several sites on one server, the header `X-Keelzen-Site: my-site` tells an admin
token which site you mean when the address does not.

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
```

## Blog

Ask your agent: *"Set up a blog with the categories News and Guides, written by Robin Example."* One tool, `blog_setup`, makes the page
`/blog`, the pages of articles, categories and authors, and the feed `/blog/feed.xml` in every language of the site. Then have it write an
article and publish. How to write, translate and restyle: **[docs/blog.md](docs/blog.md)**.

## Admin

Open `http://localhost:8080/admin/` and sign in with email and password, or with an access token (kept for the tab; tick "remember" to keep it
on the device). On the **People** screen an admin invites others, for one site or all: [docs/people.md](docs/people.md). Actions that your role or
the scopes of the token do not allow are hidden. Screens: sites and domains,
dashboard, business (opening hours, contact, the line at the top), pages per language with a section editor and live draft preview, blog, design tokens and presets, media, menus, redirects,
SEO, item types and entries, forms and leads, publish/rollback/restore, people, agents and tokens, and settings. The admin speaks English and
Vietnamese; each browser picks its own language. Ctrl+K jumps to any page or section.

When somebody shares a link to your site, apps and social networks show a picture with it. Choose one for the whole site on the **SEO**
screen (PNG, JPEG, WebP or GIF, best 1200 × 630 pixels; an SVG is not shown), and another one in the form of any page. An article uses
its cover. Without any of these a page shows its first picture that is at least 600 pixels wide.

You need no HTML to change a text: a section opens as a list of its headings, paragraphs, buttons, links and pictures next to the preview,
and what you do not touch stays as it is. The second tab has the HTML. The preview also shows pages and items that are still drafts; **As a
visitor** above it leaves them out and shows what a publish makes public. On the **Blog** screen you set up a blog, write articles with
headings, lists, links and pictures, save them as a draft or publish them ([docs/blog.md](docs/blog.md)). Text you typed and did not save
is not lost by accident: the admin asks before you leave a form or close a dialog. When somebody else saved the
same section, page, article or settings while you were writing, the admin never replaces their version unasked. A publish takes the whole draft
live, so the admin first lists everything else that is waiting. Only what the list shows goes live: when somebody saves something while
you look at it, in the admin, through an agent or in the shell, nothing is published yet, and you get the fresh list with that change
marked. New pictures wait for the publish as well:
until then only the admin and the preview show them. With several sites on one server you can edit all of them in the admin of one
address: each site shows its own pictures there.

### Opening hours, contact and the line at the top

What a shop changes most has its own screen, **Business**: the opening hours of the seven days, phone, email, address, map link and the kind of
business, and the line at the top of every page with a text per language, a link and a last day. The site shows them wherever it names
them: footer, contact page, booking forms made from the preset, and the data for search engines.

- A day is open with one or more periods, closed, or not listed; a day that is not listed does not show on the site. A period that ends after
  midnight says so. **Same as above** takes over the hours of the day before.
- Times show as visitors read them in the language of the site, in its time zone (**Settings**).
- A mistake is named beside its field. **Save** changes the draft; **Check and publish** then leads to the list of what goes live.

A key with the scope `content` is enough, so you can give one to the person at the desk: of the settings it can save only these, in the admin,
over HTTP and as an agent (`announcement` and, in `business`, `type`, `phone`, `phoneDisplay`, `email`, `address`, `geo`, `directionsUrl`,
`mapEmbed`, `hours` and `hoursUnlisted` of `site.update`). `mapEmbed` is meant for a map, but every https page can be embedded with it, in a
frame where the page has the slot `map`. Every other setting needs `design`. Who gets the leads by email changes with `email` only
when an admin saves it.

### Menus

The **Menus** screen has a menu `main` for the header and a menu `footer` for the footer, per language. The plus on an item adds a
sub-item:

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

The footer ends with "© 2027 Example Studio. All rights reserved." with the current year and the name of your site. On the **Settings**
screen you can write a line of your own instead, for example the license of your content, in each language of the site. `{year}` in it
stands for the current year, and an empty line prints nothing.

On the same screen you list your profiles on social networks, one address per line. GitHub, X, LinkedIn, YouTube, Facebook, Instagram,
TikTok, Mastodon, Bluesky, Discord, Zalo, Yelp and Google are shown with their icon, any other address with a globe. Screen readers say
the name of the network, or the host name of the address. A Mastodon server that Keelzen does not know has the globe too.

Agents send both with `site.update`; `"note": null` brings the standard line back:

```json
{"patch":{"footer":{"note":{"en":"© {year} Example Studio. Texts under CC BY 4.0.","es":"© {year} Example Studio. Textos bajo CC BY 4.0."}},"business":{"sameAs":["https://github.com/example","https://mastodon.social/@example"]}}}
```

### Hear of every request

What visitors send with a form is stored and listed on the screen **Forms & leads**. The card **Email about new requests** there also sends it
to you: with an admin token select **Set up email**, choose how it is sent, enter who gets it, save, and select **Send a test**.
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

An address that does not exist shows "Page not found", a short text and a button to the home page. On the **Settings** screen you can write
your own heading, text and button for each language of the site. A field that you leave empty keeps the standard text, in the language of
the page. Agents send the same with `site.update`, and `"notFound": null` brings all the standard texts back:

```json
{"patch":{"notFound":{"title":{"en":"This page is gone","es":"Esta página ya no existe"},"text":{"en":"Call us, or start again from the home page."},"button":{"en":"Home"}}}}
```

### Take a change back

The **Publish** screen lists every change of the draft. **Undo** on a line shows the changed texts before and after, with a button for the
HTML, and puts that one record back; everything else stays. The undo is in the list too, so you can undo it. Publish to bring it to the
live site.

- **Roll back** makes an older version live at once, with its pictures. The draft keeps the newer state, so the admin offers to restore
  it as well.
- **Restore draft** brings the whole draft back to a published version. Pages and entries with the status Draft are kept with their
  text, also when that version has them as published, and the admin lists what it kept and removed. To get the published text of such a
  page back, set it to Published first. The categories, authors and other entries that a kept article names stay too when that version did
  not have them; they keep their status, so a published one is in the list of the next publish. A language that a kept draft is written in stays on, also when that version did not have it yet,
  and a kept page whose parent page is gone, or is below it in that version, moves to the top level. When a restored page or article
  needs the address of a kept draft, the draft gets a new one, which the admin names, so both can be opened in the preview. The
  notification settings (who is told about new leads, and how) stay as they are now; an admin token changes them with
  `notifications.set`. That holds for the business email too: when it gets the leads because no other recipient is set, an older or
  newer address on the site does not move them until an admin token sets it. And it holds for a form with recipients of its own
  (`notify.to`): an older or newer version of the form, or a token without the scope `admin`, does not move its leads until an admin
  allows the new recipients on the screen **Forms & leads** or sends `forms.update` with them.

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

The data is in the volume `keelzen-data`. Settings, upgrade and backup: **[docs/docker.md](docs/docker.md)**. To build the image yourself from
a source checkout, run `npm run docker:build` and use the name `keelzen` instead of `ghcr.io/opsizen/keelzen`.

## Upgrade

Make a [backup](#backup), stop Keelzen, then in its folder:

```sh
git pull
npm install
npm start
```

`npm start` sees that the source is new and builds it. Your data stays in `.data`. [CHANGELOG.md](CHANGELOG.md) says what is new.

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

A mistake in the content needs no backup: every change and every publish is kept, and the **Publish** screen of the admin
[takes them back](#take-a-change-back).

## Get help

- `npm run keelzen -- help` lists the commands and settings.
- Questions and faults: [GitHub issues](https://github.com/opsizen/keelzen/issues). Say how you run Keelzen, what `node -v` and
  `npm run keelzen -- version` print, and what you see. Leave out tokens and keys.

## Static export

```sh
npm run keelzen -- export --site my-site --out ./out --origin https://example.com
```

Writes HTML (with every page of a paged list), CSS, fonts, media and image variants, the feeds of the blog, `sitemap.xml`, `robots.txt`, `llms.txt`, `_redirects` and `_headers`; the output is
deterministic and can be served by any static host. `_kz/forms.json` holds the published form definitions (options resolved, no
secrets) so a small Worker can accept `POST /_kz/lead` with the same parsing and validation code (`src/core/lead-body.ts`,
`src/core/forms.ts`, `src/core/notify.ts`); without one, forms need the Keelzen server. The
[static copy on Cloudflare](docs/deploy-cloudflare.md) ships that Worker.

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

Layout: `src/core` (data model, publish, URLs, ports), `src/render` (HTML), `src/commands` (the one command registry), `src/mcp`,
`src/http` (Hono app), `src/export`, `src/i18n`, `src/adapters/node` + `src/entry` for Node-only code, `src/adapters/workers` + `src/entry/worker.ts`
for Cloudflare Workers, and `admin/` (admin UI). Only the Node adapter and the Node entry points may use Node APIs; `scripts/check-portable.mjs` enforces it.
See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT © Opsizen
