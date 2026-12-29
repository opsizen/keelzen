# Run Keelzen on Cloudflare Workers

The whole of Keelzen runs in one Cloudflare Worker: the public site, the admin UI, MCP, publishing, forms, leads and pictures.
There is no server to look after, and agents edit the live installation directly. It fits in Cloudflare's free plan and uses
nothing that asks for a payment card.

1. [Try it on your computer](#try-it-on-your-computer)
2. [Go live](#go-live)
3. [Use your own domain](#use-your-own-domain)
4. [Email for every request](#email-for-every-request)
5. [Upgrade](#upgrade)
6. [Pictures](#pictures)
7. [Web Analytics](#web-analytics)
8. [Limits of the free plan](#limits-of-the-free-plan)
9. [Backup](#backup)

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

You need [Node.js](https://nodejs.org/) 24 or newer and Git; 23.4 works too, only npm warns there about vitest,
which runs the tests. No Cloudflare account, no login.

```sh
git clone https://github.com/opsizen/keelzen.git
cd keelzen
npm install
npm run start:workers
```

The first start writes a random setup key to `.dev.vars` and prints an address like
`http://localhost:8787/_kz/setup?key=...`. Open it, name your site, choose its language, your email and password, and keep the **admin key**
it shows: it is shown once. Then:

- the site is on `http://localhost:8787/`; visitors see only that it is not published yet, until its first publish
- the admin UI is on `http://localhost:8787/admin/` (sign in with email and password, or with the admin key)
- agents connect to `http://localhost:8787/mcp` with the header `Authorization: Bearer <key>`; ChatGPT and Claude can connect only
  after you [go live](#go-live)

Stop it with Ctrl+C. The data stays in `.data/workers` and is there again at the next start; delete that folder to begin anew.
The variable `PORT` picks another port. With `npm run start:workers -- --email` you can also try the
[emails about requests](#email-for-every-request): each one is written to the terminal, and nothing is sent. With the variable
`KEELZEN_PAYPAL_URL` you try [selling](sell.md#try-it-without-an-account) against a practice PayPal on your computer. This local installation is for trying: its content does not move to Cloudflare.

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

Open that address with `/_kz/setup` behind it, enter the setup key, name your site, choose its language and keep the **admin key** it shows.
The admin UI is at `/admin/`, agents connect to `/mcp`, ChatGPT and Claude [by signing in](assistants.md). Visitors and search engines see
only that the website is not published yet, until you or an agent publish it for the first time.

Your name, key, domain and choices are in no file of the download, so `git status` stays clean and an upgrade never meets a conflict. Keep it
that way: [one source for every site](upgrade.md#one-source-for-every-site).

## Use your own domain

The domain must be in the same Cloudflare account. If it is not there yet: in the
[dashboard](https://dash.cloudflare.com/) open **Domains**, select **Onboard a domain**, choose the free plan, and enter the two name
servers it shows at the company where you bought the domain.

1. In the dashboard open **Workers & Pages**, select `my-site`, then **Settings** → **Domains & Routes** → **Add** → **Custom Domain**.
2. Enter `example.com` and add it. Cloudflare makes the DNS record and the certificate. If it says that the host name has a CNAME
   record already, delete that record first under **DNS**.
3. Do the same for `www.example.com` if you want it.
4. Tell Keelzen: in its admin open **Settings**, **Address of the website**, and add the same domains. With more than one, choose
   the **Main address** there, so that canonical links and the sitemap use it, and tick **Send visitors of the other addresses there**.
   If your website was online before, the main address [stays the one that it had](docker.md#go-live). Save and publish.
   Agents call `site.update` with `{"patch":{"primaryDomain":"example.com","redirectToPrimary":true}}`.

A later deploy leaves domains that you added in the dashboard alone. Do not pass `--domain` or `--route` to wrangler and do not write
`routes` into `wrangler.jsonc`: then wrangler replaces the domains of the Worker with that list.

The address on `workers.dev` keeps working. On your own domain pictures are also kept in Cloudflare's cache (see
[Pictures](#pictures)), so give visitors that one.

## Email for every request

When somebody sends a form of your website, Keelzen stores the request and lists it in the admin under **Requests**. So that you hear
of it at once, Cloudflare can also send you an email. That costs nothing and needs no key and no other account. You need:

- **your own domain** in the same Cloudflare account, see [above](#use-your-own-domain). An address on `workers.dev` cannot send.
- **an address where you read email**, at any provider.

### 1. Let the Worker send

Deploy once with `--email`:

```sh
npm run deploy:workers -- --name my-site --email
```

It adds the [email binding](https://developers.cloudflare.com/email-service/configuration/send-bindings/) `EMAIL` to your Worker and prints
the steps that are left. Later deploys need no option: they ask Cloudflare whether the Worker has the binding, and keep it. When Cloudflare
does not answer, for example because you are not logged in, nothing is deployed. `--no-email` takes the binding away again.

### 2. Set up the domain that sends

1. Open the [dashboard](https://dash.cloudflare.com/), select your account, and in the menu **Compute** → **Email Service** →
   **Email Sending**.
2. Select **Onboard Domain**, choose the domain of your website, and select **Done**.

Cloudflare adds the DNS records itself. It is ready after 5 to 15 minutes, at the latest after 24 hours. The email you get on this domain
is not touched: the records for sending are on the name `cf-bounce` below it.

**Do other services send email from this domain,** such as Google Workspace, Microsoft 365 or a newsletter? Then look at the record
`_dmarc` under **DNS** → **Records**. When there was none, Cloudflare added one with `p=reject`, and email from those services can be refused
when it is not signed for your domain. Change it to `p=none` until you know that it is;
[Cloudflare explains how to choose](https://developers.cloudflare.com/email-service/configuration/domains/#sending-records).

If Email Routing is on for the domain already, you can skip this step: Cloudflare also takes email to confirmed addresses from such a
domain. It calls that the older way and recommends Email Sending.

### 3. Confirm the address that gets the requests

1. In the same menu open **Email Routing** → **Destination Addresses**.
2. Enter the address where you want to read the requests and submit it.
3. Cloudflare writes to that address. Open the email and select **Verify email address**.

Do this once for everybody who is to get the requests. The list belongs to your account, not to one domain.

### 4. Switch it on in Keelzen

1. Sign in to the admin as an admin, open **Forms** and select **Set up email**.
2. Choose **Cloudflare**. As sender enter a name and an address on the domain of step 2, like `Example Studio <website@example.com>`. It
   needs no mailbox: when the visitor left an email address, your answer goes there.
3. Enter who gets the requests, one address per line, and save.
4. Select **Send a test** and look into your mailbox, also in the spam folder.

Agents with an admin token do the same with `notifications.set`, then `notifications.test`:

```json
{"provider":"cloudflare","from":"Example Studio <website@example.com>","to":["owner@example.com"]}
```

### When an email does not arrive

The card **Email about new requests** on that screen says **On**, **Off** or **Failed**, shows how the last email went, and warns when a form
is on the site and nobody is told. A request is never lost: it is stored before anything is sent. A failed email is tried again after 1
minute, 5 minutes, 30 minutes, 2 hours and 6 hours. After that the request says that its email did not go out, and **Send again** on the
screen **Forms** sends all of those once the cause is gone.

| The error contains | What to do |
|---|---|
| `E_RECIPIENT_NOT_ALLOWED`, `E_RECIPIENT_PLAN_RESTRICTED` | An address is not confirmed yet: step 3. The other addresses got the email. To write to buyers you need [the Workers Paid plan](#email-to-buyers). |
| `E_SENDER_DOMAIN_NOT_AVAILABLE`, `E_SENDER_DOMAIN_NOT_CONFIGURED` | The domain of the sender is not set up in this account: step 2. |
| `E_EMAIL_SENDING_NOT_READY` | Cloudflare is still setting up the domain. Wait. |
| `E_RECIPIENT_SUPPRESSED` | Earlier emails to this address came back. Take it off the list under **Email Sending** → **Suppressions**. |
| `no email binding` | The Worker was deployed without it: step 1. |

All other codes are in [Cloudflare's list](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/#error-codes).

### What it costs and its limits

The rules belong to Cloudflare and change; the links have the current ones. Cloudflare calls Email Sending a beta.

- Email to confirmed addresses is [free on every plan](https://developers.cloudflare.com/email-service/platform/pricing/) and counts toward
  no monthly or daily [limit](https://developers.cloudflare.com/email-service/platform/limits/). An account can have 200 such addresses.
- On the free plan Cloudflare sends **only** to confirmed addresses. An automatic answer to the visitor (`notify.autoReply` of a form) goes to
  an address that nobody confirmed, so it needs the Workers Paid plan and the domain of step 2. The request reaches you either way.

You can use [Resend](https://resend.com/) with an API key, or a webhook, instead: choose it in the same window. Neither needs steps 1 to 3.

### Email to buyers

Whoever [buys a download](sell.md) gets the private link by email, at an address that nobody has confirmed in your account. On the free plan Cloudflare refuses it. A Worker cannot see which
plan the account has, so with live PayPal nobody can buy until you say that email reaches everybody:

1. In the [dashboard](https://dash.cloudflare.com/) take the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/). The domain of step 2 has to be set up too.
2. In the admin open **Forms**, **Change**, and tick **My Cloudflare account has the Workers Paid plan**. The tick is there as soon as you have a product. Agents with an admin token
   send `notifications.set {"anyRecipient":true}`.
3. Send a test to an address of yours that is not confirmed there: enter it under **Who gets it** and select **Send a test**. Then take it out again.

When Cloudflare later refuses an address because it is not confirmed, Keelzen takes the tick back and closes the sale, before more people pay for a link that does not reach them. **Products**
says so. With the provider `resend` you need neither the plan nor the tick; a webhook does not reach buyers.

## Upgrade

In the folder you downloaded, with a key of your website in `KEELZEN_TOKEN`. Write the number of the version you want for `X.Y.Z`; the
[list of releases](https://github.com/opsizen/keelzen/releases) has the newest one at the top.

```sh
git fetch --tags
git checkout vX.Y.Z
npm ci
npm run deploy:workers -- --name my-site --upgrade
```

It keeps everything your site has of its own, says what is new, looks at the site afterwards and puts the version before back when something
does not work. `--rollback` instead of `--upgrade` goes back by hand. [docs/upgrade.md](upgrade.md) has the details, also for many sites from
one folder. Make a [backup](#backup) first.

## Pictures

- **Size.** A file may be 15 MB. One request to the API or MCP may be 8 MB here, because a Worker has little memory (25 MB on Docker
  and Node). A file up to 5 MB fits in one `media.upload`; bigger ones go in parts of at most 4 MB with `media.uploadChunk`. The admin
  UI does this by itself, and the guide for agents states the limits of the installation that serves it.
- **Smaller sizes for phones.** [Cloudflare Images](https://developers.cloudflare.com/images/pricing/) makes AVIF and WebP pictures in
  up to five widths: one of the middle as soon as you upload a picture, each of the others when the browser of a visitor asks for it the first
  time. Nobody waits for that: the size that is there stands in, or the original. Every account has its free plan, with 5,000 new sizes a month;
  Keelzen stores each size, so it is made once. When the quota is used up, or Cloudflare Images fails, visitors get the original picture and
  nothing is charged.
- **Cache.** The Worker keeps pictures in Cloudflare's cache, so most views do not reach your database. This works on your own domain
  only; on `workers.dev` addresses that cache does nothing. A picture that you replace under the same name gets a new address on your
  pages, in the stylesheet of the site, as share image and in the feed, so visitors see it right after the publish, and the old one right
  after a rollback. Links from elsewhere to the old address can show the old picture for about a day.
  Pictures that are not published yet are never kept there.
- **Replaced pictures** are kept, so that undo and rollback bring them back. They count toward the storage of your installation.
- An SVG site icon is served as it is, not as PNG. Upload a square PNG of 512×512 if you want icons for every device.

To switch Cloudflare Images off, deploy with `npm run deploy:workers -- --name my-site --no-images`. Later deploys and upgrades leave it off;
`--images` switches it on again.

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
| [Storage](https://developers.cloudflare.com/durable-objects/platform/limits/) | 1 GB per installation, 5 GB per account | pages, pictures with their sizes, published versions, leads, and the [files that you sell](sell.md#versions-and-files) |
| [Cloudflare Images](https://developers.cloudflare.com/images/pricing/) | 5,000 new sizes a month | up to 5 per picture, about 1,000 pictures |

Over a daily limit, visitors get an error page until the next day. Nothing is charged on the free plan. If you come near a limit, take
the paid plan of Workers or the [static copy](deploy-cloudflare.md).

**Files that you sell** take the most: ten versions with 50 MB each are half of the storage. `products.versions.list` says what the versions of a product take, and
`products.versions.delete` frees it at once. A download goes through the Durable Object piece by piece, so its size does not count toward the memory, but each MB is one
row read. On the free plan Cloudflare sends email only to addresses that you have verified, so selling with live PayPal stays closed until you have
[the paid plan of Workers and say so](#email-to-buyers), or use the provider `resend`.

Deleting a picture in the media library does not free its storage, because an older published version may still show it. Deleting the site
frees everything.

The CPU time Keelzen needs per request has not been measured on Cloudflare. The longest is a sign-in with a password, on purpose: about half a
second on a computer of 2018, in the local simulator too. It runs in the Durable Object, which may use
[30 seconds](https://developers.cloudflare.com/durable-objects/platform/limits/) for one request; the 10 milliseconds of the free plan are for
the Worker in front of it. Other requests wait meanwhile, so [no more than 200 passwords in ten minutes](people.md#what-keeps-others-out) are
looked at. The first [search](blog.md#search) after a publish makes the file that visitors search in: about a second for 300 articles, in small
steps, so that others are answered in between. The check of a large website before a publish works in small steps too: on a server with one
processor it takes seven seconds for 400 pages, and three after a small change.

## Backup

**Mistakes in the content** need no backup file. Every change and every publish is kept: the screen **History** of the admin undoes a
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
`main.sqlite` with any SQLite program. When you go back to such a state, it has
[the people and sessions of its day](people.md#after-a-backup-is-put-back). If there is an `INCOMPLETE.txt` in it, download again. With `&timestamp=2027-01-31T08:00:00Z`
at the end of the address you get the state of that moment, up to 30 days back. Keep the file private: it holds the data of your
visitors.

There is **no command yet that puts such a file back** into a Worker. It keeps your data safe and readable, but moving it into a new
installation is work by hand. Requests alone can be downloaded as CSV: **Export** on the screen **Requests**. Deleting the Worker deletes
its data.

## Check an installation

```sh
npm run smoke -- http://localhost:8787 --setup-key <key>
```

It does what a newcomer and an agent do: first-run setup, connect to MCP, make four pages with a menu, colors and a form, publish, post
the form, find the lead, upload a picture and load it in every size, edit, publish, add another page, write a small blog and read its feed,
edit an article and roll it back, undo an edit, sell a file and download it, sign in to the admin and publish there, and roll back to the first version. It prints a
line for each step and stops at the first that fails, with the answer it got. It uses the admin in the Chrome whose path is in
`CHROME_PATH`, or in the Chromium of Playwright; without a browser it only sends the requests of the admin, and says so. `--wait 60`
gives the server up to 60 seconds to start. It works on any host (Workers, Docker, Node) but needs a **new** installation, because the
setup page works once. The sale needs the [practice PayPal](sell.md#try-it-without-an-account), in the variable `KEELZEN_PAYPAL_URL` of the server; without it
the step is left out, and a line says so. It leaves its test site behind. The key is in the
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
- Emails go through the binding `EMAIL`. It is not in `wrangler.jsonc`: a deploy that sends email writes a copy of that file with the
  binding to `dist/workers/wrangler.json` and uses it.
- The flag `nodejs_compat` is on for one thing: unpacking the font files that you upload.
- A lead notification that fails or is cut off is tried again by an alarm of the Durable Object, set to the time of the earliest
  waiting one. It also runs when the object was no longer in memory. Orders that [wait for PayPal](sell.md#orders) are asked about by the same alarm, and it
  sends the emails about them again, those about a new version in groups of eight, and frees what is left of an upload after 24 hours.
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
- **Notifications** can go out through [Cloudflare itself](#email-for-every-request), and through Resend or a webhook as on Node.
