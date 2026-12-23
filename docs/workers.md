# Run Keelzen on Cloudflare Workers

The whole of Keelzen runs in one Cloudflare Worker: the public site, the admin UI, MCP, publishing, forms, leads and pictures.
There is no server to look after, and agents edit the live installation directly. It fits in Cloudflare's free plan and uses
nothing that asks for a payment card.

1. [Try it on your computer](#try-it-on-your-computer)
2. [Go live](#go-live)
3. [Use your own domain](#use-your-own-domain)
4. [Upgrade](#upgrade)
5. [Pictures](#pictures)
6. [Web Analytics](#web-analytics)
7. [Limits of the free plan](#limits-of-the-free-plan)
8. [Backup](#backup)

## This or a static copy?

There is an older way to use Cloudflare: Keelzen runs on your own Docker or Node host and publishes a
[static copy](deploy-cloudflare.md) of the finished pages.

| | Whole Keelzen on Workers (this page) | [Static copy](deploy-cloudflare.md) |
|---|---|---|
| Where people and agents edit | on the Worker | on your own Docker or Node host |
| What runs on Cloudflare | everything | published pages as static files, plus a small forms Worker |
| Sites | one per Worker | one Worker per site, any number of sites on the host |
| Page views | run the Worker, within the limits below | are free and unlimited |
| Changes are live | when you publish | when you publish and then deploy the copy |

**Choose this page** when you have no server and want one website. **Choose the static copy** when you already run Keelzen on a host,
have several sites there, or expect more visitors than the free plan of Workers takes.

## Try it on your computer

You need [Node.js](https://nodejs.org/) 23.4 or newer and Git. No Cloudflare account, no login.

```sh
git clone https://github.com/opsizen/keelzen.git
cd keelzen
npm install
npm run start:workers
```

The first start writes a random setup key to `.dev.vars` and prints an address like
`http://localhost:8787/_kz/setup?key=...`. Open it, name your site and keep the token it shows: it is shown once. Then:

- the site is on `http://localhost:8787/`
- the admin UI is on `http://localhost:8787/admin/` (paste the token)
- agents connect to `http://localhost:8787/mcp` with the header `Authorization: Bearer <token>`

Stop it with Ctrl+C. The data stays in `.data/workers` and is there again at the next start; delete that folder to begin anew.
The variable `PORT` picks another port. This local installation is for trying: its content does not move to Cloudflare.

## Go live

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up). Pick a name for your Worker, here `my-site`: lowercase
letters, digits and hyphens. **Use the same name every time**; another name is another, empty installation.

First check that everything builds. This uploads nothing and needs no account:

```sh
npm run deploy:workers -- --name my-site --dry-run
```

At the end it lists what the Worker uses: `KEELZEN` (the Durable Object with your data), `IMAGES` and `ASSETS`. There is no R2
bucket and no other database.

Then log in, set the setup key and deploy:

```sh
npx wrangler login
npx wrangler secret put KEELZEN_SETUP_KEY --name my-site
npm run deploy:workers -- --name my-site
```

- `login` opens your browser and asks for access to your account.
- `secret put` asks for a value: type a long random text and keep it. Nobody can set up your site without it. The first time it says
  that there is no Worker of that name and offers to create one: answer yes.
- `deploy:workers` builds Keelzen and uploads it. At your first Worker, Cloudflare asks you to choose a `workers.dev` subdomain. At
  the end it prints the address, like `https://my-site.<your subdomain>.workers.dev`.

Open that address with `/_kz/setup` behind it, enter the setup key, name your site and keep the token it shows. The admin UI is at
`/admin/`, agents connect to `/mcp`. Your website is live.

Your name, key and domain are in no file of the download, so `git status` stays clean and an upgrade never meets a conflict.

## Use your own domain

The domain must be in the same Cloudflare account. If it is not there yet: in the
[dashboard](https://dash.cloudflare.com/) open **Domains**, select **Onboard a domain**, choose the free plan, and enter the two name
servers it shows at the company where you bought the domain.

1. In the dashboard open **Workers & Pages**, select `my-site`, then **Settings** → **Domains & Routes** → **Add** → **Custom Domain**.
2. Enter `example.com` and add it. Cloudflare makes the DNS record and the certificate. If it says that the host name has a CNAME
   record already, delete that record first under **DNS**.
3. Do the same for `www.example.com` if you want it.
4. Tell Keelzen: in its admin UI open **Sites** and add the same domains. Then have the primary domain set, so that canonical links and
   the sitemap use it: ask your agent, or call `site.update` with `{"patch":{"primaryDomain":"example.com"}}`, and publish.

A later deploy leaves domains that you added in the dashboard alone. Do not pass `--domain` or `--route` to wrangler and do not write
`routes` into `wrangler.jsonc`: then wrangler replaces the domains of the Worker with that list.

The address on `workers.dev` keeps working. On your own domain pictures are also kept in Cloudflare's cache (see
[Pictures](#pictures)), so give visitors that one.

## Upgrade

In the folder you downloaded:

```sh
git pull
npm install
npm run deploy:workers -- --name my-site
```

Content, media, leads, tokens, the setup key and your domains stay. Make a [backup](#backup) first.

If the new version does not work for you, `npx wrangler rollback --name my-site` puts the program of the deploy before back. It does
not change your data.

## Pictures

- **Size.** A file may be 15 MB. One request to the API or MCP may be 8 MB here, because a Worker has little memory (25 MB on Docker
  and Node). A file up to 5 MB fits in one `media.upload`; bigger ones go in parts of at most 4 MB with `media.uploadChunk`. The admin
  UI does this by itself, and the guide for agents states the limits of the installation that serves it.
- **Smaller sizes for phones.** [Cloudflare Images](https://developers.cloudflare.com/images/pricing/) makes AVIF and WebP pictures in
  up to five widths. Every account has its free plan, with 5,000 new sizes a month; Keelzen stores each size, so it is made once. When
  the quota is used up, or Cloudflare Images fails, visitors get the original picture and nothing is charged.
- **Cache.** The Worker keeps pictures in Cloudflare's cache, so most views do not reach your database. This works on your own domain
  only; on `workers.dev` addresses that cache does nothing. A picture that you replace under the same name gets a new address on your
  pages, in the stylesheet of the site, as share image and in the feed, so visitors see it right after the publish, and the old one right
  after a rollback. Links from elsewhere to the old address can show the old picture for about a day.
  Pictures that are not published yet are never kept there.
- **Replaced pictures** are kept, so that undo and rollback bring them back. They count toward the storage of your installation.
- An SVG site icon is served as it is, not as PNG. Upload a square PNG of 512×512 if you want icons for every device.

To switch Cloudflare Images off, delete the line `"images"` from `wrangler.jsonc` and deploy again. That is a change to a tracked file,
which you then have to keep over upgrades.

## Web Analytics

Cloudflare Web Analytics counts the visits of your site. When it is on for your domain, as it is on many from the start, Cloudflare puts
its counter into every page. The public pages of Keelzen allow exactly that: the script from `https://static.cloudflareinsights.com` and
its reports to `https://cloudflareinsights.com`. The admin, the setup page and previews of the draft never do. The numbers are in the
[dashboard](https://dash.cloudflare.com/) under **Analytics & Logs** → **Web Analytics**.

Privacy: while the counter is on, the browser of every visitor loads that script from Cloudflare and reports the page and its loading
times, so name it in your privacy notice or switch it off.

To switch it off, turn Web Analytics off for your domain in the dashboard, and set `KEELZEN_ANALYTICS` to `none`, so that pages allow
nothing from Cloudflare any more:

```sh
npx wrangler secret put KEELZEN_ANALYTICS --name my-site
```

It asks for a value: type `none`. The value is no secret, but like the setup key it stays when you deploy again. With `none` alone the
counter is still put into the pages, and the browser blocks it with an error in its console. To allow it again:
`npx wrangler secret delete KEELZEN_ANALYTICS --name my-site`.

## Limits of the free plan

Every page view runs the Worker and the Durable Object. The numbers belong to Cloudflare and change; the links have the current ones.
Daily limits start again at 00:00 UTC.

| What | Free plan | What it means here |
|---|---|---|
| [Requests to Workers](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 a day | every page, picture, font and form post is one |
| [Requests to Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) | 100,000 a day | the same, less the pictures that come from the cache |
| Active time of Durable Objects | 13,000 GB-s a day | one installation cannot use more than about 11,000 |
| Rows read / written | 5 million / 100,000 a day | a file takes one row per MB, a lead a few |
| [Storage](https://developers.cloudflare.com/durable-objects/platform/limits/) | 1 GB per installation, 5 GB per account | pages, pictures with their sizes, published versions, leads |
| [Cloudflare Images](https://developers.cloudflare.com/images/pricing/) | 5,000 new sizes a month | up to 5 per picture, about 1,000 pictures |

Over a daily limit, visitors get an error page until the next day. Nothing is charged on the free plan. If you come near a limit, take
the paid plan of Workers or the [static copy](deploy-cloudflare.md).

Deleting a picture in the media library does not free its storage, because an older published version may still show it. Deleting the site
frees everything.

The CPU time Keelzen needs per request has not been measured on Cloudflare.

## Backup

**Mistakes in the content** need no backup file. Every change and every publish is kept: the **Publish** screen of the admin UI undoes a
single change, makes an older version live or brings it back as the draft.

**A copy of everything** (content, pictures, leads, tokens) is a download from
[Cloudflare's API](https://developers.cloudflare.com/durable-objects/observability/export-database/). You need:

- your account ID: `npx wrangler whoami` prints it
- an API token: in the dashboard under **My Profile** → **API Tokens**, with the permission *Workers Scripts: Read*
- the ID of the Durable Object namespace. This lists the namespaces; yours has `"script": "my-site"`:

```sh
curl -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/workers/durable_objects/namespaces"
```

Then:

```sh
curl --fail-with-body -L -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -o keelzen-backup.zip "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/workers/durable_objects/namespaces/$NAMESPACE_ID/export?durable_object_name=keelzen&jurisdiction=none"
```

(These two are for a Unix shell or Git Bash.) The zip holds `main.sqlite` and `main.sqlite-wal`; keep them together and open
`main.sqlite` with any SQLite program. If there is an `INCOMPLETE.txt` in it, download again. With `&timestamp=2027-01-31T08:00:00Z`
at the end of the address you get the state of that moment, up to 30 days back. Keep the file private: it holds the data of your
visitors.

There is **no command yet that puts such a file back** into a Worker. It keeps your data safe and readable, but moving it into a new
installation is work by hand. Leads alone can be downloaded as CSV on the **Forms & leads** screen. Deleting the Worker deletes its data.

## Check an installation

```sh
npm run smoke -- http://localhost:8787 --setup-key <key>
```

It does what a newcomer and an agent do: first-run setup, connect to MCP, make four pages with a menu, colors and a form, publish, post
the form, find the lead, upload a picture and load it in every size, edit, publish, add another page, write a small blog and read its feed,
edit an article and roll it back, undo an edit, sign in to the admin and publish there, and roll back to the first version. It prints a
line for each step and stops at the first that fails, with the answer it got. It uses the admin in the Chrome whose path is in
`CHROME_PATH`, or in the Chromium of Playwright; without a browser it only sends the requests of the admin, and says so. `--wait 60`
gives the server up to 60 seconds to start. It works on any host (Workers, Docker, Node) but needs a **new** installation, because the
setup page works once. It leaves its test site behind. The key is in the
address printed at start; the one of the local simulator is also in `.dev.vars`.

## How it works

- The Worker passes requests on and keeps pictures in the cache. One Durable Object, `keelzen`, holds the installation in its SQLite
  storage: site, tokens, leads and media. The tables of the installation carry the prefix `inst_`; the tables of the site have the same
  names as on Node.
- Files are cut into rows of at most 1 MB in the table `inst_blobs` and sent to visitors row by row.
- R2, Cloudflare's storage for files, is not used: an account has to [go through a checkout](https://developers.cloudflare.com/r2/get-started/)
  to add R2 before the first file, also for its free part.
- The admin UI and the fonts are static assets of the Worker, built into `dist/workers/assets`. The Worker runs before them, so
  the admin keeps its Content Security Policy.
- A lead notification that fails or is cut off is tried again by an alarm of the Durable Object, set to the time of the earliest
  waiting one. It also runs when the object was no longer in memory.
- `npm run build` prints the compressed size of the Worker and fails above 3 MB.

## What is different from Docker and Node

- **One site.** A second site is refused with the error `site_limit`. Deploy another Worker under another name, or use a Docker or
  Node host for several sites.
- **Requests up to 8 MB**, not 25 MB (see [Pictures](#pictures)).
- **Web Analytics is allowed** unless you [switch it off](#web-analytics). Docker and Node allow it only with
  `KEELZEN_ANALYTICS=cloudflare`, for a domain that runs through Cloudflare.
- **No `keelzen` command line** against the Worker. Use MCP, the admin UI or `POST /api/cmd/<name>`.
- **No static copy from here.** The `deploy.cloudflare.*` commands and `leads.pull` need Node; they are not listed, and the admin
  UI hides their panel.
- **Notifications** go out through Resend or a webhook (`notifications.set`), as on Node.
